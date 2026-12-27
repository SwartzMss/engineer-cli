pub mod history;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    env,
    path::{Path, PathBuf},
    process::Stdio,
    sync::{
        atomic::{AtomicU32, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    process::{Child, ChildStdin, ChildStdout, Command},
    sync::oneshot,
    time::{sleep, sleep_until, timeout, Instant},
};

struct Agent {
    name: &'static str,
    binaries: &'static [&'static str],
}

// Only static launch profile. Prompt text travels over stdin, never on the command line.
const AGENTS: &[Agent] = &[Agent {
    name: "TRAE CLI",
    binaries: &["traex.exe", "traecli.exe", "traecli.cmd"],
}];

pub fn permission_args(mode: &str) -> &'static [&'static str] {
    match mode {
        "readonly" => &[
            "acp",
            "serve",
            "-c",
            "sandbox_mode=\"read-only\"",
            "-c",
            "approval_policy=\"on-request\"",
        ],
        "workspace" => &[
            "acp",
            "serve",
            "-c",
            "sandbox_mode=\"workspace-write\"",
            "-c",
            "approval_policy=\"on-request\"",
        ],
        _ => &[
            "acp",
            "serve",
            "-c",
            "sandbox_mode=\"danger-full-access\"",
            "-c",
            "approval_policy=\"never\"",
        ],
    }
}

fn resolve(agent: &Agent) -> Option<PathBuf> {
    let mut dirs: Vec<_> = env::split_paths(&env::var_os("PATH").unwrap_or_default())
        .filter(|p| p.is_absolute())
        .collect();
    if agent.name == "TRAE CLI" {
        if let Some(local) = env::var_os("LOCALAPPDATA") {
            dirs.push(PathBuf::from(local).join("Programs/TraeCLI/bin"));
        }
    }
    for name in agent.binaries {
        if let Some(file) = dirs.iter().map(|dir| dir.join(name)).find(|p| p.is_file()) {
            return Some(file);
        }
    }
    None
}

#[tauri::command]
pub fn agents() -> Vec<Value> {
    AGENTS
        .iter()
        .map(|a| json!({"name":a.name,"available":resolve(a).is_some()}))
        .collect()
}

fn read_default_trae_model() -> String {
    let home = env::var_os("USERPROFILE")
        .or_else(|| env::var_os("HOME"))
        .map(PathBuf::from);
    let Some(path) = home.map(|h| h.join(".trae").join("traecli.toml")) else {
        return String::new();
    };
    let Ok(raw) = std::fs::read_to_string(path) else {
        return String::new();
    };
    parse_default_model_toml(&raw)
}

fn parse_default_model_toml(raw: &str) -> String {
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with('[') {
            break;
        }
        if let Some(rest) = trimmed.strip_prefix("model") {
            let rest = rest.trim_start();
            if let Some(val) = rest.strip_prefix('=') {
                let val = val.split('#').next().unwrap_or("").trim();
                let unquoted = val
                    .strip_prefix('"')
                    .and_then(|s| s.strip_suffix('"'))
                    .or_else(|| val.strip_prefix('\'').and_then(|s| s.strip_suffix('\'')))
                    .unwrap_or(val);
                return unquoted.trim().to_owned();
            }
        }
    }
    String::new()
}

fn parse_trae_models_json(raw: &[u8]) -> Result<Vec<Value>, String> {
    let parsed: Value = serde_json::from_slice(raw).map_err(|_| "无法解析 TRAE CLI 模型列表")?;
    let list = parsed.as_array().ok_or("TRAE CLI 模型列表格式无效")?;
    let mut out = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for item in list {
        let name = item["name"].as_str().map(str::trim).unwrap_or("");
        let id = item["config_name"]
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(name);
        if id.is_empty() || !seen.insert(id.to_owned()) {
            continue;
        }
        out.push(json!({
            "id": id,
            "name": if name.is_empty() { id } else { name },
            "provider": item["provider"].as_str().unwrap_or("trae"),
            "description": item["description"].as_str().unwrap_or(""),
            "contextWindow": item["context_window"].as_u64(),
        }));
    }
    Ok(out)
}

#[tauri::command]
pub async fn trae_models(window: WebviewWindow) -> Result<Value, String> {
    check(&window)?;
    let default_model = read_default_trae_model();
    let Some(bin) = resolve(&AGENTS[0]) else {
        return Ok(json!({ "defaultModel": default_model, "models": [] }));
    };
    let mut cmd = Command::new(bin);
    cmd.args(["models", "--json"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    let output = timeout(Duration::from_secs(10), cmd.output())
        .await
        .map_err(|_| "获取 TRAE CLI 模型列表超时")?
        .map_err(|_| "无法执行 traecli models")?;
    if !output.status.success() {
        return Err("获取 TRAE CLI 模型列表失败，请确认已完成 traecli login".into());
    }
    let models = parse_trae_models_json(&output.stdout)?;
    Ok(json!({
        "defaultModel": default_model,
        "models": models,
    }))
}

// A Windows CLI shim may spawn node.exe. Closing the job ends the entire session.
#[cfg(windows)]
fn job(child: &Child) -> Result<std::os::windows::io::OwnedHandle, String> {
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use windows_sys::Win32::System::JobObjects::*;
    let process = child.raw_handle().ok_or("CLI 未启动")?;
    // SAFETY: the job is owned here, the process is borrowed from the live child,
    // and the information buffer has the exact type and size required by Win32.
    unsafe {
        let h = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if h.is_null() {
            return Err("无法创建会话进程组".into());
        }
        let handle = OwnedHandle::from_raw_handle(h);
        let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        if SetInformationJobObject(
            handle.as_raw_handle(),
            JobObjectExtendedLimitInformation,
            (&info as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
            std::mem::size_of_val(&info) as u32,
        ) == 0
            || AssignProcessToJobObject(handle.as_raw_handle(), process) == 0
        {
            return Err("无法管理 CLI 子进程".into());
        }
        Ok(handle)
    }
}

struct Session {
    agent: String,
    permission: String,
    model: String,
    id: String,
    next: u64,
    input: ChildStdin,
    output: BufReader<ChildStdout>,
    child: Child,
    #[cfg(windows)]
    _job: std::os::windows::io::OwnedHandle,
}

struct ActiveTurn {
    token: Arc<()>,
    conversation: Option<i64>,
    persona: String,
    repo: String,
    title: String,
    question: String,
    started: i64,
    tools: Vec<String>,
    partial: String,
    cancel: Option<oneshot::Sender<()>>,
    approval: Option<(u32, Value, oneshot::Sender<bool>)>,
}

#[derive(Default)]
struct Slot {
    idle: HashMap<i64, Session>,
    active: HashMap<String, ActiveTurn>,
}
#[derive(Default)]
pub struct Chat(Mutex<Slot>);

impl Chat {
    pub fn cancel(&self) {
        *self.0.lock().unwrap() = Slot::default();
    }
    pub fn clear_idle(&self) {
        self.0.lock().unwrap().idle.clear();
    }
}
fn check(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("仅主窗口可以使用对话".into())
    }
}
#[tauri::command]
pub fn active_chats(window: WebviewWindow, state: State<'_, Chat>) -> Result<Value, String> {
    check(&window)?;
    let slot = state.0.lock().unwrap();
    let mut list: Vec<Value> = slot
        .active
        .iter()
        .map(|(run_key, item)| {
            json!({
                "runKey": run_key,
                "conversation": item.conversation,
                "persona": item.persona,
                "repo": item.repo,
                "title": item.title,
                "question": item.question,
                "started": item.started,
                "tools": item.tools,
                "partial": item.partial,
                "approval": item.approval.as_ref().map(|a| a.1.clone()),
            })
        })
        .collect();
    list.sort_by(|a, b| b["started"].as_i64().cmp(&a["started"].as_i64()));
    Ok(json!(list))
}

#[tauri::command]
pub fn stop_chat(
    window: WebviewWindow,
    state: State<'_, Chat>,
    run_key: Option<String>,
) -> Result<(), String> {
    check(&window)?;
    let remaining = {
        let mut slot = state.0.lock().unwrap();
        if let Some(key) = run_key.filter(|k| !k.is_empty()) {
            if let Some(mut item) = slot.active.remove(&key) {
                if let Some(tx) = item.cancel.take() {
                    let _ = tx.send(());
                }
            }
        } else {
            for (_, mut item) in slot.active.drain() {
                if let Some(tx) = item.cancel.take() {
                    let _ = tx.send(());
                }
            }
            slot.idle.clear();
        }
        !slot.active.is_empty()
    };
    let _ = window.emit_to("pet", "thinking", remaining);
    let _ = window.emit_to("main", "chats-changed", ());
    Ok(())
}
#[tauri::command]
pub fn decide(
    window: WebviewWindow,
    state: State<'_, Chat>,
    id: u32,
    allow: bool,
) -> Result<(), String> {
    check(&window)?;
    answer(&state, id, allow)
}

pub fn answer(state: &Chat, id: u32, allow: bool) -> Result<(), String> {
    let mut slot = state.0.lock().unwrap();
    let target = slot
        .active
        .values_mut()
        .find(|item| item.approval.as_ref().map(|p| p.0) == Some(id))
        .ok_or("授权已失效")?;
    target
        .approval
        .take()
        .unwrap()
        .2
        .send(allow)
        .map_err(|_| "授权已结束".into())
}

type Emit<'a> = &'a (dyn Fn(Value) -> Result<(), String> + Sync);

const TURN_LIMIT: Duration = Duration::from_secs(300);

// Per-turn time limit. Time spent waiting for the user's approval does not count.
struct Budget(Mutex<(Instant, Option<Instant>)>);
impl Budget {
    fn new(limit: Duration) -> Self {
        Self(Mutex::new((Instant::now() + limit, None)))
    }
    fn pause(&self) {
        self.0.lock().unwrap().1.get_or_insert_with(Instant::now);
    }
    fn resume(&self) {
        let mut budget = self.0.lock().unwrap();
        if let Some(paused) = budget.1.take() {
            budget.0 += paused.elapsed();
        }
    }
    async fn expired(&self) {
        loop {
            let (deadline, paused) = *self.0.lock().unwrap();
            if paused.is_some() {
                sleep(Duration::from_secs(1)).await;
            } else if deadline <= Instant::now() {
                return;
            } else {
                sleep_until(deadline).await;
            }
        }
    }
}

struct Turn<'a> {
    state: &'a Chat,
    run_key: String,
    token: Arc<()>,
    emit: Emit<'a>,
    budget: &'a Budget,
    text: String,
    tools: Vec<String>,
}
fn permission(params: &Value, allow: bool) -> Value {
    let kind = if allow { "allow_once" } else { "reject_once" };
    let selected = params["options"]
        .as_array()
        .and_then(|options| options.iter().find(|opt| opt["kind"] == kind))
        .and_then(|opt| opt["optionId"].as_str());
    match selected {
        Some(id) => json!({"outcome":{"outcome":"selected","optionId":id}}),
        None => json!({"outcome":{"outcome":"cancelled"}}),
    }
}
impl Turn<'_> {
    async fn request(&self, params: &Value) -> Result<Value, String> {
        static NEXT: AtomicU32 = AtomicU32::new(1);
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        let call = &params["toolCall"];
        if permission(params, true)["outcome"]["optionId"].is_null()
            || call["title"].as_str().is_none()
        {
            return Ok(permission(params, false));
        }
        let approval_payload = json!({
            "id": id,
            "title": call["title"],
            "input": call["rawInput"],
            "locations": call["locations"]
        });
        let (tx, rx) = oneshot::channel();
        {
            let mut s = self.state.0.lock().unwrap();
            let entry = s
                .active
                .get_mut(&self.run_key)
                .filter(|item| Arc::ptr_eq(&item.token, &self.token))
                .ok_or("会话已结束")?;
            entry.approval = Some((id, approval_payload.clone(), tx));
        }
        (self.emit)(json!({ "approval": approval_payload }))?;
        self.budget.pause();
        let allow = rx.await.unwrap_or(false);
        self.budget.resume();
        Ok(permission(params, allow))
    }
    fn update(&mut self, update: &Value) -> Result<(), String> {
        match update["sessionUpdate"].as_str() {
            Some("agent_message_chunk") if update["content"]["type"] == "text" => {
                if let Some(text) = update["content"]["text"].as_str() {
                    if self.text.len() + text.len() > 2_000_000 {
                        return Err("回复过长，请缩小问题范围".into());
                    }
                    self.text.push_str(text);
                    (self.emit)(json!({"text":text}))?;
                }
            }
            Some("tool_call") => {
                let title = update["title"]
                    .as_str()
                    .unwrap_or("调用工具")
                    .chars()
                    .take(180)
                    .collect::<String>();
                if self.tools.len() < 100 {
                    self.tools.push(title.clone());
                    (self.emit)(json!({"tool":title}))?;
                }
            }
            _ => {}
        }
        Ok(())
    }
}

const DISCONNECTED: &str = "ACP 连接中断，请检查 CLI 是否可用并新建对话";
fn restore_method(init: &Value) -> Result<&'static str, String> {
    let caps = &init["agentCapabilities"];
    if caps["sessionCapabilities"]["resume"].is_object() {
        Ok("session/resume")
    } else if caps["loadSession"] == true {
        Ok("session/load")
    } else {
        Err("当前客户端不支持恢复，请新建对话。旧记录仍可查看".into())
    }
}

impl Session {
    async fn start(
        name: &str,
        permission: &str,
        model: &str,
        dir: &Path,
        previous: Option<&str>,
        turn: &mut Turn<'_>,
    ) -> Result<Self, String> {
        let agent = AGENTS
            .iter()
            .find(|a| a.name == name)
            .ok_or("不支持的 ACP 客户端")?;
        let bin = resolve(agent).ok_or_else(|| format!("未找到 {name}，请先安装并登录"))?;
        std::fs::create_dir_all(dir).map_err(|_| "无法创建助手工作目录")?;
        let mut cmd = Command::new(bin);
        cmd.args(permission_args(permission));
        let clean_model = model.trim();
        if !clean_model.is_empty() {
            cmd.arg("-c").arg(format!("model=\"{clean_model}\""));
        }
        cmd.current_dir(dir)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true);
        #[cfg(windows)]
        cmd.creation_flags(0x08000000);
        let mut child = cmd
            .spawn()
            .map_err(|_| format!("无法启动 {name}，请检查安装和 PATH"))?;
        let mut session = Self {
            agent: name.to_owned(),
            permission: permission.to_owned(),
            model: clean_model.to_owned(),
            id: String::new(),
            next: 0,
            input: child.stdin.take().ok_or(DISCONNECTED)?,
            output: BufReader::new(child.stdout.take().ok_or(DISCONNECTED)?),
            #[cfg(windows)]
            _job: job(&child)?,
            child,
        };
        let init=session.rpc("initialize",json!({"protocolVersion":1,"clientCapabilities":{},"clientInfo":{"name":"engineer-assistant","version":env!("CARGO_PKG_VERSION")}}),turn).await?;
        if init["protocolVersion"] != 1 {
            return Err("CLI 不支持 ACP v1，请检查版本".into());
        }
        if let Some(sid) = previous {
            let method = restore_method(&init)?;
            // Keep id unset until the response so replayed updates never enter the new turn.
            session
                .rpc(
                    method,
                    json!({"sessionId":sid,"cwd":dir,"mcpServers":[]}),
                    turn,
                )
                .await?;
            session.id = sid.to_owned();
            return Ok(session);
        }
        let new = session
            .rpc("session/new", json!({"cwd":dir,"mcpServers":[]}), turn)
            .await?;
        session.id = new["sessionId"]
            .as_str()
            .filter(|id| !id.is_empty())
            .ok_or("CLI 未返回会话编号")?
            .to_owned();
        Ok(session)
    }
    async fn send(&mut self, message: Value) -> Result<(), String> {
        let mut data = serde_json::to_vec(&message).map_err(|_| "无法编码 ACP 消息")?;
        data.push(b'\n');
        self.input
            .write_all(&data)
            .await
            .map_err(|_| DISCONNECTED.to_owned())
    }
    async fn rpc(
        &mut self,
        method: &str,
        params: Value,
        turn: &mut Turn<'_>,
    ) -> Result<Value, String> {
        self.next += 1;
        let id = self.next;
        self.send(json!({"jsonrpc":"2.0","id":id,"method":method,"params":params}))
            .await?;
        let mut line = String::new();
        loop {
            line.clear();
            let size = (&mut self.output)
                .take(4 * 1024 * 1024)
                .read_line(&mut line)
                .await
                .map_err(|_| DISCONNECTED)?;
            if size == 0 {
                return Err(DISCONNECTED.into());
            }
            if !line.ends_with('\n') {
                return Err("ACP 消息过长或不完整".into());
            }
            if line.trim().is_empty() {
                continue;
            }
            let msg: Value =
                serde_json::from_str(&line).map_err(|_| "CLI 没有返回有效的 ACP 消息")?;
            let p = &msg["params"];
            let matches = !self.id.is_empty() && p["sessionId"] == self.id;
            if let Some(op) = msg["method"].as_str() {
                if !msg["id"].is_null() {
                    let reply = if op == "session/request_permission" && matches {
                        let result = turn.request(p).await?;
                        json!({"jsonrpc":"2.0","id":msg["id"],"result":result})
                    } else {
                        json!({"jsonrpc":"2.0","id":msg["id"],"error":{"code":-32601,"message":"Unsupported client request"}})
                    };
                    self.send(reply).await?;
                } else if op == "session/update" && matches {
                    turn.update(&p["update"])?
                }
                continue;
            }
            if msg["id"] != id {
                continue;
            }
            if !msg["error"].is_null() {
                let code = msg["error"]["code"].as_i64().unwrap_or(0);
                return Err(if code == -32000 {
                    format!("请在终端登录 {} 后重试", self.agent)
                } else {
                    format!(
                        "{} 处理 {method} 失败（{code}），请检查 CLI 登录状态和版本",
                        self.agent
                    )
                });
            }
            return msg
                .get("result")
                .cloned()
                .ok_or_else(|| "ACP 响应缺少结果".into());
        }
    }
    async fn prompt(&mut self, text: &str, turn: &mut Turn<'_>) -> Result<(), String> {
        let result = self
            .rpc(
                "session/prompt",
                json!({"sessionId":self.id,"prompt":[{"type":"text","text":text}]}),
                turn,
            )
            .await?;
        match result["stopReason"].as_str() {
            Some("end_turn") => Ok(()),
            Some("cancelled") => Err("对话已停止".into()),
            Some("max_tokens") => Err("已达到模型长度限制".into()),
            _ => Err("CLI 未完成本轮对话".into()),
        }
    }
}

// A scheduled turn has its own process, job object and permission channel.
pub async fn scheduled(
    state: &Chat,
    permission: &str,
    model: &str,
    dir: &Path,
    text: &str,
    emit: Emit<'_>,
) -> Result<String, String> {
    let token = Arc::new(());
    let (tx, _rx) = oneshot::channel();
    let run_key = "scheduled".to_owned();
    state.0.lock().unwrap().active.insert(
        run_key.clone(),
        ActiveTurn {
            token: token.clone(),
            conversation: None,
            persona: "general".into(),
            repo: String::new(),
            title: String::new(),
            question: String::new(),
            started: chrono::Local::now().timestamp(),
            tools: Vec::new(),
            partial: String::new(),
            cancel: Some(tx),
            approval: None,
        },
    );
    let budget = Budget::new(TURN_LIMIT);
    let mut turn = Turn {
        state,
        run_key,
        token,
        emit,
        budget: &budget,
        text: String::new(),
        tools: vec![],
    };
    let work = async {
        let mut session =
            Session::start("TRAE CLI", permission, model, dir, None, &mut turn).await?;
        session.prompt(text, &mut turn).await?;
        Ok::<_, String>(turn.text.clone())
    };
    tokio::select! {
        result=work=>result,
        _=budget.expired()=>Err("AI 执行超时".into()),
    }
}

#[tauri::command]
pub async fn chat(
    window: WebviewWindow,
    app: AppHandle,
    state: State<'_, Chat>,
    prefs: State<'_, crate::settings::Preferences>,
    engine: State<'_, crate::automation::Engine>,
    conversation: Option<i64>,
    agent: String,
    persona: Option<String>,
    repo: Option<String>,
    files: Option<Vec<String>>,
    run_key: String,
    text: String,
) -> Result<Value, String> {
    check(&window)?;
    let attached_files: Vec<String> = files
        .unwrap_or_default()
        .into_iter()
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty() && s.chars().count() <= 512)
        .take(12)
        .collect();
    if (text.trim().is_empty() && attached_files.is_empty()) || text.chars().count() > 12000 {
        return Err("请输入内容或附加本地文件（最多 12000 个字符）".into());
    }
    if run_key.trim().is_empty() || run_key.len() > 80 {
        return Err("无效的会话标识".into());
    }
    let persona_id = persona
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("general")
        .to_owned();
    let repo_dir = repo.as_deref().map(str::trim).unwrap_or("").to_owned();
    let (previous, profile, docs) = {
        let inner = engine.inner.lock().unwrap();
        let prev = conversation
            .map(|id| history::session(&inner.db, id, &agent))
            .transpose()?;
        let prof = crate::agents::get(&inner.db, &persona_id);
        let attached = crate::knowledge::get_many(&inner.db, &prof.docs);
        (prev, prof, attached)
    };
    let global_perm = prefs.current_permission();
    let effective_perm = crate::agents::resolve_permission(&profile, &global_perm).to_owned();
    let effective_model = profile.model.trim().to_owned();
    let user_body = if text.trim().is_empty() {
        "请查看并分析我附加的本地文件。".to_owned()
    } else {
        text.clone()
    };
    let display_question = if attached_files.is_empty() {
        user_body.clone()
    } else {
        let names: Vec<String> = attached_files
            .iter()
            .map(|p| {
                Path::new(p)
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or(p)
                    .to_owned()
            })
            .collect();
        if text.trim().is_empty() {
            format!("[附件] {}", names.join("、"))
        } else {
            format!("[附件] {}\n{}", names.join("、"), text.trim())
        }
    };
    let turn_payload = if attached_files.is_empty() {
        user_body.clone()
    } else {
        let list = attached_files
            .iter()
            .map(|p| format!("- {p}"))
            .collect::<Vec<_>>()
            .join("\n");
        format!("[附加本地文件/目录]\n{list}\n\n{user_body}")
    };
    let prompt_to_send = if conversation.is_none() {
        crate::agents::build_prompt(&profile, &docs, Some(&repo_dir), &turn_payload)
    } else {
        turn_payload
    };
    let title: String = display_question
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(32)
        .collect();
    let text = display_question;
    let dir = PathBuf::from(env::var_os("LOCALAPPDATA").ok_or("无法定位本机工作目录")?)
        .join("EngineerAssistant/workspace");
    let token = Arc::new(());
    let (tx, rx) = oneshot::channel();
    let mut session = {
        let mut slot = state.0.lock().unwrap();
        if slot.active.contains_key(&run_key) {
            return Err("该对话正在生成中，请稍候".into());
        }
        let reused = conversation.and_then(|cid| {
            let mut candidate = slot.idle.remove(&cid)?;
            if candidate.agent == agent
                && candidate.permission == effective_perm
                && candidate.model == effective_model
                && previous.as_deref() == Some(candidate.id.as_str())
                && matches!(candidate.child.try_wait(), Ok(None))
            {
                Some(candidate)
            } else {
                None
            }
        });
        slot.active.insert(
            run_key.clone(),
            ActiveTurn {
                token: token.clone(),
                conversation,
                persona: profile.id.clone(),
                repo: repo_dir.clone(),
                title: title.clone(),
                question: text.clone(),
                started: chrono::Local::now().timestamp(),
                tools: Vec::new(),
                partial: String::new(),
                cancel: Some(tx),
                approval: None,
            },
        );
        reused
    };

    let _ = app.emit_to("pet", "thinking", true);
    let _ = app.emit_to("main", "chats-changed", ());

    let app_handle = app.clone();
    let rk = run_key.clone();
    tauri::async_runtime::spawn(async move {
        let chat_state = app_handle.state::<Chat>();
        let emit = |v: Value| -> Result<(), String> {
            {
                let mut slot = chat_state.0.lock().unwrap();
                if let Some(entry) = slot.active.get_mut(&rk) {
                    if let Some(tool) = v.get("tool").and_then(Value::as_str) {
                        if entry.tools.len() < 100 {
                            entry.tools.push(tool.to_owned());
                        }
                    }
                    if let Some(chunk) = v.get("text").and_then(Value::as_str) {
                        if entry.partial.len() + chunk.len() <= 200_000 {
                            entry.partial.push_str(chunk);
                        }
                    }
                }
            }
            let _ = app_handle.emit_to(
                "main",
                "chat-stream",
                json!({
                    "runKey": rk,
                    "conversation": conversation,
                    "persona": profile.id,
                    "tool": v.get("tool"),
                    "text": v.get("text"),
                    "approval": v.get("approval"),
                }),
            );
            if v.get("approval").is_some_and(|a| !a.is_null()) {
                let main_focused = app_handle
                    .get_webview_window("main")
                    .and_then(|w| w.is_focused().ok())
                    .unwrap_or(false);
                if !main_focused {
                    let quiet = {
                        let eng = app_handle.state::<crate::automation::Engine>();
                        let inner = eng.inner.lock().unwrap();
                        crate::inbox::alert_state(&inner.db)
                            .map(|a| a["quiet"] == true)
                            .unwrap_or(false)
                    };
                    if !quiet {
                        let msg: String = format!("{} 等待确认工具权限", profile.name)
                            .chars()
                            .take(24)
                            .collect();
                        let page = conversation
                            .map(|id| format!("chat-{id}"))
                            .unwrap_or_else(|| "chat".into());
                        let _ = app_handle.emit_to(
                            "pet",
                            "notice",
                            json!({ "text": msg, "level": "urgent", "page": page }),
                        );
                    }
                }
            }
            Ok(())
        };

        let budget = Budget::new(TURN_LIMIT);
        let mut turn = Turn {
            state: &chat_state,
            run_key: rk.clone(),
            token: token.clone(),
            emit: &emit,
            budget: &budget,
            text: String::new(),
            tools: vec![],
        };
        let work = async {
            if session.is_none() {
                session = Some(
                    Session::start(
                        &agent,
                        &effective_perm,
                        &effective_model,
                        &dir,
                        previous.as_deref(),
                        &mut turn,
                    )
                    .await?,
                );
            }
            session
                .as_mut()
                .unwrap()
                .prompt(&prompt_to_send, &mut turn)
                .await
        };
        let result = tokio::select! {
            biased;
            _ = rx => Err("已停止，会话已结束".into()),
            output = work => output,
            _ = budget.expired() => Err("本轮对话超时，请重新发送".into()),
        };
        if result.is_err() {
            if let Some(s) = session.as_mut() {
                let _ = timeout(
                    Duration::from_millis(200),
                    s.send(json!({
                        "jsonrpc": "2.0",
                        "method": "session/cancel",
                        "params": { "sessionId": s.id }
                    })),
                )
                .await;
            }
        }

        let (still_ours, remaining_active) = {
            let mut slot = chat_state.0.lock().unwrap();
            let ours = slot
                .active
                .get(&rk)
                .is_some_and(|e| Arc::ptr_eq(&e.token, &token));
            if ours {
                slot.active.remove(&rk);
            }
            (ours, !slot.active.is_empty())
        };
        let _ = app_handle.emit_to("pet", "thinking", remaining_active);

        if !still_ours {
            let _ = app_handle.emit_to(
                "main",
                "chat-finished",
                json!({
                    "runKey": rk,
                    "conversation": conversation,
                    "persona": profile.id,
                    "error": "已停止",
                }),
            );
            let _ = app_handle.emit_to("main", "chats-changed", ());
            return;
        }

        match result {
            Ok(()) => {
                let Some(active_session) = session else {
                    let _ = app_handle.emit_to(
                        "main",
                        "chat-finished",
                        json!({
                            "runKey": rk,
                            "conversation": conversation,
                            "persona": profile.id,
                            "error": DISCONNECTED,
                        }),
                    );
                    let _ = app_handle.emit_to("main", "chats-changed", ());
                    return;
                };
                let saved = {
                    let eng = app_handle.state::<crate::automation::Engine>();
                    let mut inner = eng.inner.lock().unwrap();
                    history::append(
                        &mut inner.db,
                        conversation,
                        &agent,
                        &active_session.id,
                        &profile.id,
                        &repo_dir,
                        &text,
                        &turn.text,
                        &turn.tools,
                    )
                };
                if let Ok(conv_id) = saved {
                    let mut slot = chat_state.0.lock().unwrap();
                    if slot.idle.len() >= 4 {
                        if let Some(&evict) = slot.idle.keys().next() {
                            slot.idle.remove(&evict);
                        }
                    }
                    slot.idle.insert(conv_id, active_session);
                }
                let final_conv = saved.ok();
                let _ = app_handle.emit_to(
                    "main",
                    "chat-finished",
                    json!({
                        "runKey": rk,
                        "conversation": final_conv,
                        "persona": profile.id,
                        "title": title,
                        "text": turn.text,
                        "tools": turn.tools,
                    }),
                );
                let _ = app_handle.emit_to("main", "chats-changed", ());
                let quiet = {
                    let eng = app_handle.state::<crate::automation::Engine>();
                    let inner = eng.inner.lock().unwrap();
                    crate::inbox::alert_state(&inner.db)
                        .map(|a| a["quiet"] == true)
                        .unwrap_or(false)
                };
                let main_focused = app_handle
                    .get_webview_window("main")
                    .and_then(|w| w.is_focused().ok())
                    .unwrap_or(false);
                if !quiet && !main_focused {
                    let notice_text: String = format!("{} 已回复：{}", profile.name, title)
                        .chars()
                        .take(24)
                        .collect();
                    let page = final_conv
                        .map(|id| format!("chat-{id}"))
                        .unwrap_or_else(|| "chat".into());
                    let _ = app_handle.emit_to(
                        "pet",
                        "notice",
                        json!({ "text": notice_text, "level": "info", "page": page }),
                    );
                }
            }
            Err(err) => {
                let _ = app_handle.emit_to(
                    "main",
                    "chat-finished",
                    json!({
                        "runKey": rk,
                        "conversation": conversation,
                        "persona": profile.id,
                        "error": err,
                    }),
                );
                let _ = app_handle.emit_to("main", "chats-changed", ());
                let quiet = {
                    let eng = app_handle.state::<crate::automation::Engine>();
                    let inner = eng.inner.lock().unwrap();
                    crate::inbox::alert_state(&inner.db)
                        .map(|a| a["quiet"] == true)
                        .unwrap_or(false)
                };
                let main_focused = app_handle
                    .get_webview_window("main")
                    .and_then(|w| w.is_focused().ok())
                    .unwrap_or(false);
                if !quiet && !main_focused {
                    let notice_text: String = format!("{} 回复失败", profile.name)
                        .chars()
                        .take(24)
                        .collect();
                    let page = conversation
                        .map(|id| format!("chat-{id}"))
                        .unwrap_or_else(|| "chat".into());
                    let _ = app_handle.emit_to(
                        "pet",
                        "notice",
                        json!({ "text": notice_text, "level": "warn", "page": page }),
                    );
                }
            }
        }
    });

    Ok(json!({ "runKey": run_key }))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn parses_trae_models_and_default_toml() {
        let toml = "model = \"deepseek-v4-flash\" # default\n[mcp_servers]\nmodel = \"ignored\"\n";
        assert_eq!(parse_default_model_toml(toml), "deepseek-v4-flash");

        let raw = br#"[
            {"name":"Doubao-Seed-Code","config_name":"Doubao_1_6","provider":"trae","description":"coding","context_window":184000},
            {"name":"Kimi-K3","config_name":"Kimi-K3","provider":"trae"}
        ]"#;
        let parsed = parse_trae_models_json(raw).unwrap();
        assert_eq!(parsed.len(), 2);
        assert_eq!(parsed[0]["id"], "Doubao_1_6");
        assert_eq!(parsed[0]["name"], "Doubao-Seed-Code");
        assert_eq!(parsed[0]["contextWindow"], 184000);
    }

    #[test]
    fn permission_modes_map_to_expected_acp_flags() {
        assert!(permission_args("full").contains(&"sandbox_mode=\"danger-full-access\""));
        assert!(permission_args("full").contains(&"approval_policy=\"never\""));
        assert!(permission_args("workspace").contains(&"sandbox_mode=\"workspace-write\""));
        assert!(permission_args("workspace").contains(&"approval_policy=\"on-request\""));
        assert!(permission_args("readonly").contains(&"sandbox_mode=\"read-only\""));
        assert!(permission_args("readonly").contains(&"approval_policy=\"on-request\""));
    }

    #[test]
    fn only_restore_advertised_sessions() {
        assert!(restore_method(&json!({})).is_err());
        assert_eq!(
            restore_method(&json!({"agentCapabilities":{"loadSession":true}})).unwrap(),
            "session/load"
        );
        assert_eq!(restore_method(&json!({"agentCapabilities":{"loadSession":true,"sessionCapabilities":{"resume":{}}}})).unwrap(),"session/resume");
    }
    #[test]
    fn one_time_only() {
        let options = json!({"options":[{"kind":"allow_always","optionId":"all"},{"kind":"reject_once","optionId":"no"},{"kind":"allow_once","optionId":"yes"}]});
        assert_eq!(permission(&options, true)["outcome"]["optionId"], "yes");
        assert_eq!(permission(&options, false)["outcome"]["optionId"], "no");
        assert_eq!(
            permission(
                &json!({"options":[{"kind":"allow_always","optionId":"all"}]}),
                true
            )["outcome"]["outcome"],
            "cancelled"
        );
    }
    #[test]
    fn multiple_tools_and_streaming() {
        let state = Chat::default();
        let budget = Budget::new(TURN_LIMIT);
        let mut turn = Turn {
            state: &state,
            run_key: "test".into(),
            token: Arc::new(()),
            emit: &|_| Ok(()),
            budget: &budget,
            text: String::new(),
            tools: vec![],
        };
        for part in ["one", "two"] {
            turn.update(&json!({"sessionUpdate":"tool_call","title":part}))
                .unwrap();
            turn.update(&json!({"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":part}})).unwrap();
        }
        assert_eq!(turn.text, "onetwo");
        assert_eq!(turn.tools, ["one", "two"]);
    }
    #[test]
    fn approval_wait_is_not_counted() {
        tauri::async_runtime::block_on(async {
            let budget = Budget::new(Duration::from_millis(300));
            budget.pause();
            // Paused well past the limit: the turn must not expire while waiting for the user.
            assert!(timeout(Duration::from_millis(600), budget.expired())
                .await
                .is_err());
            budget.resume();
            assert!(timeout(Duration::from_millis(150), budget.expired())
                .await
                .is_err());
            assert!(timeout(Duration::from_secs(3), budget.expired())
                .await
                .is_ok());
        })
    }
    #[cfg(windows)]
    #[test]
    #[ignore = "uses the local TRAE login and sends two test prompts"]
    fn trae_roundtrip() {
        tauri::async_runtime::block_on(async {
            let state = Chat::default();
            let budget = Budget::new(TURN_LIMIT);
            let mut turn = Turn {
                state: &state,
                run_key: "roundtrip".into(),
                token: Arc::new(()),
                emit: &|_| Ok(()),
                budget: &budget,
                text: String::new(),
                tools: vec![],
            };
            let dir = env::temp_dir().join(format!("xy-acp-test-{}", std::process::id()));
            timeout(Duration::from_secs(90), async {
                let mut s = Session::start("TRAE CLI", "readonly", "", &dir, None, &mut turn)
                    .await
                    .unwrap();
                s.prompt(
                    "Remember the word SUNRISE. Reply only OK. Do not use tools.",
                    &mut turn,
                )
                .await
                .unwrap();
                assert!(!turn.text.is_empty());
                turn.text.clear();
                s.prompt(
                    "Reply only with the word I asked you to remember. Do not use tools.",
                    &mut turn,
                )
                .await
                .unwrap();
                assert!(turn.text.contains("SUNRISE"));
            })
            .await
            .unwrap();
            let _ = std::fs::remove_dir(dir);
        })
    }
}

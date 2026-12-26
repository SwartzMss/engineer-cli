pub mod history;
use serde_json::{json, Value};
use std::{
    env,
    path::{Path, PathBuf},
    process::Stdio,
    sync::{
        atomic::{AtomicU32, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};
use tauri::{ipc::Channel, Emitter, State, WebviewWindow};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    process::{Child, ChildStdin, ChildStdout, Command},
    sync::oneshot,
    time::{sleep, sleep_until, timeout, Instant},
};

struct Agent {
    name: &'static str,
    binaries: &'static [&'static str],
    args: &'static [&'static str],
}

// Only static launch profiles. Prompt text travels over stdin, never on the command line.
const AGENTS: &[Agent] = &[
    Agent {
        name: "TRAE CLI",
        binaries: &["traex.exe", "traecli.exe", "traecli.cmd"],
        args: &[
            "acp",
            "serve",
            "-c",
            "sandbox_mode=\"read-only\"",
            "-c",
            "approval_policy=\"on-request\"",
        ],
    },
    Agent {
        name: "Codex ACP",
        binaries: &["codex-acp.exe", "codex-acp.cmd"],
        args: &[],
    },
    Agent {
        name: "Claude Agent ACP",
        binaries: &[
            "claude-agent-acp.exe",
            "claude-agent-acp.cmd",
            "claude-code-acp.cmd",
        ],
        args: &[],
    },
    Agent {
        name: "OpenCode",
        binaries: &["opencode.exe", "opencode.cmd"],
        args: &["acp"],
    },
    Agent {
        name: "Gemini CLI",
        binaries: &["gemini.exe", "gemini.cmd"],
        args: &["--acp"],
    },
];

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
    id: String,
    next: u64,
    input: ChildStdin,
    output: BufReader<ChildStdout>,
    child: Child,
    #[cfg(windows)]
    _job: std::os::windows::io::OwnedHandle,
}

#[derive(Default)]
struct Slot {
    idle: Option<Session>,
    cancel: Option<(Arc<()>, oneshot::Sender<()>)>,
    approval: Option<(u32, oneshot::Sender<bool>)>,
}
#[derive(Default)]
pub struct Chat(Mutex<Slot>);

impl Chat {
    pub fn cancel(&self) {
        *self.0.lock().unwrap() = Slot::default();
    }
}
fn check(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "chat" {
        Ok(())
    } else {
        Err("仅 AI 对话窗口可以使用对话".into())
    }
}
#[tauri::command]
pub fn stop_chat(window: WebviewWindow, state: State<'_, Chat>) -> Result<(), String> {
    check(&window)?;
    state.cancel();
    let _ = window.emit_to("pet", "thinking", false);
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
    if slot.approval.as_ref().map(|p| p.0) != Some(id) {
        return Err("授权已失效".into());
    }
    slot.approval
        .take()
        .unwrap()
        .1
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
        let (tx, rx) = oneshot::channel();
        {
            let mut s = self.state.0.lock().unwrap();
            if !s
                .cancel
                .as_ref()
                .is_some_and(|c| Arc::ptr_eq(&c.0, &self.token))
            {
                return Err("会话已结束".into());
            }
            s.approval = Some((id, tx));
        }
        (self.emit)(
            json!({"approval":{"id":id,"title":call["title"],"input":call["rawInput"],"locations":call["locations"]}}),
        )?;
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
        cmd.args(agent.args)
            .current_dir(dir)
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
    dir: &Path,
    text: &str,
    emit: Emit<'_>,
) -> Result<String, String> {
    let token = Arc::new(());
    let (tx, _rx) = oneshot::channel();
    state.0.lock().unwrap().cancel = Some((token.clone(), tx));
    let budget = Budget::new(TURN_LIMIT);
    let mut turn = Turn {
        state,
        token,
        emit,
        budget: &budget,
        text: String::new(),
        tools: vec![],
    };
    let work = async {
        let mut session = Session::start("TRAE CLI", dir, None, &mut turn).await?;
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
    state: State<'_, Chat>,
    engine: State<'_, crate::automation::Engine>,
    conversation: Option<i64>,
    agent: String,
    text: String,
    events: Channel<Value>,
) -> Result<Value, String> {
    check(&window)?;
    if text.trim().is_empty() || text.chars().count() > 12000 {
        return Err("请输入 1 至 12000 个字符".into());
    }
    let previous = conversation
        .map(|id| history::session(&engine.inner.lock().unwrap().db, id, &agent))
        .transpose()?;
    let dir = PathBuf::from(env::var_os("LOCALAPPDATA").ok_or("无法定位本机工作目录")?)
        .join("EngineerAssistant/workspace");
    let token = Arc::new(());
    let (tx, rx) = oneshot::channel();
    let mut session = {
        let mut slot = state.0.lock().unwrap();
        if slot.cancel.is_some() {
            return Err("已有对话在生成".into());
        }
        slot.cancel = Some((token.clone(), tx));
        if slot.idle.as_mut().is_some_and(|s| {
            s.agent == agent
                && previous.as_deref() == Some(s.id.as_str())
                && matches!(s.child.try_wait(), Ok(None))
        }) {
            slot.idle.take()
        } else {
            slot.idle = None;
            None
        }
    };
    let _ = window.emit_to("pet", "thinking", true);
    let emit = |v| events.send(v).map_err(|_| "窗口已关闭".to_owned());
    let budget = Budget::new(TURN_LIMIT);
    let mut turn = Turn {
        state: &state,
        token: token.clone(),
        emit: &emit,
        budget: &budget,
        text: String::new(),
        tools: vec![],
    };
    let work = async {
        if session.is_none() {
            session = Some(Session::start(&agent, &dir, previous.as_deref(), &mut turn).await?);
        }
        session.as_mut().unwrap().prompt(&text, &mut turn).await
    };
    let result = tokio::select! {
        biased;
        _=rx=>Err("已停止，会话已结束".into()),
        output=work=>output,
        _=budget.expired()=>Err("本轮对话超时，请重新发送".into()),
    };
    if result.is_err() {
        if let Some(s) = session.as_mut() {
            let _ = timeout(
                Duration::from_millis(200),
                s.send(
                    json!({"jsonrpc":"2.0","method":"session/cancel","params":{"sessionId":s.id}}),
                ),
            )
            .await;
        }
    }
    let mut slot = state.0.lock().unwrap();
    if slot
        .cancel
        .as_ref()
        .is_some_and(|c| Arc::ptr_eq(&c.0, &token))
    {
        let _ = window.emit_to("pet", "thinking", false);
        slot.cancel = None;
        slot.approval = None;
        result?;
        let active = session.ok_or(DISCONNECTED)?;
        let saved = history::append(
            &mut engine.inner.lock().unwrap().db,
            conversation,
            &agent,
            &active.id,
            &text,
            &turn.text,
            &turn.tools,
        );
        if saved.is_ok() {
            slot.idle = Some(active);
        }
        return Ok(json!({"text":turn.text,"tools":turn.tools,"conversation":saved.ok()}));
    }
    Err("会话已结束".into())
}
#[cfg(test)]
mod tests {
    use super::*;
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
                token: Arc::new(()),
                emit: &|_| Ok(()),
                budget: &budget,
                text: String::new(),
                tools: vec![],
            };
            let dir = env::temp_dir().join(format!("xy-acp-test-{}", std::process::id()));
            timeout(Duration::from_secs(90), async {
                let mut s = Session::start("TRAE CLI", &dir, None, &mut turn)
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

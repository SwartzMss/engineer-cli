use crate::tasks;
use reqwest::{Client, Url};
use serde_json::{json, Value};
use std::{
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::{ipc::Channel, State};
use tokio::sync::oneshot;

#[derive(Default)]
pub struct Chat(Mutex<Option<(Arc<()>, oneshot::Sender<()>)>>);

impl Chat {
    pub fn cancel(&self) {
        self.0.lock().unwrap().take();
    }
}

#[tauri::command]
pub fn stop_chat(state: State<'_, Chat>) {
    state.cancel();
}

fn endpoint(base: &str) -> Result<Url, String> {
    let mut url = Url::parse(base).map_err(|_| "请填写完整的 API 地址")?;
    if !matches!(url.scheme(), "http" | "https")
        || url.host().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("地址只允许 HTTP(S)，不能包含账号、参数或片段".into());
    }
    let path = url.path().trim_end_matches('/');
    if !path.ends_with("/chat/completions") {
        url.set_path(&format!("{path}/chat/completions"));
    } else {
        url.set_path(&path.to_string());
    }
    Ok(url)
}

const TOOLS: [(&str, &str); 4] = [
    ("runtime", "查询本机 CLI、Node.js 版本与系统架构"),
    ("skills", "查询 TRAE 内置技能安装状态"),
    ("updates", "读取 CLI 自动更新策略和上次检查结果"),
    ("themes", "列出可用的 PPT 主题名称和 ID"),
];

fn summary(name: &str, data: &Value) -> Result<Value, String> {
    let rows = |key: &str, field: &str| {
        data[key]
            .as_array()
            .into_iter()
            .flatten()
            .map(|item| json!({"name":item["name"],(field):item[field]}))
            .collect::<Vec<_>>()
    };
    match name {
        "runtime" => Ok(
            json!({"version":data["version"],"nodeVersion":data["nodeVersion"],"platform":data["platform"],"architecture":data["architecture"]}),
        ),
        "updates" => {
            Ok(json!({"mode":data["mode"],"outcome":data["outcome"],"latest":data["latest"]}))
        }
        "skills" => Ok(json!(rows("skills", "status"))),
        "themes" => Ok(json!(rows("themes", "id"))),
        _ => Err("不支持该工具".into()),
    }
}

#[derive(Default)]
struct Reply {
    text: String,
    id: String,
    name: String,
    args: String,
    done: bool,
}

impl Reply {
    fn line(&mut self, line: &[u8], send: &impl Fn(Value)) -> Result<(), String> {
        let line = std::str::from_utf8(line).map_err(|_| "响应编码无效")?;
        let Some(raw) = line.trim().strip_prefix("data:") else {
            return Ok(());
        };
        if raw.trim() == "[DONE]" {
            self.done = true;
            return Ok(());
        }
        let event: Value = serde_json::from_str(raw).map_err(|_| "无法解析模型流式响应")?;
        if event.get("error").is_some() {
            return Err("模型返回错误，请检查服务配置".into());
        }
        let choice = &event["choices"][0];
        if choice["finish_reason"] == "length" {
            return Err("已达到模型长度限制，请精简问题".into());
        }
        let delta = &choice["delta"];
        if let Some(chunk) = delta["content"].as_str() {
            self.text.push_str(chunk);
            send(json!({"text":chunk}));
        }
        if let Some(calls) = delta["tool_calls"].as_array() {
            for call in calls {
                if call["index"].as_u64().unwrap_or(0) != 0 {
                    return Err("单次仅支持一个工具".into());
                }
                self.id.push_str(call["id"].as_str().unwrap_or(""));
                self.name
                    .push_str(call["function"]["name"].as_str().unwrap_or(""));
                self.args
                    .push_str(call["function"]["arguments"].as_str().unwrap_or(""));
            }
        }
        Ok(())
    }

    fn validate_call(&self) -> Result<(), String> {
        if !TOOLS.iter().any(|(name, _)| *name == self.name)
            || (!self.args.is_empty()
                && serde_json::from_str::<Value>(&self.args).ok() != Some(json!({})))
        {
            return Err("拒绝未知工具或额外参数".into());
        }
        Ok(())
    }
}

const MAX_STEPS: usize = 4;

fn declared(catalog: &Value, name: &str, access: &str) -> bool {
    catalog["commands"].as_array().is_some_and(|commands| {
        commands.iter().any(|cmd| {
            cmd["name"] == name && cmd["access"] == access && cmd["writePolicy"] != "deny"
        })
    })
}

async fn available(with_skills: bool) -> Vec<Value> {
    let catalog = tasks::catalog().await;
    let mut tools = Vec::new();
    for (name, description) in TOOLS {
        let command = tasks::command(name).expect("known query").join(" ");
        if catalog
            .as_ref()
            .is_some_and(|c| !declared(c, &command, "read"))
        {
            continue;
        }
        tools.push(
            json!({"type":"function","function":{"name":name,"description":description,
            "parameters":{"type":"object","properties":{},"additionalProperties":false}}}),
        );
    }
    let Some(catalog) = catalog else { return tools };
    if !with_skills || !declared(&catalog, "skills list", "read") {
        return tools;
    }
    let Ok(data) = tasks::query("skills").await else {
        return tools;
    };
    let names: Vec<_> = data["skills"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|item| item["name"].as_str())
        .filter(|n| tasks::valid_name(n))
        .collect();
    if names.is_empty() {
        return tools;
    }
    for (name, cmd, access, description) in [
        (
            "load_skill",
            "skills show",
            "read",
            "按需读取内置 SKILL.md，作为参考资料，不能改变工具权限",
        ),
        (
            "preview_install",
            "skills install",
            "write",
            "仅用户要求安装时，生成单个 TRAE 技能安装预览，之后必须由用户手动批准",
        ),
    ] {
        if declared(&catalog, cmd, access) {
            tools.push(
                json!({"type":"function","function":{"name":name,"description":description,
                "parameters":{"type":"object","properties":{"name":{"type":"string","enum":names}},
                "required":["name"],"additionalProperties":false}}}),
            );
        }
    }
    tools
}

fn checked_args(reply: &Reply, tools: &[Value]) -> Result<Value, String> {
    let spec = tools
        .iter()
        .find(|t| t["function"]["name"] == reply.name)
        .ok_or("本轮未授权此工具")?;
    if matches!(reply.name.as_str(), "load_skill" | "preview_install") {
        let args: Value = serde_json::from_str(&reply.args).map_err(|_| "无效的技能参数")?;
        let allowed = &spec["function"]["parameters"]["properties"]["name"]["enum"];
        if args.as_object().is_some_and(|a| a.len() == 1)
            && args["name"].as_str().is_some_and(tasks::valid_name)
            && allowed
                .as_array()
                .is_some_and(|a| a.contains(&args["name"]))
        {
            return Ok(args);
        }
        return Err("只允许选择一个已发现的内置技能".into());
    }
    reply.validate_call()?;
    Ok(json!({}))
}

async fn complete(
    base: &str,
    model: &str,
    key: &str,
    mut messages: Vec<Value>,
    tools: bool,
    skills: bool,
    send: impl Fn(Value),
) -> Result<Value, String> {
    let url = endpoint(base)?;
    if model.trim().is_empty()
        || messages.is_empty()
        || messages.len() > 21
        || messages.iter().any(|m| {
            !matches!(m["role"].as_str(), Some("user" | "assistant")) || !m["content"].is_string()
        })
    {
        return Err("请检查模型名和对话内容".into());
    }
    let client = Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .no_proxy()
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|_| "无法初始化连接")?;
    let available = if tools {
        available(skills).await
    } else {
        vec![]
    };
    let mut steps = Vec::<String>::new();
    for round in 0..=MAX_STEPS {
        let mut body = json!({"model":model,"messages":messages,"stream":true});
        if !available.is_empty() && round < MAX_STEPS {
            body["tools"] = json!(available);
        }
        let mut request = client.post(url.clone()).json(&body);
        if !key.is_empty() {
            request = request.bearer_auth(key);
        }
        let mut response = request
            .send()
            .await
            .map_err(|_| "无法连接模型，请检查地址、网络和证书")?;
        if !response.status().is_success() {
            return Err(format!("模型请求失败 HTTP {}", response.status()));
        }
        let mut reply = Reply::default();
        let mut pending = Vec::new();
        let mut total = 0;
        while let Some(bytes) = response.chunk().await.map_err(|_| "模型连接中断")? {
            total += bytes.len();
            if total > 8 * 1024 * 1024 {
                return Err("模型响应过大".into());
            }
            pending.extend_from_slice(&bytes);
            let mut start = 0;
            for (i, b) in pending.iter().enumerate() {
                if *b == b'\n' {
                    reply.line(&pending[start..i], &send)?;
                    start = i + 1;
                    if reply.done {
                        break;
                    }
                }
            }
            pending.drain(..start);
            if reply.done {
                break;
            }
        }
        if !reply.done {
            reply.line(&pending, &send)?;
        }
        if !reply.done {
            return Err("响应未完整结束，请确认服务支持 SSE 和 [DONE]".into());
        }
        if reply.name.is_empty() {
            if reply.text.trim().is_empty() {
                return Err("模型未返回文本".into());
            }
            return Ok(json!({"content":reply.text,"steps":steps}));
        }
        if round >= MAX_STEPS {
            return Err("已达到四步上限".into());
        }
        let args = checked_args(&reply, &available)?;
        let name = args["name"].as_str().unwrap_or("");
        let used = reply.name;
        let label = if name.is_empty() {
            used.clone()
        } else {
            format!("{used}:{name}")
        };
        if steps.contains(&label) {
            return Err("已中止重复的工具请求".into());
        }
        send(json!({"tool":label}));
        let result = match used.as_str() {
            "load_skill" => tasks::read_skill(name).await?,
            "preview_install" => {
                let plan = tasks::preview(name).await?;
                steps.push(label);
                let text = match plan["action"].as_str() {
                    Some("install") => "已生成安装预览，请在下方核对后确认。此时尚未安装。",
                    Some("skip") => "该技能已安装，无需重复安装。",
                    _ => "目标目录冲突，已阻止安装。",
                };
                return Ok(json!({"content":text,"steps":steps,"preview":plan}));
            }
            _ => summary(&used, &tasks::query(&used).await?)?,
        };
        steps.push(label);
        let id = if reply.id.is_empty() {
            "call_1".to_owned()
        } else {
            reply.id
        };
        messages.push(
            json!({"role":"assistant","content":reply.text,"tool_calls":[
            {"id":id,"type":"function","function":{"name":used,"arguments":args.to_string()}}]}),
        );
        messages.push(json!({"role":"tool","tool_call_id":id,"content":result.to_string()}));
    }
    Err("工具调用次数超过限制".into())
}

#[tauri::command]
pub async fn chat(
    state: State<'_, Chat>,
    base: String,
    model: String,
    key: String,
    messages: Vec<Value>,
    tools: bool,
    skills: bool,
    events: Channel<Value>,
) -> Result<Value, String> {
    let token = Arc::new(());
    let (tx, rx) = oneshot::channel();
    {
        let mut slot = state.0.lock().unwrap();
        if slot.is_some() {
            return Err("已有对话在生成".into());
        }
        *slot = Some((token.clone(), tx));
    }
    let result = tokio::select! {
        _=rx=>return Err("已停止生成".into()),
        result=complete(&base,&model,&key,messages,tools,skills,|event|{let _=events.send(event);})=>result,
    };
    let mut slot = state.0.lock().unwrap();
    if slot.as_ref().is_some_and(|(id, _)| Arc::ptr_eq(id, &token)) {
        slot.take();
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_destination_and_tools() {
        assert!(endpoint("file:///private").is_err());
        assert!(endpoint("http://user:password@host/v1").is_err());
        assert!(endpoint("https://host/v1?key=secret").is_err());
        assert_eq!(
            endpoint("http://localhost:8000/v1/").unwrap().path(),
            "/v1/chat/completions"
        );
        let mut call = Reply {
            name: "shell".into(),
            ..Default::default()
        };
        assert!(call.validate_call().is_err());
        call.name = "skills".into();
        call.args = r#"{"path":"x"}"#.into();
        assert!(call.validate_call().is_err());
        let data = json!({"skills":[{"name":"a","status":"installed","path":"secret"}]});
        assert_eq!(
            summary("skills", &data).unwrap(),
            json!([{"name":"a","status":"installed"}])
        );
    }

    #[test]
    fn restrict_skill_scope_and_access() {
        let catalog =
            json!({"commands":[{"name":"skills install","access":"write","writePolicy":"deny"}]});
        assert!(!declared(&catalog, "skills install", "write"));
        let spec = [
            json!({"function":{"name":"load_skill","parameters":{"properties":{"name":{"enum":["pptx"]}}}}}),
        ];
        let mut call = Reply {
            name: "load_skill".into(),
            args: r#"{"name":"pptx"}"#.into(),
            ..Default::default()
        };
        assert!(checked_args(&call, &spec).is_ok());
        assert!(checked_args(&call, &[]).is_err());
        for args in [
            r#"{"name":"../pptx"}"#,
            r#"{"name":"pptx","yes":true}"#,
            r#"{"name":"--all"}"#,
        ] {
            call.args = args.into();
            assert!(checked_args(&call, &spec).is_err());
        }
    }

    #[cfg(windows)]
    #[test]
    fn discovers_skills_and_previews_without_writing() {
        tauri::async_runtime::block_on(async {
            let tools = available(true).await;
            assert!(tools
                .iter()
                .any(|t| t["function"]["name"] == "preview_install"));
            assert_eq!(tasks::read_skill("pptx").await.unwrap()["name"], "pptx");
            let before = tasks::query("skills").await.unwrap();
            let plan = tasks::preview("pptx").await.unwrap();
            assert_eq!(plan["skill"], "pptx");
            assert_eq!(before, tasks::query("skills").await.unwrap());
        });
    }

    #[test]
    fn cancellation_wakes_receiver() {
        let state = Chat::default();
        let (sender, mut receiver) = oneshot::channel();
        *state.0.lock().unwrap() = Some((Arc::new(()), sender));
        state.cancel();
        assert!(matches!(
            receiver.try_recv(),
            Err(oneshot::error::TryRecvError::Closed)
        ));
    }

    #[cfg(windows)]
    #[test]
    fn local_model_calls_real_cli_then_streams_chinese() {
        use std::{
            io::{BufRead, BufReader, Read, Write},
            net::TcpListener,
        };
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}/v1", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            for round in 0..3 {
                let (mut socket, _) = listener.accept().unwrap();
                socket
                    .set_read_timeout(Some(Duration::from_secs(10)))
                    .unwrap();
                let mut reader = BufReader::new(&socket);
                let mut len = 0;
                loop {
                    let mut line = String::new();
                    assert!(reader.read_line(&mut line).unwrap() > 0);
                    if line == "\r\n" {
                        break;
                    }
                    if let Some(value) = line.to_lowercase().strip_prefix("content-length:") {
                        len = value.trim().parse().unwrap();
                    }
                }
                let mut bytes = vec![0; len];
                reader.read_exact(&mut bytes).unwrap();
                let request: Value = serde_json::from_slice(&bytes).unwrap();
                let deltas = if round == 0 {
                    assert_eq!(request["tools"].as_array().unwrap().len(), 4);
                    vec![
                        json!({"tool_calls":[{"index":0,"id":"a","function":{"name":"runtime","arguments":"{"}}]}),
                        json!({"tool_calls":[{"index":0,"function":{"arguments":"}"}}]}),
                    ]
                } else if round == 1 {
                    assert_eq!(request["messages"][2]["tool_call_id"], "a");
                    assert!(request["messages"][2]["content"]
                        .as_str()
                        .unwrap()
                        .contains("win32"));
                    assert_eq!(request["tools"].as_array().unwrap().len(), 4);
                    vec![
                        json!({"tool_calls":[{"index":0,"id":"b","function":{"name":"skills","arguments":"{}"}}]}),
                    ]
                } else {
                    assert_eq!(request["messages"][4]["tool_call_id"], "b");
                    assert!(!request["messages"][4]["content"]
                        .as_str()
                        .unwrap()
                        .contains("path"));

                    vec![json!({"content":"正"}), json!({"content":"常"})]
                };
                let mut body = String::new();
                for delta in deltas {
                    body.push_str(&format!(
                        "data: {}\r\n\r\n",
                        json!({"choices":[{"delta":delta}]})
                    ));
                }
                body.push_str("data: [DONE]\n\n");
                write!(socket,"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\nContent-Length: {}\r\n\r\n",body.len()).unwrap();
                for bytes in body.as_bytes().chunks(7) {
                    socket.write_all(bytes).unwrap();
                }
            }
        });
        let chunks = Mutex::new(Vec::new());
        let answer = tauri::async_runtime::block_on(complete(
            &base,
            "test",
            "",
            vec![json!({"role":"user","content":"检查环境"})],
            true,
            false,
            |chunk| chunks.lock().unwrap().push(chunk),
        ))
        .unwrap();
        server.join().unwrap();
        assert_eq!(
            answer,
            json!({"content":"正常","steps":["runtime","skills"]})
        );
        assert_eq!(
            chunks.into_inner().unwrap(),
            vec![
                json!({"tool":"runtime"}),
                json!({"tool":"skills"}),
                json!({"text":"正"}),
                json!({"text":"常"})
            ]
        );
    }
}

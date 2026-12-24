use serde_json::{json, Value};
use std::{
    path::PathBuf,
    sync::Mutex,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, State};
use tokio::{process::Command, time::timeout};

fn cli_entry() -> Result<PathBuf, String> {
    #[cfg(debug_assertions)]
    {
        let entry = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../dist/cli.js");
        if entry.is_file() {
            return Ok(entry);
        }
    }
    // npm's global Windows shim is a .cmd. Invoke its JS entry directly without a shell.
    let prefix = std::env::var_os("npm_config_prefix")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("APPDATA").map(|p| PathBuf::from(p).join("npm")));
    prefix.map(|p| p.join("node_modules/@swartzmss/engineer-cli/dist/cli.js"))
        .filter(|p| p.is_file())
        .ok_or_else(|| "未找到 CLI。请运行 npm install -g @swartzmss/engineer-cli，开发时可在仓库根目录运行 npm run build。".into())
}

pub(super) fn command(task: &str) -> Result<&'static [&'static str], String> {
    match task {
        "runtime" => Ok(&["system", "status"]),
        "skills" => Ok(&["skills", "list"]),
        "updates" => Ok(&["system", "auto-update", "status"]),
        "themes" => Ok(&["ppt", "themes"]),
        _ => Err("未知任务".into()),
    }
}

fn parse(task: &str, bytes: &[u8]) -> Result<Value, String> {
    let reply: Value = serde_json::from_slice(bytes).map_err(|_| "CLI 未返回有效 JSON")?;
    let data = &reply["data"];
    let strings = |item: &Value, keys: &[&str]| keys.iter().all(|key| item[*key].is_string());
    let valid = match task {
        "runtime" => {
            data["application"] == "engineer-cli"
                && strings(
                    data,
                    &[
                        "version",
                        "nodeVersion",
                        "platform",
                        "architecture",
                        "checkedAt",
                    ],
                )
        }
        "updates" => strings(data, &["mode"]),
        "skills" | "themes" => data[task].as_array().is_some_and(|items| {
            let key = if task == "skills" { "status" } else { "id" };
            items.iter().all(|item| strings(item, &["name", key]))
        }),
        _ => false,
    };
    if !valid || reply["status"] != "success" {
        return Err("CLI 返回格式不兼容，请检查版本。".into());
    }
    Ok(data.clone())
}

static CLI: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

pub async fn query(task: &str) -> Result<Value, String> {
    let args = command(task)?;
    let _guard = CLI.lock().await;
    execute(task, args).await
}

async fn execute(task: &str, args: &[&str]) -> Result<Value, String> {
    parse(task, &invoke_cli(args).await?)
}

async fn invoke_cli(args: &[&str]) -> Result<Vec<u8>, String> {
    let mut cmd = Command::new("node.exe");
    // Use the CLI's existing non-interactive path to skip post-command maintenance.
    cmd.arg(cli_entry()?)
        .arg("--json")
        .args(args)
        .env("CI", "1")
        .kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    let output = timeout(Duration::from_secs(10), cmd.output())
        .await
        .map_err(|_| "执行超时，请重试。")?
        .map_err(|_| "无法启动 Node.js，请检查 PATH 并重启助手。")?;
    if !output.status.success() {
        return Err(format!(
            "执行失败，请在终端运行 engineer-cli --json {}",
            args.join(" ")
        ));
    }
    Ok(output.stdout)
}

async fn data(args: &[&str], expected: &str) -> Result<Value, String> {
    let reply: Value =
        serde_json::from_slice(&invoke_cli(args).await?).map_err(|_| "CLI 返回格式异常")?;
    if reply["status"] != expected {
        return Err("CLI 返回状态异常".into());
    }
    Ok(reply["data"].clone())
}

pub async fn catalog() -> Option<Value> {
    let _guard = CLI.lock().await;
    data(&["system", "capabilities"], "success").await.ok()
}

pub async fn read_skill(name: &str) -> Result<Value, String> {
    let _guard = CLI.lock().await;
    let skill = data(&["skills", "show", name], "success").await?;
    let content = skill["content"]
        .as_str()
        .filter(|c| c.len() <= 32768)
        .ok_or("Skill 内容无效或过长")?;
    Ok(json!({"name":name,"content":content}))
}

pub fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 100
        && !name.starts_with('-')
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

async fn plan(name: &str) -> Result<Value, String> {
    if !valid_name(name) {
        return Err("无效的技能名".into());
    }
    let data = data(&["--dry-run", "skills", "install", name], "preview").await?;
    let item = &data["actions"][0];
    if data["agent"] != "TRAE"
        || data["scope"] != "global"
        || item["skill"] != name
        || !item["path"].is_string()
        || !item["packageVersion"].is_string()
    {
        return Err("技能安装预览格式异常".into());
    }
    Ok(item.clone())
}

pub async fn preview(name: &str) -> Result<Value, String> {
    let _guard = CLI.lock().await;
    plan(name).await
}

// Only the local confirmation card calls this command. Never expose it to the model.
#[tauri::command]
pub async fn approve_install(window: tauri::WebviewWindow, preview: Value) -> Result<(), String> {
    if window.label() != "status" || preview["action"] != "install" {
        return Err("无效的安装请求".into());
    }
    let name = preview["skill"].as_str().ok_or("技能名缺失")?;
    let _guard = CLI.lock().await;
    if plan(name).await? != preview {
        return Err("预览已变化，请重新申请安装".into());
    }
    let result = data(&["--yes", "skills", "install", name], "success").await?;
    if result["installed"] != json!([name]) {
        return Err("未确认安装结果，请查看 TRAE 技能状态".into());
    }
    Ok(())
}

// Keep results in the process so closing the panel doesn't interrupt a task.
#[derive(Default)]
pub struct Tasks(Mutex<Vec<Value>>);

impl Tasks {
    fn begin(&self, task: &str) -> Result<(), String> {
        let mut log = self.0.lock().unwrap();
        if log.first().is_some_and(|item| item["state"] == "running") {
            return Err("已有任务正在执行".into());
        }
        let id = log
            .first()
            .and_then(|item| item["id"].as_u64())
            .unwrap_or(0)
            + 1;
        let at = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis();
        log.insert(0, json!({"id":id,"task":task,"at":at,"state":"running"}));
        log.truncate(20);
        Ok(())
    }

    fn finish(&self, result: Result<Value, String>, elapsed: Duration) -> &'static str {
        let mut log = self.0.lock().unwrap();
        let item = &mut log[0];
        let state = match result {
            Ok(data) => {
                item["data"] = data;
                "success"
            }
            Err(error) => {
                item["error"] = json!(error);
                "error"
            }
        };
        item["ms"] = json!(elapsed.as_millis());
        item["state"] = json!(state);
        state
    }
}

#[tauri::command]
pub fn task_history(tasks: State<'_, Tasks>) -> Vec<Value> {
    tasks.0.lock().unwrap().clone()
}

#[tauri::command]
pub async fn run_task(app: AppHandle, tasks: State<'_, Tasks>, task: String) -> Result<(), String> {
    command(&task)?;
    tasks.begin(&task)?;
    let _ = app.emit_to("pet", "pet-activity", "working");
    let start = Instant::now();
    let result = query(&task).await;
    let state = tasks.finish(result, start.elapsed());
    let _ = app.emit_to("pet", "pet-activity", state);
    let _ = app.emit_to("status", "task-finished", ());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn reads_built_cli() {
        for task in ["runtime", "skills", "updates", "themes"] {
            tauri::async_runtime::block_on(execute(task, command(task).unwrap())).unwrap();
        }
    }

    #[test]
    fn rejects_unknown_commands_and_invalid_data() {
        assert!(command("system update").is_err());
        for task in ["runtime", "skills", "updates", "themes"] {
            for reply in [
                "bad",
                r#"{"status":"error"}"#,
                r#"{"status":"success","data":{"skills":[{}]}}"#,
            ] {
                assert!(parse(task, reply.as_bytes()).is_err());
            }
        }
    }

    #[test]
    fn serializes_and_bounds_history() {
        let tasks = Tasks::default();
        for _ in 0..21 {
            tasks.begin("runtime").unwrap();
            assert!(tasks.begin("skills").is_err());
            assert_eq!(tasks.finish(Err("failed".into()), Duration::ZERO), "error");
        }
        let log = tasks.0.lock().unwrap();
        assert_eq!(log.len(), 20);
        assert_eq!(log[0]["id"], 21);
        assert_eq!(log[19]["id"], 2);
    }
}

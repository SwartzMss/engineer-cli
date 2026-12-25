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
    // A login launch may not inherit the shortcut's npm prefix.
    let prefixes = std::env::var_os("npm_config_prefix")
        .map(PathBuf::from)
        .into_iter()
        .chain(std::env::var_os("APPDATA").map(|p| PathBuf::from(p).join("npm")));
    let path = std::env::var_os("PATH").unwrap_or_default();
    prefixes.chain(std::env::split_paths(&path).filter(|p|p.is_absolute() && p.join("engineer-cli.cmd").is_file()))
        .map(|p|p.join("node_modules/@swartzmss/engineer-cli/dist/cli.js")).find(|p|p.is_file())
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
    let entry = cli_entry()?;
    if args == ["system", "update"] && entry.ancestors().nth(2).is_some_and(|p| p.is_symlink()) {
        return Err("当前为源码安装，请同步源码并重新构建。".into());
    }
    let mut cmd = Command::new("node.exe");
    // Use the CLI's existing non-interactive path to skip post-command maintenance.
    cmd.arg(entry)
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
        if args == ["system", "update"] {
            let failed: Value = serde_json::from_slice(&output.stdout).unwrap_or_default();
            return Err(match failed["error"]["code"].as_str() {
                Some("UPDATE_UNSUPPORTED_INSTALL") => "当前为源码安装，请同步源码并重新构建。",
                Some("UPDATE_NPM_UNAVAILABLE") => "当前 Node 环境无法调用 npm，请检查 npm 安装。",
                _ => "无法检查更新，请检查 npm 源和网络。",
            }
            .into());
        }
        return Err(format!(
            "执行失败，请在终端运行 engineer-cli --json {}",
            args.join(" ")
        ));
    }
    Ok(output.stdout)
}

#[tauri::command]
pub async fn cli_version() -> Result<String, String> {
    let data = query("runtime").await?;
    Ok(format!(
        "v{}",
        data["version"].as_str().ok_or("缺少版本信息")?
    ))
}

#[tauri::command]
pub async fn check_update(window: tauri::WebviewWindow) -> Result<Value, String> {
    if window.label() != "settings" {
        return Err("请打开设置窗口".into());
    }
    let _guard = CLI.lock().await;
    let reply: Value = serde_json::from_slice(&invoke_cli(&["system", "update"]).await?)
        .map_err(|_| "CLI 返回格式异常")?;
    let data = &reply["data"];
    if reply["status"] != "preview"
        || !data["latestVersion"].is_string()
        || !data["updateAvailable"].is_boolean()
    {
        return Err("无法读取版本信息".into());
    }
    Ok(json!({"latest":data["latestVersion"],"available":data["updateAvailable"]}))
}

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
pub async fn run_task(
    window: tauri::WebviewWindow,
    app: AppHandle,
    tasks: State<'_, Tasks>,
    task: String,
) -> Result<(), String> {
    command(&task)?;
    tasks.begin(&task)?;
    if window.label() == "inbox" {
        if let Err(error) = super::show_status(app.clone(), "status".into()).await {
            tasks.finish(Err(error.clone()), Duration::ZERO);
            let _ = app.emit_to("status", "task-finished", ());
            return Err(error);
        }
        let _ = app.emit_to("status", "task-started", ());
    }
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

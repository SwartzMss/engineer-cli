use chrono::Local;
use serde_json::{json, Value};
use std::{
    path::{Path, PathBuf},
    time::Duration,
};
use tauri::{AppHandle, Manager};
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

fn command(task: &str) -> Result<&'static [&'static str], String> {
    match task {
        "runtime" => Ok(&["system", "status"]),
        "skills" => Ok(&["skills", "list"]),
        "updates" => Ok(&["system", "auto-update", "status"]),
        "capabilities" => Ok(&["system", "capabilities"]),
        "preferences" => Ok(&["preferences", "list"]),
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
        "skills" => data["skills"]
            .as_array()
            .is_some_and(|items| items.iter().all(|item| strings(item, &["name", "status"]))),
        "capabilities" => data["commands"]
            .as_array()
            .is_some_and(|items| items.iter().all(|item| strings(item, &["name", "access"]))),
        "preferences" => data["preferences"].is_array(),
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
    parse(task, &invoke_cli_args(&[], args, 10).await?)
}

async fn invoke_cli_args(
    global_flags: &[&str],
    args: &[&str],
    timeout_secs: u64,
) -> Result<Vec<u8>, String> {
    let entry = cli_entry()?;
    if args == ["system", "update"] && entry.ancestors().nth(2).is_some_and(|p| p.is_symlink()) {
        return Err("当前为源码安装，请同步源码并重新构建。".into());
    }
    let mut cmd = Command::new("node.exe");
    // Use the CLI's existing non-interactive path to skip post-command maintenance.
    cmd.arg(entry)
        .arg("--json")
        .args(global_flags)
        .args(args)
        .env("CI", "1")
        .kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    let output = timeout(Duration::from_secs(timeout_secs), cmd.output())
        .await
        .map_err(|_| "执行超时，请重试。")?
        .map_err(|_| "无法启动 Node.js，请检查 PATH 并重启助手。")?;
    if !output.status.success() {
        let failed: Value = serde_json::from_slice(&output.stdout).unwrap_or_default();
        if args == ["system", "update"] {
            return Err(match failed["error"]["code"].as_str() {
                Some("UPDATE_UNSUPPORTED_INSTALL") => "当前为源码安装，请同步源码并重新构建。",
                Some("UPDATE_NPM_UNAVAILABLE") => "当前 Node 环境无法调用 npm，请检查 npm 安装。",
                _ => "无法检查更新，请检查 npm 源和网络。",
            }
            .into());
        }
        if let Some(msg) = failed["error"]["message"]
            .as_str()
            .filter(|m| !m.is_empty())
        {
            return Err(msg.to_owned());
        }
        return Err(format!(
            "执行失败，请在终端运行 engineer-cli --json {}",
            args.join(" ")
        ));
    }
    Ok(output.stdout)
}

fn check_main(window: &tauri::WebviewWindow) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("请在主窗口操作".into())
    }
}

fn valid_skill_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && name
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

fn valid_pref_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn safe_artifact_path(raw: &str) -> Result<PathBuf, String> {
    let trimmed = raw.trim().trim_matches('"').trim_matches('\'');
    let path = PathBuf::from(trimmed);
    if !path.is_absolute() || !path.is_file() {
        return Err("找不到对应的本地文件".into());
    }
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();
    if !matches!(
        ext.as_str(),
        "html" | "htm" | "pptx" | "md" | "svg" | "png" | "pdf" | "json" | "txt"
    ) {
        return Err("仅支持打开文档、演示文稿或预览类文件".into());
    }
    Ok(path)
}

fn open_with_system(path: &Path) -> Result<(), String> {
    #[cfg(windows)]
    {
        std::process::Command::new("explorer.exe")
            .arg(path)
            .spawn()
            .map_err(|_| "无法调用系统程序打开文件")?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        Err("当前系统暂不支持直接打开文件".into())
    }
}

#[tauri::command]
pub async fn settings_info(window: tauri::WebviewWindow, topic: String) -> Result<Value, String> {
    check_main(&window)?;
    query(&topic).await
}

#[tauri::command]
pub async fn check_update(window: tauri::WebviewWindow) -> Result<Value, String> {
    check_main(&window)?;
    let _guard = CLI.lock().await;
    let reply: Value =
        serde_json::from_slice(&invoke_cli_args(&[], &["system", "update"], 20).await?)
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

#[tauri::command]
pub async fn cli_skill_action(
    window: tauri::WebviewWindow,
    action: String,
    name: Option<String>,
) -> Result<Value, String> {
    check_main(&window)?;
    let _guard = CLI.lock().await;
    if action == "show" {
        let target = name.as_deref().ok_or("缺少技能名称")?;
        if !valid_skill_name(target) {
            return Err("无效的技能名称".into());
        }
        let bytes = invoke_cli_args(&[], &["skills", "show", target], 10).await?;
        let reply: Value = serde_json::from_slice(&bytes).map_err(|_| "CLI 未返回有效 JSON")?;
        if reply["status"] != "success" || !reply["data"]["content"].is_string() {
            return Err("无法读取技能说明".into());
        }
        return Ok(reply["data"].clone());
    }
    let sub = match action.as_str() {
        "install" | "update" | "uninstall" => action.as_str(),
        _ => return Err("不支持的技能操作".into()),
    };
    match name.as_deref() {
        Some(target) => {
            if !valid_skill_name(target) {
                return Err("无效的技能名称".into());
            }
            invoke_cli_args(&["--yes"], &["skills", sub, target], 20).await?;
        }
        None if sub != "uninstall" => {
            invoke_cli_args(&["--yes"], &["skills", sub, "--all"], 20).await?;
        }
        None => return Err("请选择要卸载的技能".into()),
    }
    execute("skills", &["skills", "list"]).await
}

#[tauri::command]
pub async fn cli_preferences(
    window: tauri::WebviewWindow,
    action: String,
    id: Option<String>,
    text: Option<String>,
) -> Result<Value, String> {
    check_main(&window)?;
    let _guard = CLI.lock().await;
    match action.as_str() {
        "list" => return execute("preferences", &["preferences", "list"]).await,
        "add" => {
            let body = text.as_deref().map(str::trim).unwrap_or("");
            if body.is_empty() || body.chars().count() > 500 {
                return Err("请输入 1 至 500 个字符的偏好内容".into());
            }
            invoke_cli_args(&["--yes"], &["preferences", "add", body], 10).await?;
        }
        "edit" => {
            let target = id.as_deref().ok_or("缺少偏好编号")?;
            let body = text.as_deref().map(str::trim).unwrap_or("");
            if !valid_pref_id(target) || body.is_empty() || body.chars().count() > 500 {
                return Err("请检查偏好编号和内容".into());
            }
            invoke_cli_args(&["--yes"], &["preferences", "edit", target, body], 10).await?;
        }
        "remove" => {
            let target = id.as_deref().ok_or("缺少偏好编号")?;
            if !valid_pref_id(target) {
                return Err("无效的偏好编号".into());
            }
            invoke_cli_args(&["--yes"], &["preferences", "remove", target], 10).await?;
        }
        _ => return Err("不支持的偏好操作".into()),
    }
    execute("preferences", &["preferences", "list"]).await
}

#[tauri::command]
pub async fn cli_personality_html(
    window: tauri::WebviewWindow,
    app: AppHandle,
) -> Result<Value, String> {
    check_main(&window)?;
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|_| "无法定位应用数据目录")?
        .join("artifacts");
    std::fs::create_dir_all(&dir).map_err(|_| "无法创建产物目录")?;
    let file = dir.join(format!("personality-{}.html", Local::now().timestamp()));
    let path_str = file.to_string_lossy().into_owned();
    let _guard = CLI.lock().await;
    invoke_cli_args(
        &["--yes"],
        &["personality", "html", "--output", &path_str],
        15,
    )
    .await?;
    open_with_system(&file)?;
    Ok(json!({ "path": path_str }))
}

#[tauri::command]
pub fn open_local_artifact(window: tauri::WebviewWindow, path: String) -> Result<(), String> {
    check_main(&window)?;
    let valid = safe_artifact_path(&path)?;
    open_with_system(&valid)
}

#[cfg(windows)]
fn browse_folder_native(
    owner: Option<isize>,
    title: &str,
    initial: Option<&str>,
) -> Result<Option<String>, String> {
    use windows::{
        core::HSTRING,
        Win32::{
            Foundation::{ERROR_CANCELLED, HWND},
            System::Com::{
                CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize,
                CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
            },
            UI::Shell::{
                FileOpenDialog, IFileOpenDialog, IShellItem, SHCreateItemFromParsingName,
                FOS_FORCEFILESYSTEM, FOS_PATHMUSTEXIST, FOS_PICKFOLDERS, SIGDN_FILESYSPATH,
            },
        },
    };
    unsafe {
        let hr = CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
        let need_uninit = hr.is_ok();
        let result = (|| -> windows::core::Result<Option<String>> {
            let dialog: IFileOpenDialog =
                CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)?;
            let mut opts = dialog.GetOptions()?;
            opts |= FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST;
            dialog.SetOptions(opts)?;
            dialog.SetTitle(&HSTRING::from(title))?;
            if let Some(dir) = initial.map(str::trim).filter(|s| !s.is_empty()) {
                let candidate = Path::new(dir);
                if candidate.is_dir() {
                    if let Ok(folder) =
                        SHCreateItemFromParsingName::<_, _, IShellItem>(&HSTRING::from(dir), None)
                    {
                        let _ = dialog.SetFolder(&folder);
                    }
                }
            }
            let hwnd = owner.map(|p| HWND(p as *mut _));
            match dialog.Show(hwnd) {
                Ok(()) => {}
                Err(e) if e.code() == ERROR_CANCELLED.to_hresult() => return Ok(None),
                Err(e) => return Err(e),
            }
            let item = dialog.GetResult()?;
            let raw = item.GetDisplayName(SIGDN_FILESYSPATH)?;
            let selected = raw.to_string().ok();
            CoTaskMemFree(Some(raw.0.cast()));
            Ok(selected)
        })();
        if need_uninit {
            CoUninitialize();
        }
        result.map_err(|e| format!("无法打开文件夹选择器：{e}"))
    }
}

#[cfg(not(windows))]
fn browse_folder_native(
    _owner: Option<isize>,
    _title: &str,
    _initial: Option<&str>,
) -> Result<Option<String>, String> {
    Err("当前系统暂不支持原生文件夹选择器".into())
}

#[tauri::command]
pub async fn pick_folder(
    window: tauri::WebviewWindow,
    title: Option<String>,
    initial: Option<String>,
) -> Result<Option<String>, String> {
    check_main(&window)?;
    let heading = title
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("选择本地仓库文件夹")
        .to_owned();
    #[cfg(windows)]
    let owner = window.hwnd().ok().map(|h| h.0 as isize);
    #[cfg(not(windows))]
    let owner = None;
    tokio::task::spawn_blocking(move || browse_folder_native(owner, &heading, initial.as_deref()))
        .await
        .map_err(|_| "文件夹选择器意外中止".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn reads_built_cli() {
        for task in [
            "runtime",
            "skills",
            "updates",
            "capabilities",
            "preferences",
        ] {
            tauri::async_runtime::block_on(execute(task, command(task).unwrap())).unwrap();
        }
    }

    #[test]
    fn rejects_unknown_commands_and_invalid_data() {
        assert!(command("system update").is_err());
        assert!(command("themes").is_err());
        assert!(valid_skill_name("code-review"));
        assert!(!valid_skill_name("../secret"));
        assert!(!valid_pref_id("bad id"));
        assert!(safe_artifact_path("C:\\Windows\\System32\\cmd.exe").is_err());
        for task in [
            "runtime",
            "skills",
            "updates",
            "capabilities",
            "preferences",
        ] {
            for reply in [
                "bad",
                r#"{"status":"error"}"#,
                r#"{"status":"success","data":{"skills":[{}]}}"#,
            ] {
                assert!(parse(task, reply.as_bytes()).is_err());
            }
        }
    }
}

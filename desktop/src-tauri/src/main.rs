#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde_json::Value;
use std::{path::PathBuf, time::Duration};
use tauri::{menu::MenuBuilder, tray::TrayIconBuilder, AppHandle, Emitter, Manager, WindowEvent};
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

fn parse_status(bytes: &[u8]) -> Result<Value, String> {
    let reply: Value = serde_json::from_slice(bytes).map_err(|_| "CLI 未返回有效 JSON")?;
    let data = &reply["data"];
    if reply["status"] != "success"
        || data["application"] != "engineer-cli"
        || ![
            "version",
            "nodeVersion",
            "platform",
            "architecture",
            "checkedAt",
        ]
        .iter()
        .all(|key| data[*key].is_string())
    {
        return Err("CLI 状态格式不兼容，请检查版本。".into());
    }
    Ok(data.clone())
}

#[tauri::command]
async fn runtime_status(app: AppHandle) -> Result<Value, String> {
    let _ = app.emit_to("pet", "pet-activity", "working");
    let result = read_status().await;
    let activity = if result.is_ok() { "success" } else { "error" };
    let _ = app.emit_to("pet", "pet-activity", activity);
    result
}

async fn read_status() -> Result<Value, String> {
    let mut cmd = Command::new("node.exe");
    cmd.arg(cli_entry()?)
        .args(["--json", "system", "status"])
        .kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    let output = timeout(Duration::from_secs(10), cmd.output())
        .await
        .map_err(|_| "检查超时，请重试。")?
        .map_err(|_| "无法启动 Node.js，请检查 PATH 并重启助手。")?;
    if !output.status.success() {
        return Err("检查失败，请在终端运行 engineer-cli --json system status。".into());
    }
    parse_status(&output.stdout)
}

#[tauri::command]
async fn show_status(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("status") {
        return window
            .unminimize()
            .and_then(|_| window.show())
            .and_then(|_| window.set_focus())
            .map_err(|e| e.to_string());
    }
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == "status")
        .ok_or("找不到状态窗口配置")?;
    tauri::WebviewWindowBuilder::from_config(&app, config)
        .and_then(|builder| builder.build())
        .map(|_| ())
        .map_err(|e| e.to_string())
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![show_status, runtime_status])
        .setup(|app| {
            let pet = app.get_webview_window("pet").unwrap();
            let menu = MenuBuilder::new(app)
                .text("status", "本机环境")
                .text("show", "显示小跃并恢复交互")
                .text("normal", "桌宠模式")
                .text("compact", "悬浮球模式")
                .text("reset", "移回屏幕中央")
                .text("pass", "鼠标穿透")
                .text("hide", "隐藏小跃")
                .separator()
                .text("exit", "退出助手")
                .build()?;
            TrayIconBuilder::new()
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip("小跃 · Engineer CLI")
                .menu(&menu)
                .on_menu_event(move |app, event| {
                    let result = match event.id().as_ref() {
                        "status" => {
                            let handle = app.clone();
                            tauri::async_runtime::spawn(async move {
                                if let Err(e) = show_status(handle).await {
                                    eprintln!("{e}");
                                }
                            });
                            return;
                        }
                        "show" => pet.set_ignore_cursor_events(false).and_then(|_| pet.show()),
                        "normal" | "compact" => pet
                            .emit_to("pet", "pet-mode", event.id().as_ref() == "compact")
                            .and_then(|_| pet.set_ignore_cursor_events(false))
                            .and_then(|_| pet.show()),
                        "reset" => pet
                            .center()
                            .and_then(|_| pet.set_ignore_cursor_events(false))
                            .and_then(|_| pet.show()),
                        "pass" => pet.set_ignore_cursor_events(true),
                        "hide" => pet.hide(),
                        "exit" => return app.exit(0),
                        _ => return,
                    };
                    if let Err(e) = result {
                        eprintln!("{e}");
                    }
                })
                .build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() != "pet" {
                    return;
                }
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .run(tauri::generate_context!())
        .expect("无法启动桌面助手");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn reads_built_cli() {
        let data = tauri::async_runtime::block_on(read_status()).unwrap();
        assert_eq!(data["platform"], "win32");
    }

    #[test]
    fn accepts_cli_envelope() {
        let reply = br#"{"status":"success","data":{"application":"engineer-cli","version":"0.1.0","nodeVersion":"v22","platform":"win32","architecture":"x64","checkedAt":"2026-12-24T00:00:00Z"}}"#;
        assert_eq!(parse_status(reply).unwrap()["platform"], "win32");
    }

    #[test]
    fn rejects_invalid_replies() {
        for reply in [
            "text",
            r#"{"status":"error"}"#,
            r#"{"status":"success","data":{"application":"engineer-cli"}}"#,
        ] {
            assert!(parse_status(reply.as_bytes()).is_err());
        }
    }
}

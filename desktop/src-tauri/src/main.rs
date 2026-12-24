#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::{menu::MenuBuilder, tray::TrayIconBuilder, AppHandle, Emitter, Manager, WindowEvent};

mod tasks;
use tasks::{run_task, task_history, Tasks};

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
        .manage(Tasks::default())
        .invoke_handler(tauri::generate_handler![
            show_status,
            run_task,
            task_history
        ])
        .setup(|app| {
            let pet = app.get_webview_window("pet").unwrap();
            let menu = MenuBuilder::new(app)
                .text("status", "任务中心")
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

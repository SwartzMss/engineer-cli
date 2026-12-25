#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::{
    menu::{MenuBuilder, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, WindowEvent,
};

mod chat;
mod inbox;
mod settings;
mod tasks;
use tasks::{run_task, task_history, Tasks};

fn window_label(page: &str) -> Result<&str, String> {
    match page {
        "notifications" => Ok("settings"),
        "settings" | "status" | "chat" | "inbox" => Ok(page),
        _ => Err("未知页面".into()),
    }
}

#[tauri::command]
async fn show_status(app: AppHandle, page: String) -> Result<(), String> {
    let label = window_label(&page)?;
    if let Some(window) = app.get_webview_window(label) {
        if page == "notifications" {
            window
                .emit_to(label, "notifications", ())
                .map_err(|e| e.to_string())?;
        }
        return window
            .unminimize()
            .and_then(|_| window.show())
            .and_then(|_| window.set_focus())
            .map_err(|e| e.to_string());
    }
    let mut config = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == label)
        .ok_or("找不到窗口配置")?
        .clone();
    config.url = tauri::WebviewUrl::App(format!("index.html#{page}").into());
    tauri::WebviewWindowBuilder::from_config(&app, &config)
        .and_then(|builder| builder.build())
        .map(|_| ())
        .map_err(|e| e.to_string())
}

fn open(app: &AppHandle, page: &str) {
    let handle = app.clone();
    let page = page.to_owned();
    tauri::async_runtime::spawn(async move {
        if let Err(e) = show_status(handle, page).await {
            eprintln!("{e}");
        }
    });
}

struct Visibility(MenuItem<tauri::Wry>);
fn set_visible(app: &AppHandle, visible: bool) -> tauri::Result<()> {
    if let Some(pet) = app.get_webview_window("pet") {
        if visible {
            pet.show()?
        } else {
            pet.hide()?
        }
        app.state::<Visibility>().0.set_text(if visible {
            "隐藏小跃"
        } else {
            "显示小跃"
        })?;
    }
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_autostart::Builder::new().build())
        .manage(Tasks::default())
        .manage(chat::Chat::default())
        .invoke_handler(tauri::generate_handler![
            chat::agents,
            chat::decide,
            chat::chat,
            chat::stop_chat,
            chat::connection,
            settings::preferences,
            settings::configure,
            settings::pet_ready,
            settings::reset_position,
            tasks::cli_version,
            tasks::check_update,
            show_status,
            run_task,
            inbox::monitor_ready,
            inbox::inbox_state,
            inbox::inbox_action,
            task_history
        ])
        .setup(|app| {
            inbox::start(app.handle())?;
            settings::start(app.handle())?;
            let toggle = MenuItem::with_id(app, "toggle", "显示小跃", true, None::<&str>)?;
            let menu = MenuBuilder::new(app)
                .text("chat", "AI 对话")
                .text("status", "任务中心")
                .text("inbox", "消息中心")
                .separator()
                .item(&toggle)
                .text("settings", "设置")
                .separator()
                .text("exit", "退出")
                .build()?;
            app.manage(Visibility(toggle));
            TrayIconBuilder::new()
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip("小跃 · Engineer CLI")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_tray_icon_event(|tray, event| {
                    if matches!(
                        event,
                        TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        }
                    ) {
                        open(tray.app_handle(), "chat");
                    }
                })
                .on_menu_event(|app, event| match event.id().as_ref() {
                    page @ ("chat" | "status" | "inbox" | "settings") => open(app, page),
                    "toggle" => {
                        if let Some(pet) = app.get_webview_window("pet") {
                            if let Err(e) = pet.is_visible().and_then(|v| set_visible(app, !v)) {
                                eprintln!("{e}");
                            }
                        }
                    }
                    "exit" => {
                        app.state::<chat::Chat>().cancel();
                        app.exit(0)
                    }
                    _ => {}
                })
                .build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "chat" && matches!(event, WindowEvent::Destroyed) {
                window.state::<chat::Chat>().cancel();
            }
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "pet" {
                    api.prevent_close();
                    let _ = set_visible(window.app_handle(), false);
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("无法启动桌面助手");
}

#[cfg(test)]
mod tests {
    use super::window_label;

    #[test]
    fn tray_entries_have_separate_on_demand_windows() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let windows = config["app"]["windows"].as_array().unwrap();
        for page in ["chat", "status", "inbox", "settings"] {
            let label = window_label(page).unwrap();
            assert_eq!(label, page);
            let window = windows.iter().find(|w| w["label"] == label).unwrap();
            assert_eq!(window["create"], false);
        }
        assert_eq!(window_label("notifications").unwrap(), "settings");
        assert!(window_label("pet").is_err());
    }
}

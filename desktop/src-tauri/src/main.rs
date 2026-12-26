#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::{
    menu::{Menu, MenuBuilder, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, WindowEvent,
};

mod automation;
mod chat;
mod cli;
mod inbox;
mod settings;

fn window_label(page: &str) -> Result<&str, String> {
    match page {
        "notifications" | "skills" | "about" => Ok("settings"),
        "settings" | "chat" | "inbox" | "automation" => Ok(page),
        name if name
            .strip_prefix("run-")
            .is_some_and(|n| n.parse::<u64>().is_ok()) =>
        {
            Ok("automation")
        }
        _ => Err("未知页面".into()),
    }
}

#[tauri::command]
async fn show_status(app: AppHandle, page: String) -> Result<(), String> {
    let label = window_label(&page)?;
    if let Some(window) = app.get_webview_window(label) {
        if label != page {
            window
                .emit_to(
                    label,
                    if label == "settings" {
                        "settings-page"
                    } else {
                        "open-run"
                    },
                    &page,
                )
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

struct Menus {
    assistant: Menu<tauri::Wry>,
    toggle: MenuItem<tauri::Wry>,
    edit: Menu<tauri::Wry>,
    copy: Menu<tauri::Wry>,
}

#[tauri::command]
async fn context_menu(
    window: tauri::WebviewWindow,
    menus: tauri::State<'_, Menus>,
    editable: bool,
) -> Result<(), String> {
    let menu = match window.label() {
        "pet" => &menus.assistant,
        "chat" if editable => &menus.edit,
        "chat" => &menus.copy,
        _ => return Ok(()),
    };
    window.popup_menu(menu).map_err(|e| e.to_string())
}

fn set_visible(app: &AppHandle, visible: bool) -> tauri::Result<()> {
    if let Some(pet) = app.get_webview_window("pet") {
        if visible {
            pet.show()?
        } else {
            pet.hide()?
        }
        app.state::<Menus>().toggle.set_text(if visible {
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
        .manage(chat::Chat::default())
        .invoke_handler(tauri::generate_handler![
            chat::agents,
            chat::decide,
            chat::chat,
            chat::stop_chat,
            settings::preferences,
            settings::configure,
            settings::pet_ready,
            settings::reset_position,
            cli::settings_info,
            cli::check_update,
            show_status,
            context_menu,
            automation::monitor_ready,
            automation::automation_action,
            inbox::inbox_state,
            inbox::inbox_action,
        ])
        .setup(|app| {
            automation::start(app.handle())?;
            settings::start(app.handle())?;
            let toggle = MenuItem::with_id(app, "toggle", "显示小跃", true, None::<&str>)?;
            let menu = MenuBuilder::new(app)
                .text("chat", "AI 对话")
                .text("automation", "自动化")
                .text("inbox", "消息中心")
                .separator()
                .item(&toggle)
                .text("settings", "设置")
                .separator()
                .text("exit", "退出")
                .build()?;
            app.manage(Menus {
                assistant: menu.clone(),
                toggle,
                edit: MenuBuilder::new(app)
                    .cut_with_text("剪切")
                    .copy_with_text("复制")
                    .paste_with_text("粘贴")
                    .separator()
                    .select_all_with_text("全选")
                    .build()?,
                copy: MenuBuilder::new(app).copy_with_text("复制").build()?,
            });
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
                    page @ ("chat" | "automation" | "inbox" | "settings") => open(app, page),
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
                let _ = window.emit_to("pet", "thinking", false);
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
        for page in ["chat", "automation", "inbox", "settings"] {
            let label = window_label(page).unwrap();
            assert_eq!(label, page);
            let window = windows.iter().find(|w| w["label"] == label).unwrap();
            assert_eq!(window["create"], false);
        }
        for page in ["notifications", "skills", "about"] {
            assert_eq!(window_label(page).unwrap(), "settings");
        }
        assert_eq!(window_label("run-12").unwrap(), "automation");
        assert!(window_label("status").is_err());
        assert!(windows.iter().all(|w| w["label"] != "status"));
        assert!(window_label("pet").is_err());
    }
}

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::{
    menu::{Menu, MenuBuilder, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, WindowEvent,
};

mod agents;
mod automation;
mod chat;
mod cli;
mod inbox;
mod knowledge;
mod settings;
mod updater;

fn valid_page(page: &str) -> Result<(), String> {
    match page {
        "chat" | "agents" | "knowledge" | "workbench" | "inbox" | "automation" | "settings"
        | "general" | "wardrobe" | "skills" | "preferences" | "capabilities" | "notifications"
        | "about" => Ok(()),
        name if name
            .strip_prefix("run-")
            .is_some_and(|n| n.parse::<u64>().is_ok()) =>
        {
            Ok(())
        }
        name if name
            .strip_prefix("chat-")
            .is_some_and(|n| n.parse::<u64>().is_ok()) =>
        {
            Ok(())
        }
        _ => Err("未知页面".into()),
    }
}

#[tauri::command]
async fn show_status(app: AppHandle, page: String) -> Result<(), String> {
    valid_page(&page)?;
    if let Some(window) = app.get_webview_window("main") {
        window
            .emit_to("main", "navigate", &page)
            .map_err(|e| e.to_string())?;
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
        .find(|w| w.label == "main")
        .ok_or("找不到窗口配置")?
        .clone();
    let name = app.state::<settings::Preferences>().current_name();
    config.title = settings::window_title("main", name);
    config.url = tauri::WebviewUrl::App(format!("index.html#{page}").into());
    let built = tauri::WebviewWindowBuilder::from_config(&app, &config)
        .and_then(|builder| builder.build())
        .map_err(|e| e.to_string())?;
    settings::apply_window_identity(&app, &built);
    Ok(())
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

pub(crate) struct Menus {
    assistant: Menu<tauri::Wry>,
    pub(crate) toggle: MenuItem<tauri::Wry>,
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
        "main" if editable => &menus.edit,
        "main" => &menus.copy,
        _ => return Ok(()),
    };
    window.popup_menu(menu).map_err(|e| e.to_string())
}

fn set_visible(app: &AppHandle, visible: bool) -> tauri::Result<()> {
    if let Some(pet) = app.get_webview_window("pet") {
        let name = app.state::<settings::Preferences>().current_name();
        let _ = pet.set_title(name);
        if visible {
            pet.show()?
        } else {
            pet.hide()?
        }
        app.state::<Menus>().toggle.set_text(if visible {
            format!("隐藏{name}")
        } else {
            format!("显示{name}")
        })?;
    }
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_autostart::Builder::new().build())
        .manage(chat::Chat::default())
        .invoke_handler(tauri::generate_handler![
            agents::agents_action,
            knowledge::knowledge_action,
            chat::agents,
            chat::trae_models,
            chat::active_chats,
            chat::decide,
            chat::chat,
            chat::history::chat_history,
            chat::stop_chat,
            settings::preferences,
            settings::configure,
            settings::pet_ready,
            settings::reset_position,
            settings::sync_character_icon,
            cli::settings_info,
            cli::check_update,
            cli::configure_cli_update,
            updater::check_desktop_update,
            updater::install_desktop_update,
            cli::cli_skill_action,
            cli::cli_preferences,
            cli::cli_personality_html,
            cli::open_local_artifact,
            cli::pick_folder,
            cli::pick_files,
            cli::save_pasted_image,
            cli::detect_trae_skills,
            cli::read_trae_skill_doc,
            show_status,
            context_menu,
            automation::monitor_ready,
            automation::automation_action,
            inbox::inbox_state,
            inbox::inbox_action,
        ])
        .setup(|app| {
            updater::cleanup_old_binary();
            automation::start(app.handle())?;
            settings::start(app.handle())?;
            let name = app.state::<settings::Preferences>().current_name();
            let toggle =
                MenuItem::with_id(app, "toggle", format!("显示{name}"), true, None::<&str>)?;
            let menu = MenuBuilder::new(app)
                .text("chat", "对话")
                .text("automation", "自动化")
                .text("agents", "团队")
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
            TrayIconBuilder::with_id("tray")
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip(format!("{name} · Engineer CLI"))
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
                    page @ ("chat" | "agents" | "knowledge" | "automation" | "inbox"
                    | "settings") => open(app, page),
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
    use super::valid_page;

    #[test]
    fn workspace_uses_single_on_demand_main_window() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let windows = config["app"]["windows"].as_array().unwrap();
        assert_eq!(windows.len(), 2);
        let main = windows.iter().find(|w| w["label"] == "main").unwrap();
        assert_eq!(main["create"], false);
        assert!(windows.iter().any(|w| w["label"] == "pet"));
        for page in [
            "chat",
            "agents",
            "knowledge",
            "workbench",
            "inbox",
            "automation",
            "settings",
            "general",
            "wardrobe",
            "skills",
            "preferences",
            "capabilities",
            "notifications",
            "about",
            "run-12",
        ] {
            assert!(valid_page(page).is_ok());
        }
        assert!(valid_page("status").is_err());
        assert!(valid_page("pet").is_err());
    }
}

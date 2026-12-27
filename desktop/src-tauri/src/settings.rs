use crate::{chat, inbox, set_visible};
use serde_json::{json, Value};
use std::{
    fs,
    path::PathBuf,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};
use tauri::{image::Image, AppHandle, Emitter, Manager, State, WebviewWindow};
use tauri_plugin_autostart::ManagerExt;

pub struct Preferences {
    path: PathBuf,
    values: Mutex<Value>,
    icon: Mutex<Option<Image<'static>>>,
    tray_anim: Arc<AtomicU64>,
}

pub fn character_name(id: &str) -> &'static str {
    match id {
        "ninja" => "小忍者",
        "cat" => "未来猫",
        "shiba" => "小柴犬",
        "ghost" => "小幽灵",
        "dino" => "小恐龙",
        _ => "小跃",
    }
}

pub fn window_title(_label: &str, name: &str) -> String {
    name.to_owned()
}

impl Preferences {
    pub fn current_name(&self) -> &'static str {
        let saved = self.values.lock().unwrap();
        character_name(saved["character"].as_str().unwrap_or("robot"))
    }
    pub fn current_icon(&self) -> Option<Image<'static>> {
        self.icon.lock().unwrap().clone()
    }
    pub fn current_permission(&self) -> String {
        let saved = self.values.lock().unwrap();
        saved["permission"].as_str().unwrap_or("full").to_owned()
    }
}

pub fn apply_window_identity(app: &AppHandle, window: &WebviewWindow) {
    let prefs = app.state::<Preferences>();
    let name = prefs.current_name();
    let _ = window.set_title(&window_title(window.label(), name));
    if let Some(icon) = prefs.current_icon() {
        let _ = window.set_icon(icon);
    }
}

fn defaults() -> Value {
    json!({"top":true,"compact":null,"character":"robot","size":"medium","agent":"TRAE CLI","sound":true,"permission":"full"})
}
fn valid(key: &str, value: &Value) -> bool {
    match key {
        "top" | "compact" | "sound" => value.is_boolean(),
        "character" => matches!(
            value.as_str(),
            Some("robot" | "ninja" | "cat" | "shiba" | "ghost" | "dino")
        ),
        "size" => matches!(value.as_str(), Some("small" | "medium" | "large")),
        "permission" => matches!(value.as_str(), Some("full" | "workspace" | "readonly")),
        "agent" => chat::agents().iter().any(|a| a["name"] == *value),
        _ => false,
    }
}

pub fn start(app: &AppHandle) -> tauri::Result<()> {
    let path = app.path().app_config_dir()?.join("settings.json");
    let mut values = defaults();
    if let Some(Value::Object(saved)) = fs::read(&path)
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
    {
        for (key, v) in saved {
            if valid(&key, &v) {
                values[key] = v;
            }
        }
    }
    app.manage(Preferences {
        path,
        values: Mutex::new(values),
        icon: Mutex::new(None),
        tray_anim: Arc::new(AtomicU64::new(0)),
    });
    Ok(())
}

#[tauri::command]
pub fn sync_character_icon(
    window: WebviewWindow,
    app: AppHandle,
    state: State<'_, Preferences>,
    rgba: Vec<u8>,
    tray_rgba: Option<Vec<u8>>,
    tray_frames: Option<Vec<Vec<u8>>>,
    width: u32,
    height: u32,
) -> Result<(), String> {
    if window.label() != "pet" {
        return Err("无效窗口".into());
    }
    let expected = (width * height * 4) as usize;
    if width != 64 || height != 64 || rgba.len() != expected {
        return Err("无效图标尺寸".into());
    }
    let icon = Image::new_owned(rgba, width, height);
    *state.icon.lock().unwrap() = Some(icon.clone());
    for label in ["pet", "main"] {
        if let Some(win) = app.get_webview_window(label) {
            let _ = win.set_icon(icon.clone());
        }
    }

    let anim_gen = state.tray_anim.fetch_add(1, Ordering::SeqCst) + 1;
    let frames: Vec<Image<'static>> = tray_frames
        .unwrap_or_default()
        .into_iter()
        .take(8)
        .filter(|b| b.len() == expected)
        .map(|b| Image::new_owned(b, width, height))
        .collect();

    if frames.len() > 1 {
        if let Some(tray) = app.tray_by_id("tray") {
            let _ = tray.set_icon(Some(frames[0].clone()));
        }
        let counter = state.tray_anim.clone();
        let handle = app.clone();
        tauri::async_runtime::spawn(async move {
            let mut idx = 0usize;
            loop {
                tokio::time::sleep(Duration::from_millis(240)).await;
                if counter.load(Ordering::SeqCst) != anim_gen {
                    break;
                }
                idx = (idx + 1) % frames.len();
                let Some(tray) = handle.tray_by_id("tray") else {
                    break;
                };
                if tray.set_icon(Some(frames[idx].clone())).is_err() {
                    break;
                }
            }
        });
    } else {
        let tray_icon = match tray_rgba {
            Some(bytes) if bytes.len() == expected => Image::new_owned(bytes, width, height),
            _ => frames.into_iter().next().unwrap_or_else(|| icon.clone()),
        };
        if let Some(tray) = app.tray_by_id("tray") {
            let _ = tray.set_icon(Some(tray_icon));
        }
    }
    Ok(())
}

#[tauri::command]
pub fn preferences(app: AppHandle, state: State<'_, Preferences>) -> Value {
    let mut values = state.values.lock().unwrap().clone();
    values["autostart"] = json!(app.autolaunch().is_enabled().ok());
    values["version"] = json!(app.package_info().version.to_string());
    values
}

#[tauri::command]
pub fn pet_ready(
    window: WebviewWindow,
    app: AppHandle,
    state: State<'_, Preferences>,
) -> Result<(), String> {
    if window.label() != "pet" {
        return Err("无效窗口".into());
    }
    let values = state.values.lock().unwrap().clone();
    window
        .set_always_on_top(values["top"] == true)
        .map_err(|e| e.to_string())?;
    set_visible(&app, true).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn reset_position(window: WebviewWindow, app: AppHandle) -> Result<(), String> {
    if window.label() != "main" {
        return Err("请在主窗口操作".into());
    }
    let pet = app.get_webview_window("pet").ok_or("找不到小跃")?;
    pet.center()
        .and_then(|_| set_visible(&app, true))
        .map_err(|e| e.to_string())
}

fn apply(app: &AppHandle, pet: &WebviewWindow, key: &str, values: &Value) -> tauri::Result<()> {
    match key {
        "top" => pet.set_always_on_top(values["top"] == true),
        "compact" | "size" | "sound" => pet.emit_to("pet", "pet-appearance", values),
        "character" => {
            let name = character_name(values["character"].as_str().unwrap_or("robot"));
            for label in ["pet", "main"] {
                let _ = app.emit_to(label, "pet-appearance", values);
                if let Some(win) = app.get_webview_window(label) {
                    let _ = win.set_title(&window_title(label, name));
                }
            }
            if let Ok(visible) = pet.is_visible() {
                let _ = app.state::<crate::Menus>().toggle.set_text(if visible {
                    format!("隐藏{name}")
                } else {
                    format!("显示{name}")
                });
            }
            Ok(())
        }
        _ => Ok(()),
    }
}

#[tauri::command]
pub fn configure(
    window: WebviewWindow,
    app: AppHandle,
    state: State<'_, Preferences>,
    key: String,
    value: Value,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("请在主窗口修改设置".into());
    }
    if key == "autostart" && value.is_boolean() {
        let launch = app.autolaunch();
        return if value == true {
            launch.enable()
        } else {
            launch.disable()
        }
        .map_err(|e| format!("无法更新开机自启动：{e}"));
    }
    if !valid(&key, &value) {
        return Err("不支持的设置".into());
    }
    let pet = app.get_webview_window("pet").ok_or("找不到小跃")?;
    let mut saved = state.values.lock().unwrap();
    let mut next = saved.clone();
    next[&key] = value.clone();
    let temp = state.path.with_extension("tmp");
    fs::create_dir_all(state.path.parent().unwrap())
        .and_then(|_| fs::write(&temp, next.to_string()))
        .map_err(|_| "无法写入设置")?;
    apply(&app, &pet, &key, &next).map_err(|e| e.to_string())?;
    if fs::rename(&temp, &state.path).is_err() {
        let _ = apply(&app, &pet, &key, &saved);
        return Err("无法保存设置".into());
    }
    *saved = next;
    drop(saved);
    if key == "character" {
        let engine = app.state::<crate::automation::Engine>();
        let inner = engine.inner.lock().unwrap();
        inbox::sync_pet(&app, &inner.db);
    }
    if key == "agent" {
        let _ = app.emit_to("chat", "default-agent", value.clone());
    }
    if key == "permission" {
        app.state::<chat::Chat>().clear_idle();
        let _ = app.emit_to("main", "permission-changed", value);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn accepts_only_builtin_appearances() {
        let initial = defaults();
        assert_eq!(initial["character"], "robot");
        assert_eq!(initial["size"], "medium");
        for id in ["robot", "ninja", "cat", "shiba", "ghost", "dino"] {
            assert!(valid("character", &json!(id)));
        }
        for size in ["small", "medium", "large"] {
            assert!(valid("size", &json!(size)));
        }
        assert!(!valid("character", &json!("../unknown")));
        assert!(!valid("size", &json!(0)));
    }

    #[test]
    fn validates_supported_preferences() {
        let initial = defaults();
        assert_eq!(initial["top"], true);
        assert_eq!(initial["agent"], "TRAE CLI");
        assert_eq!(initial["sound"], true);
        assert_eq!(initial["permission"], "full");
        assert!(valid("compact", &json!(true)));
        assert!(valid("sound", &json!(false)));
        for mode in ["full", "workspace", "readonly"] {
            assert!(valid("permission", &json!(mode)));
        }
        assert!(!valid("permission", &json!("yolo")));
        assert!(!valid("startupVisible", &json!(false)));
        assert!(!valid("pass", &json!(true)));
        assert!(!valid("agent", &json!("arbitrary.exe")));
        assert!(!valid("autostart", &json!(true)));
    }
}

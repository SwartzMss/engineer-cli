use crate::{chat, set_visible};
use serde_json::{json, Value};
use std::{fs, path::PathBuf, sync::Mutex};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tauri_plugin_autostart::ManagerExt;

pub struct Preferences {
    path: PathBuf,
    values: Mutex<Value>,
}

fn defaults() -> Value {
    json!({"startupVisible":true,"top":true,"pass":false,"compact":null,"agent":"TRAE CLI"})
}
fn valid(key: &str, value: &Value) -> bool {
    match key {
        "startupVisible" | "top" | "pass" | "compact" => value.is_boolean(),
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
    });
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
    window
        .set_ignore_cursor_events(values["pass"] == true)
        .map_err(|e| e.to_string())?;
    set_visible(&app, values["startupVisible"] == true).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn reset_position(window: WebviewWindow, app: AppHandle) -> Result<(), String> {
    if window.label() != "settings" {
        return Err("请打开设置窗口".into());
    }
    let pet = app.get_webview_window("pet").ok_or("找不到小跃")?;
    pet.center()
        .and_then(|_| set_visible(&app, true))
        .map_err(|e| e.to_string())
}

fn apply(pet: &WebviewWindow, key: &str, value: &Value) -> tauri::Result<()> {
    match key {
        "top" => pet.set_always_on_top(value == true),
        "pass" => pet.set_ignore_cursor_events(value == true),
        "compact" => pet.emit_to("pet", "pet-mode", value == true),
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
    if window.label() != "settings" {
        return Err("请打开设置窗口".into());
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
    apply(&pet, &key, &value).map_err(|e| e.to_string())?;
    if fs::rename(&temp, &state.path).is_err() {
        let _ = apply(&pet, &key, &saved[&key]);
        return Err("无法保存设置".into());
    }
    *saved = next;
    drop(saved);
    if key == "agent" {
        let _ = app.emit_to("status", "default-agent", value);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn starts_visible_and_interactive() {
        let initial = defaults();
        assert_eq!(initial["startupVisible"], true);
        assert_eq!(initial["pass"], false);
        assert_eq!(initial["agent"], "TRAE CLI");
        assert!(valid("compact", &json!(true)));
        assert!(!valid("pass", &json!("true")));
        assert!(!valid("agent", &json!("arbitrary.exe")));
        assert!(!valid("autostart", &json!(true)));
    }
}

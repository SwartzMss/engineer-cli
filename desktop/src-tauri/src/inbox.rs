use crate::tasks;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    path::PathBuf,
    sync::{Mutex, Once},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::Notify;

const INTERVAL: Duration = Duration::from_secs(15 * 60);

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

// Internal event boundary. No command line, URL or script comes from the event.
struct Notice {
    title: &'static str,
    text: String,
}

fn issue(task: &str, result: &Result<Value, String>) -> Option<Notice> {
    let data = match result {
        Err(error) => {
            return Some(Notice {
                title: if task == "skills" {
                    "技能查询失败"
                } else {
                    "更新查询失败"
                },
                text: error.clone(),
            })
        }
        Ok(v) => v,
    };
    match task {
        "skills" => {
            let mut names: Vec<_> = data["skills"]
                .as_array()?
                .iter()
                .filter(|s| s["status"] == "conflict")
                .filter_map(|s| s["name"].as_str())
                .collect();
            names.sort_unstable();
            (!names.is_empty()).then(|| Notice {
                title: "技能目录冲突",
                text: names.join("、"),
            })
        }
        "updates" if data["outcome"] == "available" => Some(Notice {
            title: "发现新版本",
            text: format!(
                "上次检查发现版本 {}，请核对当前 CLI 版本。",
                data["latest"].as_str().unwrap_or("未知")
            ),
        }),
        "updates" if data["outcome"] == "failed" => Some(Notice {
            title: "更新检查失败",
            text: "上次自动检查未成功，请确认 npm 源和网络。".into(),
        }),
        _ => None,
    }
}

#[derive(Default)]
struct Inbox {
    enabled: bool,
    quiet: bool,
    generation: u64,
    last: Option<u64>,
    next_id: u64,
    active: HashMap<String, String>,
    messages: Vec<Value>,
}

impl Inbox {
    fn snapshot(&self) -> Value {
        json!({"enabled":self.enabled,"quiet":self.quiet,"last":self.last,"messages":self.messages})
    }

    fn observe(&mut self, task: &str, notice: Option<Notice>) -> Option<&'static str> {
        let Some(event) = notice else {
            self.active.remove(task);
            return None;
        };
        let key = format!("{}:{}", event.title, event.text);
        if self.active.get(task) == Some(&key) {
            return None;
        }
        self.active.insert(task.into(), key);
        self.next_id += 1;
        self.messages.insert(
            0,
            json!({"id":self.next_id,"at":now(),"task":task,
            "title":event.title,"text":event.text,"read":false}),
        );
        self.messages.truncate(50);
        (!self.quiet).then_some(event.title)
    }
}

pub struct Monitor {
    inner: Mutex<Inbox>,
    started: Once,
    wake: Notify,
    path: PathBuf,
}

pub fn start(app: &AppHandle) -> tauri::Result<()> {
    let path = app.path().app_config_dir()?.join("monitor.json");
    let saved: Value = fs::read(&path)
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default();
    let inbox = Inbox {
        enabled: saved["enabled"] == true,
        quiet: saved["quiet"] == true,
        ..Default::default()
    };
    app.manage(Monitor {
        inner: Mutex::new(inbox),
        started: Once::new(),
        wake: Notify::new(),
        path,
    });
    Ok(())
}

// Start once, after the pet has registered its bubble listener.
#[tauri::command]
pub fn monitor_ready(app: AppHandle, monitor: State<'_, Monitor>) {
    monitor.started.call_once(|| {
        tauri::async_runtime::spawn(watch(app));
    });
}

#[tauri::command]
pub fn inbox_state(monitor: State<'_, Monitor>) -> Value {
    monitor.inner.lock().unwrap().snapshot()
}

#[tauri::command]
pub fn inbox_action(
    app: AppHandle,
    monitor: State<'_, Monitor>,
    action: String,
) -> Result<Value, String> {
    let mut inbox = monitor.inner.lock().unwrap();
    match action.as_str() {
        "read" => {
            for msg in &mut inbox.messages {
                msg["read"] = json!(true);
            }
        }
        "toggle" | "quiet" => {
            let enabled = inbox.enabled ^ (action == "toggle");
            let quiet = inbox.quiet ^ (action == "quiet");
            fs::create_dir_all(monitor.path.parent().unwrap())
                .and_then(|_| {
                    fs::write(
                        &monitor.path,
                        json!({"enabled":enabled,"quiet":quiet}).to_string(),
                    )
                })
                .map_err(|_| "无法保存设置，请检查配置目录权限")?;
            inbox.quiet = quiet;
            if enabled != inbox.enabled {
                inbox.enabled = enabled;
                inbox.generation += 1;
                monitor.wake.notify_one();
            }
            if quiet || !enabled {
                let _ = app.emit_to("pet", "notice", "");
            }
        }
        _ => return Err("未知消息操作".into()),
    }
    let _ = app.emit_to("status", "inbox-changed", ());
    Ok(inbox.snapshot())
}

async fn watch(app: AppHandle) {
    let monitor = app.state::<Monitor>();
    loop {
        let generation = {
            let inbox = monitor.inner.lock().unwrap();
            inbox.enabled.then_some(inbox.generation)
        };
        let Some(generation) = generation else {
            monitor.wake.notified().await;
            continue;
        };
        let mut results = Vec::new();
        for task in ["skills", "updates"] {
            if monitor.inner.lock().unwrap().generation != generation {
                break;
            }
            let result = tasks::query(task).await;
            results.push((task, issue(task, &result)));
        }
        {
            let mut inbox = monitor.inner.lock().unwrap();
            if inbox.generation == generation {
                let mut alerts = Vec::new();
                for (task, event) in results {
                    if let Some(title) = inbox.observe(task, event) {
                        alerts.push(title);
                    }
                }
                inbox.last = Some(now());
                if !alerts.is_empty() {
                    let title = if alerts.len() > 1 {
                        "多条新消息"
                    } else {
                        alerts[0]
                    };
                    let _ = app.emit_to("pet", "notice", title);
                }
                let _ = app.emit_to("status", "inbox-changed", ());
            }
        }
        let _ = tokio::time::timeout(INTERVAL, monitor.wake.notified()).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn dedup_until_resolved_and_ignore_order() {
        let mut inbox = Inbox::default();
        let a = json!({"name":"A","status":"conflict"});
        let b = json!({"name":"B","status":"conflict"});
        let check = |items: Value| issue("skills", &Ok(json!({"skills": items})));
        assert!(inbox.observe("skills", check(json!([a, b]))).is_some());
        assert!(inbox.observe("skills", check(json!([b, a]))).is_none());
        inbox.observe("skills", check(json!([])));
        assert!(inbox.observe("skills", check(json!([a, b]))).is_some());
        assert_eq!(inbox.messages.len(), 2);
    }

    #[test]
    fn quiet_records_changes_without_bubbles_and_bounds_history() {
        let mut inbox = Inbox {
            quiet: true,
            ..Default::default()
        };
        assert!(issue("updates", &Ok(json!({"outcome":"current"}))).is_none());
        for i in 0..55 {
            let data = json!({"outcome":"available","latest":i.to_string()});
            assert!(inbox
                .observe("updates", issue("updates", &Ok(data)))
                .is_none());
        }
        assert_eq!(inbox.messages.len(), 50);
        assert_eq!(inbox.messages[0]["id"], 55);
        assert_eq!(inbox.messages[0]["read"], false);
    }
}

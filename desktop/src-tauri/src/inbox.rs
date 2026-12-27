use super::automation::{store::DbResult, Engine};
use rusqlite::Connection;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};

// Internal event boundary. No command line, URL or script comes from the event.
pub(crate) struct Notice {
    pub title: &'static str,
    pub text: String,
}

pub(crate) fn issue(task: &str, result: &Result<Value, String>) -> Option<Notice> {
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

pub(crate) fn alert_state(db: &Connection) -> rusqlite::Result<Value> {
    let quiet = db.query_row("SELECT quiet FROM config WHERE id=1", [], |r| {
        r.get::<_, bool>(0)
    })?;
    let unread = db.query_row("SELECT COUNT(*) FROM messages WHERE read=0", [], |r| {
        r.get::<_, i64>(0)
    })?;
    let waiting = db.query_row(
        "SELECT COUNT(*) FROM runs WHERE status='waiting' AND finished IS NULL",
        [],
        |r| r.get::<_, i64>(0),
    )?;
    let failed = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM messages m JOIN runs r ON r.id=m.run WHERE m.read=0 AND r.status='failed')",
        [],
        |r| r.get::<_, bool>(0),
    )?;
    Ok(json!({
        "quiet": quiet,
        "unread": unread,
        "waiting": waiting,
        "failed": failed,
    }))
}

pub(crate) fn tray_tooltip(name: &str, alerts: &Value) -> String {
    let waiting = alerts["waiting"].as_i64().unwrap_or(0);
    let unread = alerts["unread"].as_i64().unwrap_or(0);
    if waiting > 0 {
        format!("{name} · {waiting} 项待授权")
    } else if unread > 0 {
        format!("{name} · {unread} 条未读消息")
    } else {
        format!("{name} · Engineer CLI")
    }
}

pub(crate) fn sync_pet(app: &AppHandle, db: &Connection) {
    if let Ok(alerts) = alert_state(db) {
        let name = app.state::<crate::settings::Preferences>().current_name();
        let _ = app.emit_to("pet", "pet-alerts", &alerts);
        let _ = app.emit_to("main", "pet-alerts", &alerts);
        if let Some(tray) = app.tray_by_id("tray") {
            let _ = tray.set_tooltip(Some(tray_tooltip(name, &alerts)));
        }
    }
}

pub(crate) fn snapshot(db: &Connection) -> rusqlite::Result<Value> {
    let alerts = alert_state(db)?;
    let mut stmt = db.prepare(
        "SELECT m.id,m.run,m.at,m.title,m.body,m.read,r.status,r.finished
         FROM messages m LEFT JOIN runs r ON r.id=m.run
         ORDER BY m.id DESC LIMIT 50",
    )?;
    let messages=stmt.query_map([],|r|Ok(json!({
        "id":r.get::<_,i64>(0)?, "run":r.get::<_,i64>(1)?, "at":r.get::<_,i64>(2)?*1000,
        "title":r.get::<_,String>(3)?, "text":r.get::<_,String>(4)?, "read":r.get::<_,bool>(5)?,
        "status":r.get::<_,Option<String>>(6)?, "finished":r.get::<_,Option<i64>>(7)?
    })))?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(json!({
        "quiet": alerts["quiet"],
        "unread": alerts["unread"],
        "waiting": alerts["waiting"],
        "failed": alerts["failed"],
        "messages": messages,
    }))
}

pub(crate) fn apply_action(
    db: &Connection,
    action: &str,
    id: Option<i64>,
) -> Result<(Value, Value), String> {
    match action {
        "quiet" => db.execute("UPDATE config SET quiet=NOT quiet WHERE id=1", []),
        "read" => match id {
            Some(msg_id) => db.execute("UPDATE messages SET read=1 WHERE id=?", [msg_id]),
            None => db.execute("UPDATE messages SET read=1", []),
        },
        "unread" => match id {
            Some(msg_id) => db.execute("UPDATE messages SET read=0 WHERE id=?", [msg_id]),
            None => return Err("缺少消息编号".into()),
        },
        "delete" => match id {
            Some(msg_id) => db.execute("DELETE FROM messages WHERE id=?", [msg_id]),
            None => return Err("缺少消息编号".into()),
        },
        "clear-read" => db.execute("DELETE FROM messages WHERE read=1", []),
        _ => return Err("未知消息操作".into()),
    }
    .db()?;
    Ok((snapshot(db).db()?, alert_state(db).db()?))
}

#[tauri::command]
pub fn inbox_state(engine: State<'_, Engine>) -> Result<Value, String> {
    snapshot(&engine.inner.lock().unwrap().db).db()
}

#[tauri::command]
pub fn inbox_action(
    window: WebviewWindow,
    app: AppHandle,
    engine: State<'_, Engine>,
    action: String,
    id: Option<i64>,
) -> Result<Value, String> {
    if window.label() != "main" {
        return Err("请在主窗口操作消息".into());
    }
    let (result, alerts) = {
        let inner = engine.inner.lock().unwrap();
        apply_action(&inner.db, &action, id)?
    };
    if action == "quiet"
        || ((action == "read" || action == "delete") && (id.is_none() || alerts["unread"] == 0))
    {
        let _ = app.emit_to("pet", "notice", json!({"text": "", "level": "info"}));
    }
    let name = app.state::<crate::settings::Preferences>().current_name();
    let _ = app.emit_to("pet", "pet-alerts", &alerts);
    let _ = app.emit_to("main", "pet-alerts", &alerts);
    if let Some(tray) = app.tray_by_id("tray") {
        let _ = tray.set_tooltip(Some(tray_tooltip(name, &alerts)));
    }
    let _ = app.emit_to("main", "inbox-changed", ());
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn conflicts_are_stable_and_current_updates_silent() {
        let a = json!({"name":"A","status":"conflict"});
        let b = json!({"name":"B","status":"conflict"});
        let check = |items: Value| issue("skills", &Ok(json!({"skills":items}))).unwrap().text;
        assert_eq!(check(json!([a, b])), check(json!([b, a])));
        assert!(issue("updates", &Ok(json!({"outcome":"current"}))).is_none());
    }

    #[test]
    fn tray_tooltip_prioritizes_waiting_then_unread() {
        assert_eq!(
            tray_tooltip("小忍者", &json!({"waiting": 2, "unread": 5})),
            "小忍者 · 2 项待授权"
        );
        assert_eq!(
            tray_tooltip("小跃", &json!({"waiting": 0, "unread": 3})),
            "小跃 · 3 条未读消息"
        );
        assert_eq!(
            tray_tooltip("未来猫", &json!({"waiting": 0, "unread": 0})),
            "未来猫 · Engineer CLI"
        );
    }
}

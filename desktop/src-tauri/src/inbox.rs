use super::automation::{store::DbResult, Engine};
use rusqlite::Connection;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, State};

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

pub(crate) fn snapshot(db: &Connection) -> rusqlite::Result<Value> {
    let quiet = db.query_row("SELECT quiet FROM config WHERE id=1", [], |r| {
        r.get::<_, bool>(0)
    })?;
    let mut stmt =
        db.prepare("SELECT id,run,at,title,body,read FROM messages ORDER BY id DESC LIMIT 50")?;
    let messages=stmt.query_map([],|r|Ok(json!({
        "id":r.get::<_,i64>(0)?, "run":r.get::<_,i64>(1)?, "at":r.get::<_,i64>(2)?*1000,
        "title":r.get::<_,String>(3)?, "text":r.get::<_,String>(4)?, "read":r.get::<_,bool>(5)?
    })))?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(json!({"quiet":quiet,"messages":messages}))
}

#[tauri::command]
pub fn inbox_state(engine: State<'_, Engine>) -> Result<Value, String> {
    snapshot(&engine.inner.lock().unwrap().db).db()
}

#[tauri::command]
pub fn inbox_action(
    app: AppHandle,
    engine: State<'_, Engine>,
    action: String,
) -> Result<Value, String> {
    let result = {
        let inner = engine.inner.lock().unwrap();
        match action.as_str() {
            "quiet" => inner
                .db
                .execute("UPDATE config SET quiet=NOT quiet WHERE id=1", []),
            "read" => inner.db.execute("UPDATE messages SET read=1", []),
            _ => return Err("未知消息操作".into()),
        }
        .db()?;
        snapshot(&inner.db).db()?
    };
    let _ = app.emit_to("pet", "notice", "");
    let _ = app.emit_to("inbox", "inbox-changed", ());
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
}

use crate::automation::Engine;
use rusqlite::{params, Connection};
use serde_json::{json, Value};
use tauri::{State, WebviewWindow};

pub(crate) fn init(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch(
        "
      CREATE TABLE IF NOT EXISTS chats(
        id INTEGER PRIMARY KEY AUTOINCREMENT, agent TEXT NOT NULL, session TEXT NOT NULL,
        title TEXT NOT NULL, updated INTEGER NOT NULL, pinned INTEGER NOT NULL DEFAULT 0,
        persona TEXT NOT NULL DEFAULT 'general', repo TEXT NOT NULL DEFAULT '');
      CREATE TABLE IF NOT EXISTS chat_turns(
        id INTEGER PRIMARY KEY AUTOINCREMENT, chat INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
        question TEXT NOT NULL, answer TEXT NOT NULL, tools TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS chat_recent ON chat_turns(chat,id DESC);",
    )?;
    let mut stmt = db.prepare("PRAGMA table_info(chats)")?;
    let cols: Vec<String> = stmt
        .query_map([], |r| r.get::<_, String>(1))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    if !cols.iter().any(|c| c == "pinned") {
        db.execute(
            "ALTER TABLE chats ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0",
            [],
        )?;
    }
    if !cols.iter().any(|c| c == "persona") {
        db.execute(
            "ALTER TABLE chats ADD COLUMN persona TEXT NOT NULL DEFAULT 'general'",
            [],
        )?;
    }
    if !cols.iter().any(|c| c == "repo") {
        db.execute(
            "ALTER TABLE chats ADD COLUMN repo TEXT NOT NULL DEFAULT ''",
            [],
        )?;
    }
    Ok(())
}

pub(super) fn session(db: &Connection, id: i64, agent: &str) -> Result<String, String> {
    db.query_row(
        "SELECT session FROM chats WHERE id=? AND agent=?",
        params![id, agent],
        |r| r.get(0),
    )
    .map_err(|_| "找不到原会话，请检查客户端或新建对话".into())
}

pub(super) fn append(
    db: &mut Connection,
    id: Option<i64>,
    agent: &str,
    sid: &str,
    persona: &str,
    repo: &str,
    question: &str,
    answer: &str,
    tools: &[String],
) -> rusqlite::Result<i64> {
    let tx = db.transaction()?;
    let chat = if let Some(id) = id {
        if tx.execute(
            "UPDATE chats SET updated=unixepoch() WHERE id=? AND agent=? AND session=?",
            params![id, agent, sid],
        )? != 1
        {
            return Err(rusqlite::Error::QueryReturnedNoRows);
        }
        id
    } else {
        let title: String = question
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .chars()
            .take(32)
            .collect();
        tx.execute(
            "INSERT INTO chats(agent,session,title,updated,persona,repo) VALUES(?,?,?,unixepoch(),?,?)",
            params![agent, sid, title, persona, repo],
        )?;
        tx.last_insert_rowid()
    };
    tx.execute(
        "INSERT INTO chat_turns(chat,question,answer,tools) VALUES(?,?,?,?)",
        params![chat, question, answer, json!(tools).to_string()],
    )?;
    tx.commit()?;
    Ok(chat)
}

fn action(db: &Connection, op: &str, id: i64, title: &str, before: i64) -> rusqlite::Result<Value> {
    match op {
        "list" => {
            let mut stmt = db.prepare(
                "SELECT id,title,agent,updated,pinned,persona,repo FROM chats ORDER BY pinned DESC,updated DESC,id DESC",
            )?;
            let list = stmt
                .query_map([], |r| {
                    Ok(json!({
                        "id":r.get::<_,i64>(0)?,
                        "title":r.get::<_,String>(1)?,
                        "agent":r.get::<_,String>(2)?,
                        "updated":r.get::<_,i64>(3)?,
                        "pinned":r.get::<_,bool>(4)?,
                        "persona":r.get::<_,String>(5)?,
                        "repo":r.get::<_,String>(6)?
                    }))
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            Ok(json!(list))
        }
        "read" => {
            let mut stmt=db.prepare("SELECT id,question,answer,tools FROM chat_turns WHERE chat=?1 AND (?2=0 OR id<?2) ORDER BY id DESC LIMIT 20")?;
            let mut rows=stmt.query_map([id,before],|r|Ok(json!({"id":r.get::<_,i64>(0)?,"question":r.get::<_,String>(1)?,"answer":r.get::<_,String>(2)?,"tools":serde_json::from_str::<Vec<String>>(&r.get::<_,String>(3)?).unwrap_or_default()})))?.collect::<rusqlite::Result<Vec<_>>>()?;
            rows.reverse();
            Ok(json!(rows))
        }
        "pin" => {
            db.execute(
                "UPDATE chats SET pinned=CASE WHEN pinned=0 THEN 1 ELSE 0 END WHERE id=?",
                [id],
            )?;
            Ok(Value::Null)
        }
        "rename" if !title.is_empty() && title.chars().count() <= 60 => {
            db.execute("UPDATE chats SET title=? WHERE id=?", params![title, id])?;
            Ok(Value::Null)
        }
        "delete" => {
            db.execute("DELETE FROM chats WHERE id=?", [id])?;
            Ok(Value::Null)
        }
        "clear" if id == 0 => {
            db.execute("DELETE FROM chats", [])?;
            Ok(Value::Null)
        }
        _ => Err(rusqlite::Error::InvalidQuery),
    }
}

#[tauri::command]
pub fn chat_history(
    window: WebviewWindow,
    engine: State<'_, Engine>,
    op: String,
    id: i64,
    title: String,
    before: i64,
) -> Result<Value, String> {
    super::check(&window)?;
    action(
        &engine.inner.lock().unwrap().db,
        &op,
        id,
        title.trim(),
        before,
    )
    .map_err(|_| "无法操作本地聊天记录".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn history_is_local_paginated_and_scoped() {
        let mut db = Connection::open_in_memory().unwrap();
        db.pragma_update(None, "foreign_keys", true).unwrap();
        init(&db).unwrap();
        let id = append(
            &mut db,
            None,
            "A",
            "private-id",
            "code-reviewer",
            "D:\\repo",
            "hello",
            "hi",
            &["tool".into()],
        )
        .unwrap();
        for _ in 0..20 {
            append(
                &mut db,
                Some(id),
                "A",
                "private-id",
                "code-reviewer",
                "D:\\repo",
                "q",
                "a",
                &[],
            )
            .unwrap();
        }
        let other = append(
            &mut db,
            None,
            "B",
            "sid",
            "general",
            "",
            "other",
            "answer",
            &[],
        )
        .unwrap();
        init(&db).unwrap();
        assert!(session(&db, id, "B").is_err());
        assert!(append(
            &mut db,
            Some(id),
            "A",
            "wrong",
            "code-reviewer",
            "",
            "q",
            "a",
            &[]
        )
        .is_err());
        let run = |op, id, title, before| action(&db, op, id, title, before).unwrap();
        let page = run("read", id, "", 0);
        assert_eq!(page.as_array().unwrap().len(), 20);
        assert_eq!(
            run("read", id, "", page[0]["id"].as_i64().unwrap())[0]["tools"][0],
            "tool"
        );
        run("rename", id, "改名", 0);
        let list = run("list", 0, "", 0).to_string();
        assert!(list.contains("改名") && !list.contains("private-id"));
        run("pin", id, "", 0);
        let pinned_list = run("list", 0, "", 0);
        assert_eq!(pinned_list[0]["id"], id);
        assert_eq!(pinned_list[0]["pinned"], true);
        run("pin", id, "", 0);
        assert_eq!(
            run("list", 0, "", 0)
                .as_array()
                .unwrap()
                .iter()
                .find(|item| item["id"] == id)
                .unwrap()["pinned"],
            false
        );
        run("delete", id, "", 0);
        assert_eq!(run("read", id, "", 0), json!([]));
        assert_eq!(run("read", other, "", 0)[0]["question"], "other");
        run("clear", 0, "", 0);
        assert_eq!(run("list", 0, "", 0), json!([]));
        assert_eq!(run("read", other, "", 0), json!([]));
    }

    #[test]
    fn migrates_legacy_chats_table_without_pinned_column() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE chats(id INTEGER PRIMARY KEY AUTOINCREMENT, agent TEXT NOT NULL, session TEXT NOT NULL, title TEXT NOT NULL, updated INTEGER NOT NULL);
             INSERT INTO chats(agent,session,title,updated) VALUES('TRAE CLI','s1','旧对话',100);",
        )
        .unwrap();
        init(&db).unwrap();
        let list = action(&db, "list", 0, "", 0).unwrap();
        assert_eq!(list[0]["title"], "旧对话");
        assert_eq!(list[0]["pinned"], false);
        assert_eq!(list[0]["persona"], "general");
        assert_eq!(list[0]["repo"], "");
        action(&db, "pin", 1, "", 0).unwrap();
        assert_eq!(action(&db, "list", 0, "", 0).unwrap()[0]["pinned"], true);
    }
}

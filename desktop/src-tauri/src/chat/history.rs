use crate::automation::Engine;
use rusqlite::{params, Connection};
use serde_json::{json, Value};
use tauri::{State, WebviewWindow};

pub(crate) fn init(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch("
      CREATE TABLE IF NOT EXISTS chats(
        id INTEGER PRIMARY KEY AUTOINCREMENT, agent TEXT NOT NULL, session TEXT NOT NULL,
        title TEXT NOT NULL, updated INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS chat_turns(
        id INTEGER PRIMARY KEY AUTOINCREMENT, chat INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
        question TEXT NOT NULL, answer TEXT NOT NULL, tools TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS chat_recent ON chat_turns(chat,id DESC);")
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
            "INSERT INTO chats(agent,session,title,updated) VALUES(?,?,?,unixepoch())",
            params![agent, sid, title],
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
                "SELECT id,title,agent,updated FROM chats ORDER BY updated DESC,id DESC",
            )?;
            let list=stmt.query_map([],|r|Ok(json!({"id":r.get::<_,i64>(0)?,"title":r.get::<_,String>(1)?,"agent":r.get::<_,String>(2)?,"updated":r.get::<_,i64>(3)?})))?.collect::<rusqlite::Result<Vec<_>>>()?;
            Ok(json!(list))
        }
        "read" => {
            let mut stmt=db.prepare("SELECT id,question,answer,tools FROM chat_turns WHERE chat=?1 AND (?2=0 OR id<?2) ORDER BY id DESC LIMIT 20")?;
            let mut rows=stmt.query_map([id,before],|r|Ok(json!({"id":r.get::<_,i64>(0)?,"question":r.get::<_,String>(1)?,"answer":r.get::<_,String>(2)?,"tools":serde_json::from_str::<Vec<String>>(&r.get::<_,String>(3)?).unwrap_or_default()})))?.collect::<rusqlite::Result<Vec<_>>>()?;
            rows.reverse();
            Ok(json!(rows))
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
            "hello",
            "hi",
            &["tool".into()],
        )
        .unwrap();
        for _ in 0..20 {
            append(&mut db, Some(id), "A", "private-id", "q", "a", &[]).unwrap();
        }
        let other = append(&mut db, None, "B", "sid", "other", "answer", &[]).unwrap();
        init(&db).unwrap();
        assert!(session(&db, id, "B").is_err());
        assert!(append(&mut db, Some(id), "A", "wrong", "q", "a", &[]).is_err());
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
        run("delete", id, "", 0);
        assert_eq!(run("read", id, "", 0), json!([]));
        assert_eq!(run("read", other, "", 0)[0]["question"], "other");
        run("clear", 0, "", 0);
        assert_eq!(run("list", 0, "", 0), json!([]));
        assert_eq!(run("read", other, "", 0), json!([]));
    }
}

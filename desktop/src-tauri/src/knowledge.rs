use crate::automation::Engine;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{State, WebviewWindow};

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct KnowledgeDoc {
    pub id: String,
    pub title: String,
    pub category: String,
    pub content: String,
    pub updated: i64,
}

pub(crate) fn init(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS knowledge_docs(
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            category TEXT NOT NULL DEFAULT '规范',
            content TEXT NOT NULL,
            updated INTEGER NOT NULL
        );",
    )
}

fn from_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<KnowledgeDoc> {
    Ok(KnowledgeDoc {
        id: r.get(0)?,
        title: r.get(1)?,
        category: r.get(2)?,
        content: r.get(3)?,
        updated: r.get(4)?,
    })
}

pub(crate) fn list(db: &Connection) -> rusqlite::Result<Vec<KnowledgeDoc>> {
    let mut stmt = db.prepare(
        "SELECT id,title,category,content,updated FROM knowledge_docs ORDER BY updated DESC, id DESC",
    )?;
    let rows = stmt.query_map([], from_row)?;
    rows.collect()
}

pub(crate) fn get_many(db: &Connection, ids: &[String]) -> Vec<KnowledgeDoc> {
    ids.iter()
        .filter_map(|id| {
            db.query_row(
                "SELECT id,title,category,content,updated FROM knowledge_docs WHERE id=?",
                [id],
                from_row,
            )
            .optional()
            .ok()
            .flatten()
        })
        .collect()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SaveDocInput {
    id: Option<String>,
    title: String,
    category: Option<String>,
    content: String,
}

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn save(db: &Connection, input: Value) -> Result<KnowledgeDoc, String> {
    let data: SaveDocInput = serde_json::from_value(input).map_err(|_| "知识文档格式无效")?;
    let title = data.title.trim();
    if title.is_empty() || title.chars().count() > 80 {
        return Err("文档标题需要 1 到 80 个字符".into());
    }
    let category = data
        .category
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("规范");
    if category.chars().count() > 20 {
        return Err("分类最多 20 个字符".into());
    }
    let content = data.content.trim();
    if content.is_empty() || content.chars().count() > 20000 {
        return Err("文档内容需要 1 到 20000 个字符".into());
    }
    let now = chrono::Local::now().timestamp();
    let id = match data.id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(existing) => {
            if !valid_id(existing) {
                return Err("无效的文档编号".into());
            }
            let n = db
                .execute(
                    "UPDATE knowledge_docs SET title=?,category=?,content=?,updated=? WHERE id=?",
                    params![title, category, content, now, existing],
                )
                .map_err(|_| "保存文档失败")?;
            if n == 0 {
                return Err("找不到要更新的知识文档".into());
            }
            existing.to_owned()
        }
        None => {
            let new_id = format!("doc-{}", chrono::Local::now().timestamp_millis());
            db.execute(
                "INSERT INTO knowledge_docs(id,title,category,content,updated) VALUES(?,?,?,?,?)",
                params![new_id, title, category, content, now],
            )
            .map_err(|_| "创建文档失败")?;
            new_id
        }
    };
    db.query_row(
        "SELECT id,title,category,content,updated FROM knowledge_docs WHERE id=?",
        [&id],
        from_row,
    )
    .map_err(|_| "读取文档失败".into())
}

fn delete(db: &Connection, id: &str) -> Result<(), String> {
    if !valid_id(id) {
        return Err("无效的文档编号".into());
    }
    db.execute("DELETE FROM knowledge_docs WHERE id=?", [id])
        .map_err(|_| "删除文档失败")?;
    Ok(())
}

#[tauri::command]
pub fn knowledge_action(
    window: WebviewWindow,
    engine: State<'_, Engine>,
    action: String,
    input: Option<Value>,
) -> Result<Value, String> {
    if window.label() != "main" {
        return Err("请在主窗口操作知识库".into());
    }
    let inner = engine.inner.lock().unwrap();
    let db = &inner.db;
    let payload = input.unwrap_or_default();
    match action.as_str() {
        "list" => Ok(json!(list(db).map_err(|_| "读取知识库失败")?)),
        "save" => Ok(json!(save(db, payload)?)),
        "delete" => {
            delete(db, payload["id"].as_str().unwrap_or(""))?;
            Ok(json!(list(db).map_err(|_| "读取知识库失败")?))
        }
        _ => Err("不支持的知识库操作".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crud_knowledge_docs() {
        let db = Connection::open_in_memory().unwrap();
        init(&db).unwrap();
        assert!(list(&db).unwrap().is_empty());

        let created = save(
            &db,
            json!({
                "title": "代码评审清单",
                "category": "规范",
                "content": "1. 检查错误处理\n2. 检查并发安全"
            }),
        )
        .unwrap();
        assert_eq!(created.title, "代码评审清单");
        assert_eq!(list(&db).unwrap().len(), 1);

        let updated = save(
            &db,
            json!({
                "id": created.id,
                "title": "后端代码评审清单",
                "category": "规范",
                "content": "更新后的内容"
            }),
        )
        .unwrap();
        assert_eq!(updated.title, "后端代码评审清单");

        let found = get_many(&db, &[updated.id.clone()]);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].content, "更新后的内容");

        delete(&db, &updated.id).unwrap();
        assert!(list(&db).unwrap().is_empty());
    }
}

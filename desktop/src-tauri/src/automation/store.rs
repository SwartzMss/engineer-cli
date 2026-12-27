use super::schedule::Spec;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

pub(crate) trait DbResult<T> {
    fn db(self) -> Result<T, String>;
}
impl<T> DbResult<T> for rusqlite::Result<T> {
    fn db(self) -> Result<T, String> {
        self.map_err(|e| format!("自动化数据库错误：{e}"))
    }
}

pub(super) struct Job {
    pub id: i64,
    pub run: i64,
    pub spec: Spec,
}

pub(super) fn init(db: &mut Connection, legacy: &Value, now: i64) -> rusqlite::Result<()> {
    let tx = db.transaction()?;
    tx.execute_batch("
      PRAGMA secure_delete=ON;
      CREATE TABLE IF NOT EXISTS config(id INTEGER PRIMARY KEY,quiet INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS tasks(
        id INTEGER PRIMARY KEY AUTOINCREMENT, spec TEXT NOT NULL, builtin INTEGER NOT NULL DEFAULT 0,
        due INTEGER, last_key TEXT);
      CREATE TABLE IF NOT EXISTS runs(
        id INTEGER PRIMARY KEY AUTOINCREMENT, task INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        started INTEGER NOT NULL, finished INTEGER, status TEXT NOT NULL, result TEXT NOT NULL DEFAULT '', manual INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS recent ON runs(task,id DESC);
      CREATE UNIQUE INDEX IF NOT EXISTS one_running ON runs(task) WHERE finished IS NULL;
      CREATE TABLE IF NOT EXISTS messages(
        id INTEGER PRIMARY KEY AUTOINCREMENT,run INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
        at INTEGER NOT NULL,title TEXT NOT NULL,body TEXT NOT NULL,read INTEGER NOT NULL DEFAULT 0);
    ")?;
    if tx.execute(
        "INSERT OR IGNORE INTO config VALUES(1,?1)",
        [legacy["quiet"] == true],
    )? == 1
    {
        for topic in ["skills", "updates"] {
            let spec = Spec::builtin(topic);
            tx.execute(
                "INSERT INTO tasks(spec,builtin,due) VALUES(?,1,?)",
                params![
                    json!(spec).to_string(),
                    (legacy["enabled"] == true).then_some(now)
                ],
            )?;
        }
    }
    tx.execute("UPDATE runs SET finished=?,status='interrupted',result='助手退出，执行中断' WHERE finished IS NULL",[now])?;
    cleanup(&tx, now)?;
    tx.commit()
}

pub(super) fn cleanup(db: &Connection, now: i64) -> rusqlite::Result<()> {
    db.execute("DELETE FROM runs WHERE finished < ?", [now - 30 * 86400])?;
    Ok(())
}

pub(super) fn delete_run(db: &Connection, run_id: i64) -> Result<(), String> {
    let finished: Option<Option<i64>> = db
        .query_row("SELECT finished FROM runs WHERE id=?", [run_id], |r| {
            r.get(0)
        })
        .optional()
        .db()?;
    match finished {
        None => return Err("找不到该执行记录".into()),
        Some(None) => return Err("正在运行的记录不能删除，请先停止执行".into()),
        Some(Some(_)) => {}
    }
    db.execute(
        "DELETE FROM runs WHERE id=? AND finished IS NOT NULL",
        [run_id],
    )
    .db()?;
    Ok(())
}

pub(super) fn clear_history(db: &Connection, task_id: i64) -> Result<usize, String> {
    db.execute(
        "DELETE FROM runs WHERE task=? AND finished IS NOT NULL",
        [task_id],
    )
    .db()
}

pub(super) fn list(db: &Connection) -> rusqlite::Result<Vec<Value>> {
    let mut stmt=db.prepare("SELECT t.id,t.spec,t.builtin,t.due,r.id,r.started,r.status
        FROM tasks t LEFT JOIN runs r ON r.id=(SELECT id FROM runs WHERE task=t.id ORDER BY id DESC LIMIT 1)
        WHERE json_extract(t.spec,'$.schedule')!='once'
        ORDER BY t.builtin,t.id DESC")?;
    let rows=stmt.query_map([],|r|Ok(json!({
        "id":r.get::<_,i64>(0)?, "spec":serde_json::from_str::<Value>(&r.get::<_,String>(1)?).unwrap_or_default(),
        "builtin":r.get::<_,bool>(2)?, "due":r.get::<_,Option<i64>>(3)?,
        "run":r.get::<_,Option<i64>>(4)?, "started":r.get::<_,Option<i64>>(5)?, "status":r.get::<_,Option<String>>(6)?
    })))?;
    rows.collect()
}

pub(super) fn runs_feed(db: &Connection) -> rusqlite::Result<Vec<Value>> {
    let mut stmt = db.prepare(
        "SELECT r.id,r.task,r.started,r.finished,r.status,r.manual,substr(r.result,1,180),t.spec
         FROM runs r JOIN tasks t ON t.id=r.task
         ORDER BY (r.finished IS NULL) DESC, r.id DESC LIMIT 40",
    )?;
    let rows = stmt.query_map([], |r| {
        let spec = serde_json::from_str::<Value>(&r.get::<_, String>(7)?).unwrap_or_default();
        Ok(json!({
            "id": r.get::<_, i64>(0)?,
            "task": r.get::<_, i64>(1)?,
            "started": r.get::<_, i64>(2)?,
            "finished": r.get::<_, Option<i64>>(3)?,
            "status": r.get::<_, String>(4)?,
            "manual": r.get::<_, bool>(5)?,
            "summary": r.get::<_, String>(6)?,
            "name": spec["name"],
            "kind": spec["kind"],
            "schedule": spec["schedule"],
        }))
    })?;
    rows.collect()
}

pub(super) fn create_once(
    db: &Connection,
    name: &str,
    content: &str,
    now: i64,
) -> Result<i64, String> {
    let spec = Spec {
        name: name.trim().to_owned(),
        kind: "ai".into(),
        content: content.trim().to_owned(),
        persona: "general".into(),
        schedule: "once".into(),
        minutes: 15,
        time: "09:00".into(),
        weekday: 1,
        catch_up: true,
        notify: "always".into(),
    };
    spec.validate()?;
    db.execute(
        "INSERT INTO tasks(spec,due) VALUES(?,?)",
        params![json!(spec).to_string(), now],
    )
    .db()?;
    Ok(db.last_insert_rowid())
}

pub(super) fn history(db: &Connection, id: i64, before: i64) -> rusqlite::Result<Vec<Value>> {
    let mut stmt = db.prepare(
        "SELECT id,started,finished,status,manual,substr(result,1,100)
        FROM runs WHERE task=?1 AND (?2=0 OR id<?2) ORDER BY id DESC LIMIT 30",
    )?;
    let rows=stmt.query_map([id,before],|r|Ok(json!({
        "id":r.get::<_,i64>(0)?, "started":r.get::<_,i64>(1)?, "finished":r.get::<_,Option<i64>>(2)?,
        "status":r.get::<_,String>(3)?, "manual":r.get::<_,bool>(4)?, "summary":r.get::<_,String>(5)?
    })))?;
    rows.collect()
}

fn spec(raw: &str) -> Result<Spec, String> {
    let spec: Spec = serde_json::from_str(raw).map_err(|_| "无法读取任务配置")?;
    spec.validate()?;
    Ok(spec)
}

pub(super) fn modify(
    db: &Connection,
    action: &str,
    id: i64,
    input: Value,
    now: i64,
) -> Result<i64, String> {
    if id == 0 && action == "save" {
        let new = spec(&input.to_string())?;
        if new.kind == "cli" {
            return Err("只能新建提醒或 AI 任务".into());
        }
        db.execute(
            "INSERT INTO tasks(spec,due) VALUES(?,?)",
            params![json!(new).to_string(), new.next(now)],
        )
        .db()?;
        return Ok(db.last_insert_rowid());
    }
    let (raw, builtin, enabled, running) = db
        .query_row(
            "SELECT spec,builtin,due IS NOT NULL,
        EXISTS(SELECT 1 FROM runs WHERE task=?1 AND finished IS NULL) FROM tasks WHERE id=?1",
            [id],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, bool>(1)?,
                    r.get::<_, bool>(2)?,
                    r.get::<_, bool>(3)?,
                ))
            },
        )
        .optional()
        .db()?
        .ok_or("自动化不存在")?;
    if running && action != "pause" {
        return Err("请先停止当前执行".into());
    }
    match action {
        "delete" if !builtin => {
            db.execute("DELETE FROM tasks WHERE id=?", [id]).db()?;
        }
        "pause" => {
            db.execute("UPDATE tasks SET due=NULL WHERE id=?", [id])
                .db()?;
        }
        "enable" if !enabled => {
            let old = spec(&raw)?;
            let next = if builtin && old.schedule == "interval" {
                now
            } else {
                old.next(now)
            };
            db.execute("UPDATE tasks SET due=? WHERE id=?", [next, id])
                .db()?;
        }
        "save" => {
            let next = spec(&input.to_string())?;
            let old = spec(&raw)?;
            if (builtin || old.kind == "cli" || next.kind == "cli")
                && (next.kind != old.kind || next.content != old.content)
            {
                return Err("检查项不可替换".into());
            }
            db.execute(
                "UPDATE tasks SET spec=?,due=?,last_key=NULL WHERE id=?",
                params![json!(next).to_string(), enabled.then(|| next.next(now)), id],
            )
            .db()?;
        }
        _ => return Err("不支持的操作".into()),
    }
    Ok(id)
}

// Called under the database mutex. Reserve the run and advance its schedule atomically.
pub(super) fn claim(
    db: &mut Connection,
    manual: Option<i64>,
    now: i64,
) -> Result<Option<Job>, String> {
    let tx = db.transaction().db()?;
    let selected = tx
        .query_row(
            "SELECT id,spec,due FROM tasks t
        WHERE ((?1 IS NOT NULL AND id=?1) OR (?1 IS NULL AND due<=?2))
        AND NOT EXISTS (SELECT 1 FROM runs r JOIN tasks b ON b.id=r.task
          WHERE r.finished IS NULL AND json_extract(b.spec,'$.kind')=json_extract(t.spec,'$.kind'))
        ORDER BY due,id LIMIT 1",
            params![manual, now],
            |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, Option<i64>>(2)?,
                ))
            },
        )
        .optional()
        .db()?;
    let Some((id, raw, due)) = selected else {
        return Ok(None);
    };
    let spec = spec(&raw)?;
    if let Some(at) = due.filter(|at| *at <= now) {
        if spec.schedule == "once" {
            tx.execute("UPDATE tasks SET due=NULL WHERE id=?", [id])
                .db()?;
        } else {
            tx.execute("UPDATE tasks SET due=? WHERE id=?", [spec.next(now), id])
                .db()?;
            if manual.is_none() && now - at >= 60 && !spec.catch_up {
                tx.execute("INSERT INTO runs(task,started,finished,status,result,manual) VALUES(?1,?2,?2,'skipped','已跳过错过的计划',0)",[id,now]).db()?;
                tx.commit().db()?;
                return Ok(None);
            }
        }
    }
    tx.execute(
        "INSERT INTO runs(task,started,status,manual) VALUES(?,?,'running',?)",
        params![id, now, manual.is_some()],
    )
    .db()?;
    let run = tx.last_insert_rowid();
    tx.commit().db()?;
    Ok(Some(Job { id, run, spec }))
}

pub(super) fn finish(
    db: &mut Connection,
    job: &Job,
    status: &str,
    body: &str,
    key: Option<String>,
    now: i64,
) -> rusqlite::Result<bool> {
    let tx = db.transaction()?;
    let (prev, due, manual) = tx.query_row(
        "SELECT last_key,due,manual FROM tasks JOIN runs ON tasks.id=runs.task WHERE runs.id=?",
        [job.run],
        |r| {
            Ok((
                r.get::<_, Option<String>>(0)?,
                r.get::<_, Option<i64>>(1)?,
                r.get::<_, bool>(2)?,
            ))
        },
    )?;
    tx.execute(
        "UPDATE runs SET finished=?,status=?,result=? WHERE id=?",
        params![now, status, body, job.run],
    )?;
    if due.is_some_and(|at| at <= now) {
        tx.execute(
            "UPDATE tasks SET due=? WHERE id=?",
            [job.spec.next(now), job.id],
        )?;
    }
    // Keep a comparison token only, so purging history also removes the last output.
    let key = key.map(|value| {
        use std::hash::{DefaultHasher, Hash, Hasher};
        let mut hasher = DefaultHasher::new();
        value.hash(&mut hasher);
        hasher.finish().to_string()
    });
    let changed = prev != key;
    let send = status != "stopped"
        && match job.spec.notify.as_str() {
            "change" | "issues" => key.is_some() && changed,
            "failure" => status == "failed",
            _ => true,
        };
    if status != "stopped" {
        tx.execute(
            "UPDATE tasks SET last_key=? WHERE id=?",
            params![key, job.id],
        )?;
    }
    let deliver = send && (manual || due.is_some() || job.spec.schedule == "once");
    if deliver {
        let suffix = if status == "failed" {
            " · 执行失败"
        } else {
            ""
        };
        super::message(
            &tx,
            job.run,
            &format!("{}{suffix}", job.spec.name),
            body,
            now,
        )?;
    }
    tx.commit()?;
    Ok(deliver)
}

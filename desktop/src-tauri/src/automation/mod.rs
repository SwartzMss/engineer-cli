mod schedule;
pub(crate) mod store;
use crate::{chat, cli, inbox};
use chrono::Local;
use rusqlite::{params, Connection};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    path::PathBuf,
    sync::{Arc, Mutex, Once},
    time::Duration,
};
use store::{DbResult, Job};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tokio::{
    sync::oneshot,
    time::{sleep, timeout},
};

struct Active {
    stop: Option<oneshot::Sender<()>>,
    chat: Arc<chat::Chat>,
    approval: Option<Value>,
    tools: Vec<String>,
    partial: String,
}

fn live_summary(active: &Active) -> String {
    if let Some(line) = active
        .partial
        .lines()
        .rev()
        .map(str::trim)
        .find(|l| !l.is_empty())
    {
        return line.chars().take(120).collect();
    }
    if let Some(tool) = active.tools.last() {
        return format!("正在调用：{tool}");
    }
    String::new()
}
pub(crate) struct Inner {
    pub db: Connection,
    active: HashMap<i64, Active>,
}
pub struct Engine {
    pub(crate) inner: Mutex<Inner>,
    workspace: PathBuf,
    start: Once,
    _lock: fs::File,
}
fn now() -> i64 {
    Local::now().timestamp()
}

pub fn start(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let dir = app.path().app_local_data_dir()?;
    fs::create_dir_all(&dir)?;
    let lock = fs::File::options()
        .create(true)
        .truncate(false)
        .write(true)
        .open(dir.join("automation.lock"))?;
    lock.try_lock()
        .map_err(|_| "已有小跃实例正在使用自动化数据库")?;
    let mut db = Connection::open(dir.join("automation.sqlite3"))?;
    db.pragma_update(None, "foreign_keys", true)?;
    let legacy = fs::read(app.path().app_config_dir()?.join("monitor.json"))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default();
    store::init(&mut db, &legacy, now())?;
    chat::history::init(&db)?;
    crate::agents::init(&db)?;
    crate::knowledge::init(&db)?;
    app.manage(Engine {
        inner: Mutex::new(Inner {
            db,
            active: HashMap::new(),
        }),
        workspace: dir.join("automation-workspace"),
        start: Once::new(),
        _lock: lock,
    });
    Ok(())
}

fn message(db: &Connection, run: i64, title: &str, body: &str, at: i64) -> rusqlite::Result<()> {
    let text: String = body.chars().take(180).collect();
    db.execute(
        "INSERT INTO messages(run,at,title,body) VALUES(?,?,?,?)",
        params![run, at, title, text],
    )?;
    db.execute(
        "DELETE FROM messages WHERE id NOT IN (SELECT id FROM messages ORDER BY id DESC LIMIT 50)",
        [],
    )?;
    Ok(())
}

fn changed(app: &AppHandle, notice: Option<(&str, &str)>) {
    let _ = app.emit_to("main", "automation-changed", ());
    let _ = app.emit_to("main", "inbox-changed", ());
    let alerts = {
        let engine = app.state::<Engine>();
        let inner = engine.inner.lock().unwrap();
        inbox::alert_state(&inner.db).ok()
    };
    if let Some(alerts) = alerts {
        let name = app.state::<crate::settings::Preferences>().current_name();
        let _ = app.emit_to("pet", "pet-alerts", &alerts);
        let _ = app.emit_to("main", "pet-alerts", &alerts);
        if let Some(tray) = app.tray_by_id("tray") {
            let _ = tray.set_tooltip(Some(inbox::tray_tooltip(name, &alerts)));
        }
        if let Some((title, level)) = notice {
            let quiet = alerts["quiet"] == true;
            if !quiet && !title.is_empty() {
                let _ = app.emit_to(
                    "pet",
                    "notice",
                    json!({
                        "text": title.chars().take(24).collect::<String>(),
                        "level": level,
                    }),
                );
            }
        }
    }
}

#[tauri::command]
pub fn monitor_ready(app: AppHandle, engine: State<'_, Engine>) {
    {
        let inner = engine.inner.lock().unwrap();
        inbox::sync_pet(&app, &inner.db);
    }
    engine.start.call_once(|| {
        tauri::async_runtime::spawn(async move {
            let mut clean_at = now() + 3600;
            loop {
                if now() >= clean_at {
                    let engine = app.state::<Engine>();
                    if let Err(e) = store::cleanup(&engine.inner.lock().unwrap().db, now()) {
                        eprintln!("{e}");
                    }
                    clean_at = now() + 3600;
                }
                match launch(&app, None) {
                    Ok(true) => continue,
                    Err(e) => eprintln!("{e}"),
                    _ => {}
                }
                sleep(Duration::from_secs(2)).await;
            }
        });
    });
}

#[tauri::command]
pub fn automation_action(
    window: WebviewWindow,
    app: AppHandle,
    engine: State<'_, Engine>,
    action: String,
    id: i64,
    input: Option<Value>,
) -> Result<Value, String> {
    if window.label() != "main" {
        return Err("请在主窗口操作自动化".into());
    }
    let input = input.unwrap_or_default();
    if action == "run" {
        if !launch(&app, Some(id))? {
            return Err("同类任务正在执行，稍后再试".into());
        }
        return Ok(Value::Null);
    }
    if action == "dispatch" {
        let name = input["name"].as_str().unwrap_or("");
        let content = input["content"].as_str().unwrap_or("");
        let task_id = {
            let inner = engine.inner.lock().unwrap();
            store::create_once(&inner.db, name, content, now())?
        };
        let started = launch(&app, Some(task_id))?;
        let run_id = {
            let inner = engine.inner.lock().unwrap();
            inner
                .db
                .query_row(
                    "SELECT id FROM runs WHERE task=? ORDER BY id DESC LIMIT 1",
                    [task_id],
                    |r| r.get::<_, i64>(0),
                )
                .ok()
        };
        return Ok(json!({ "task": task_id, "run": run_id, "queued": !started }));
    }
    let mut inner = engine.inner.lock().unwrap();
    let db = &inner.db;
    match action.as_str() {
        "list" => return Ok(json!(store::list(db).db()?)),
        "runs" => {
            let mut items = store::runs_feed(db).db()?;
            for item in &mut items {
                if let Some(run_id) = item["id"].as_i64() {
                    if let Some(active) = inner.active.get(&run_id) {
                        item["hasApproval"] = json!(active.approval.is_some());
                        item["toolCount"] = json!(active.tools.len());
                        let summary = live_summary(active);
                        if !summary.is_empty() {
                            item["liveSummary"] = json!(summary);
                        }
                    } else {
                        item["hasApproval"] = json!(false);
                    }
                }
            }
            return Ok(json!(items));
        }
        "history" => {
            let mut items = store::history(db, id, input.as_i64().unwrap_or(0)).db()?;
            for item in &mut items {
                if let Some(run_id) = item["id"].as_i64() {
                    if let Some(active) = inner.active.get(&run_id) {
                        item["hasApproval"] = json!(active.approval.is_some());
                        item["toolCount"] = json!(active.tools.len());
                        let summary = live_summary(active);
                        if !summary.is_empty() {
                            item["liveSummary"] = json!(summary);
                        }
                    }
                }
            }
            return Ok(json!(items));
        }
        "detail" => {
            let mut data = db
                .query_row(
                    "SELECT r.task,r.started,r.finished,r.status,r.result,r.manual,t.spec
                     FROM runs r JOIN tasks t ON t.id=r.task WHERE r.id=?",
                    [id],
                    |r| {
                        let spec = serde_json::from_str::<Value>(&r.get::<_, String>(6)?)
                            .unwrap_or_default();
                        Ok(json!({
                            "id": id,
                            "task": r.get::<_, i64>(0)?,
                            "started": r.get::<_, i64>(1)?,
                            "finished": r.get::<_, Option<i64>>(2)?,
                            "status": r.get::<_, String>(3)?,
                            "result": r.get::<_, String>(4)?,
                            "manual": r.get::<_, bool>(5)?,
                            "name": spec["name"],
                            "kind": spec["kind"],
                            "content": spec["content"],
                            "schedule": spec["schedule"],
                        }))
                    },
                )
                .map_err(|_| "执行记录已删除或过期")?;
            if let Some(active) = inner.active.get(&id) {
                data["approval"] = json!(active.approval);
                data["tools"] = json!(active.tools);
                if data["result"].as_str().unwrap_or("").is_empty() && !active.partial.is_empty() {
                    data["result"] = json!(active.partial);
                }
            } else {
                data["approval"] = Value::Null;
                data["tools"] = json!([]);
            }
            return Ok(data);
        }
        "delete-run" => {
            store::delete_run(&inner.db, id)?;
            drop(inner);
            changed(&app, None);
            return Ok(Value::Null);
        }
        "clear-history" => {
            let removed = store::clear_history(&inner.db, id)?;
            drop(inner);
            changed(&app, None);
            return Ok(json!(removed));
        }
        "stop" => {
            let active = inner.active.get_mut(&id).ok_or("执行已结束")?;
            if let Some(tx) = active.stop.take() {
                let _ = tx.send(());
            }
        }
        "decide" => {
            let active = inner.active.get_mut(&id).ok_or("执行已结束")?;
            let approval = active.approval.as_ref().ok_or("授权已失效")?;
            if input["id"] != approval["id"] {
                return Err("授权已失效".into());
            }
            chat::answer(
                &active.chat,
                approval["id"].as_u64().ok_or("授权已失效")? as u32,
                input["allow"] == true,
            )?;
            active.approval = None;
            inner
                .db
                .execute("UPDATE runs SET status='running' WHERE id=?", [id])
                .db()?;
            inner
                .db
                .execute(
                    "UPDATE messages SET read=1 WHERE run=? AND title LIKE '% · 待授权'",
                    [id],
                )
                .db()?;
        }
        _ => {
            let result = store::modify(db, &action, id, input, now())?;
            drop(inner);
            changed(&app, (action == "delete").then_some(("", "info")));
            return Ok(json!(result));
        }
    }
    drop(inner);
    changed(&app, None);
    Ok(Value::Null)
}

fn launch(app: &AppHandle, manual: Option<i64>) -> Result<bool, String> {
    let engine = app.state::<Engine>();
    let mut inner = engine.inner.lock().unwrap();
    let Some(job) = store::claim(&mut inner.db, manual, now())? else {
        return Ok(false);
    };
    let (tx, rx) = oneshot::channel();
    let chat = Arc::new(chat::Chat::default());
    inner.active.insert(
        job.run,
        Active {
            stop: Some(tx),
            chat: chat.clone(),
            approval: None,
            tools: Vec::new(),
            partial: String::new(),
        },
    );
    drop(inner);
    changed(app, None);
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let (status, body, key) = tokio::select! {
            biased;
            _=rx=>("stopped","已停止".to_string(),None),
            result=execute(&app,&job,&chat)=>match result {
                Ok((body,key))=>("success",body,key),
                Err(e)=>("failed",e.clone(),Some(format!("error:{e}"))),
            }
        };
        let engine = app.state::<Engine>();
        let sent = {
            let mut inner = engine.inner.lock().unwrap();
            inner.active.remove(&job.run);
            store::finish(&mut inner.db, &job, status, &body, key, now())
        };
        match sent {
            Ok(notify) => {
                let title = if status == "failed" {
                    format!("{} · 执行失败", job.spec.name)
                } else {
                    job.spec.name.clone()
                };
                let level = if status == "failed" { "warn" } else { "info" };
                changed(&app, notify.then_some((title.as_str(), level)));
            }
            Err(e) => eprintln!("无法保存执行结果：{e}"),
        }
    });
    Ok(true)
}

fn approval(app: &AppHandle, job: &Job, request: Value) -> Result<(), String> {
    let title = format!("{} · 待授权", job.spec.name);
    {
        let engine = app.state::<Engine>();
        let mut inner = engine.inner.lock().unwrap();
        let tx = inner.db.transaction().db()?;
        tx.execute("UPDATE runs SET status='waiting' WHERE id=?", [job.run])
            .db()?;
        message(
            &tx,
            job.run,
            &title,
            "请在自动化中核对工具请求。未确认不会放行。",
            now(),
        )
        .db()?;
        tx.commit().db()?;
        inner.active.get_mut(&job.run).ok_or("执行已结束")?.approval = Some(request);
    }
    changed(app, Some((&title, "urgent")));
    Ok(())
}

fn cli_failure_reason(topic: &str, data: &Value) -> Option<String> {
    match topic {
        "updates" if data["outcome"] == "failed" => {
            Some("更新检查失败 · 上次自动检查未成功，请确认 npm 源和网络。".into())
        }
        "skills" => {
            let mut conflicts: Vec<&str> = data["skills"]
                .as_array()?
                .iter()
                .filter(|s| s["status"] == "conflict")
                .filter_map(|s| s["name"].as_str())
                .collect();
            conflicts.sort_unstable();
            (!conflicts.is_empty()).then(|| format!("技能目录冲突 · {}", conflicts.join("、")))
        }
        _ => None,
    }
}

fn append_automation_status_rule(prompt: String) -> String {
    format!(
        "{prompt}\n\n[自动化状态约定]\n请直接输出完整结果；仅当任务目标明确失败、命令报错无法恢复或核验未通过时，在回复的最后单独一行输出 [STATUS:FAILED]（正常完成无需输出任何状态标记）。"
    )
}

fn classify_ai_outcome(raw: &str) -> (bool, String) {
    let mut lines: Vec<&str> = raw.lines().collect();
    let mut failed = false;
    while let Some(last) = lines.last() {
        let trimmed = last.trim();
        if trimmed.is_empty() {
            lines.pop();
            continue;
        }
        let norm = trimmed
            .trim_matches(|c| matches!(c, '`' | '*' | '_' | ' '))
            .to_ascii_uppercase();
        if norm == "[STATUS:FAILED]" || norm == "STATUS:FAILED" {
            failed = true;
            lines.pop();
            break;
        }
        if matches!(
            norm.as_str(),
            "[STATUS:OK]" | "[STATUS:SUCCESS]" | "STATUS:OK" | "STATUS:SUCCESS"
        ) {
            lines.pop();
            break;
        }
        break;
    }
    let cleaned = lines.join("\n").trim().to_owned();
    (failed, cleaned)
}

async fn execute(
    app: &AppHandle,
    job: &Job,
    chat: &chat::Chat,
) -> Result<(String, Option<String>), String> {
    let spec = &job.spec;
    let body = match spec.kind.as_str() {
        "reminder" => spec.content.clone(),
        "cli" => {
            let first = cli::query(&spec.content).await;
            let result = if first.is_err() {
                sleep(Duration::from_secs(3)).await;
                cli::query(&spec.content).await
            } else {
                first
            };
            let data = result?;
            if let Some(reason) = cli_failure_reason(&spec.content, &data) {
                return Err(reason);
            }
            if spec.notify == "issues" {
                let issue = inbox::issue(&spec.content, &Ok(data.clone()));
                let text = issue.map(|n| format!("{} · {}", n.title, n.text));
                return Ok((
                    text.clone()
                        .unwrap_or_else(|| "未发现异常或可用更新".into()),
                    text,
                ));
            }
            format_query(&spec.content, &data)
        }
        "ai" => {
            let dir = app.state::<Engine>().workspace.clone();
            let (profile, docs) = {
                let engine = app.state::<Engine>();
                let inner = engine.inner.lock().unwrap();
                let prof = crate::agents::get(&inner.db, &spec.persona);
                let attached = crate::knowledge::get_many(&inner.db, &prof.docs);
                (prof, attached)
            };
            let global_perm = app
                .state::<crate::settings::Preferences>()
                .current_permission();
            let permission = crate::agents::resolve_permission(&profile, &global_perm).to_owned();
            let prompt = append_automation_status_rule(crate::agents::build_prompt(
                &profile,
                &docs,
                None,
                &spec.content,
            ));
            let emit = |event: Value| {
                if let Some(request) = event.get("approval") {
                    approval(app, job, request.clone())?;
                }
                if let Some(tool) = event.get("tool").and_then(Value::as_str) {
                    {
                        let engine = app.state::<Engine>();
                        let mut inner = engine.inner.lock().unwrap();
                        if let Some(active) = inner.active.get_mut(&job.run) {
                            if active.tools.len() < 100 {
                                active.tools.push(tool.to_owned());
                            }
                        }
                    }
                    let _ = app.emit_to(
                        "main",
                        "run-stream",
                        json!({ "run": job.run, "tool": tool }),
                    );
                }
                if let Some(chunk) = event.get("text").and_then(Value::as_str) {
                    {
                        let engine = app.state::<Engine>();
                        let mut inner = engine.inner.lock().unwrap();
                        if let Some(active) = inner.active.get_mut(&job.run) {
                            if active.partial.len() + chunk.len() <= 200_000 {
                                active.partial.push_str(chunk);
                            }
                        }
                    }
                    let _ = app.emit_to(
                        "main",
                        "run-stream",
                        json!({ "run": job.run, "text": chunk }),
                    );
                }
                Ok(())
            };
            let raw_output = timeout(
                Duration::from_secs(900),
                chat::scheduled(chat, &permission, &profile.model, &dir, &prompt, &emit),
            )
            .await
            .map_err(|_| "等待授权或执行超过 15 分钟")??;
            let (failed, cleaned) = classify_ai_outcome(&raw_output);
            if failed {
                return Err(if cleaned.is_empty() {
                    "智能体报告任务执行失败".into()
                } else {
                    cleaned
                });
            }
            cleaned
        }
        _ => return Err("不支持的任务类型".into()),
    };
    let key = (spec.notify == "change").then(|| body.clone());
    Ok((body, key))
}

fn format_query(topic: &str, data: &Value) -> String {
    let field = |k: &str| data[k].as_str().unwrap_or("—");
    match topic {
        "runtime" => format!(
            "engineer-cli  v{}\nNode.js  {}\n系统  {} · {}",
            field("version"),
            field("nodeVersion"),
            field("platform"),
            field("architecture")
        ),
        "skills" => {
            let mut rows = data["skills"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|s| {
                    let status = match s["status"].as_str() {
                        Some("installed") => "已安装",
                        Some("not-installed") => "未安装",
                        Some("conflict") => "目录冲突",
                        _ => "未知",
                    };
                    format!("{} · {status}", s["name"].as_str().unwrap_or("—"))
                })
                .collect::<Vec<_>>();
            rows.sort();
            if rows.is_empty() {
                "暂无技能".into()
            } else {
                rows.join("\n")
            }
        }
        _ => {
            let mode = match field("mode") {
                "off" => "关闭",
                "install" => "自动安装",
                "check" => "仅检查",
                s => s,
            };
            let outcome = match field("outcome") {
                "current" => "已是最新",
                "available" => "有新版本",
                "installed" => "已安装",
                "failed" => "检查失败",
                "checking" => "检查中",
                _ => "暂无记录",
            };
            format!(
                "更新策略 · {mode}\n上次检查 · {outcome}\n版本 · {}",
                field("latest")
            )
        }
    }
}

#[cfg(test)]
mod tests;

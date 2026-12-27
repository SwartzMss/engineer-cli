use super::*;
use schedule::Spec;
use store::{claim, finish, history, init, list, modify};

fn db() -> Connection {
    let mut db = Connection::open_in_memory().unwrap();
    db.pragma_update(None, "foreign_keys", true).unwrap();
    init(&mut db, &Value::Null, 0).unwrap();
    db
}

fn add(db: &Connection, kind: &str, catch_up: bool) -> i64 {
    let spec = Spec {
        kind: kind.into(),
        content: "提醒喝水".into(),
        name: "喝水".into(),
        minutes: 1,
        notify: "always".into(),
        catch_up,
        ..Spec::builtin("skills")
    };
    modify(db, "save", 0, json!(spec), 100).unwrap()
}

#[test]
fn legacy_migrates_once_and_interrupted_run_recovers() {
    let mut db = Connection::open_in_memory().unwrap();
    init(&mut db, &json!({"enabled":true,"quiet":true}), 100).unwrap();
    let job = claim(&mut db, None, 100).unwrap().unwrap();
    assert!(claim(&mut db, None, 100).unwrap().is_none());
    init(&mut db, &Value::Null, 110).unwrap();
    assert_eq!(list(&db).unwrap().len(), 2);
    assert_eq!(history(&db, job.id, 0).unwrap()[0]["status"], "interrupted");
    assert!(db
        .query_row("SELECT quiet FROM config", [], |r| r.get::<_, bool>(0))
        .unwrap());
    assert_ne!(claim(&mut db, None, 110).unwrap().unwrap().id, job.id);
}

#[test]
fn edit_pause_manual_resume_and_cascade() {
    let mut db = db();
    let id = add(&db, "reminder", false);
    assert_eq!(list(&db).unwrap()[0]["due"], 160);
    modify(&db, "pause", id, Value::Null, 110).unwrap();
    let mut updated = list(&db).unwrap()[0]["spec"].clone();
    updated["minutes"] = json!(10);
    modify(&db, "save", id, updated, 120).unwrap();
    assert!(claim(&mut db, None, 180).unwrap().is_none());
    let job = claim(&mut db, Some(id), 180).unwrap().unwrap();
    assert!(modify(&db, "delete", id, Value::Null, 181).is_err());
    assert!(finish(&mut db, &job, "success", "ok", None, 181).unwrap());
    assert_eq!(history(&db, id, 0).unwrap()[0]["manual"], true);
    assert!(list(&db).unwrap()[0]["due"].is_null());
    modify(&db, "enable", id, Value::Null, 210).unwrap();
    assert_eq!(list(&db).unwrap()[0]["due"], 810);
    modify(&db, "delete", id, Value::Null, 212).unwrap();
    assert!(history(&db, id, 0).unwrap().is_empty());
    assert_eq!(count(&db), 0);
    assert!(modify(&db, "delete", 1, Value::Null, 213).is_err());
}

#[test]
fn skip_or_coalesce_and_parallel_kinds() {
    let mut db = db();
    let remind = add(&db, "reminder", false);
    assert!(claim(&mut db, None, 400).unwrap().is_none());
    assert_eq!(history(&db, remind, 0).unwrap()[0]["status"], "skipped");
    let ai = add(&db, "ai", true);
    let first = claim(&mut db, None, 450).unwrap().unwrap();
    assert_eq!(first.id, ai);
    assert!(claim(&mut db, Some(ai), 451).unwrap().is_none());
    assert_eq!(claim(&mut db, None, 460).unwrap().unwrap().id, remind);
    assert!(!finish(&mut db, &first, "stopped", "", None, 520).unwrap());
    assert_eq!(list(&db).unwrap()[0]["due"], 580);
    assert!(claim(&mut db, None, 520).unwrap().is_none());
}

fn count(db: &Connection) -> i64 {
    db.query_row("SELECT COUNT(*) FROM messages", [], |r| r.get(0))
        .unwrap()
}

#[test]
fn dedup_across_restarts_recovery_and_retention() {
    let mut db = db();
    for (i, (key, send)) in [
        (Some("A"), true),
        (Some("A"), false),
        (None, false),
        (Some("A"), true),
    ]
    .into_iter()
    .enumerate()
    {
        init(&mut db, &Value::Null, 100 + i as i64).unwrap();
        let job = claim(&mut db, Some(1), 110).unwrap().unwrap();
        assert_eq!(
            finish(&mut db, &job, "success", "内容", key.map(String::from), 120).unwrap(),
            send
        );
    }
    assert_eq!(count(&db), 2);
    for i in 0..55 {
        message(&db, 1, "标题", "内容", i).unwrap();
    }
    assert_eq!(count(&db), 50);
    store::cleanup(&db, 121 + 30 * 86400).unwrap();
    assert_eq!(count(&db), 0);
    assert!(history(&db, 1, 0).unwrap().is_empty());
}

#[test]
fn query_summary_ignores_check_time_and_list_order() {
    let a = json!({"name":"A","status":"conflict"});
    let b = json!({"name":"B","status":"installed"});
    assert_eq!(
        format_query("skills", &json!({"skills":[a,b]})),
        format_query("skills", &json!({"skills":[b,a]}))
    );
    assert_eq!(
        format_query("runtime", &json!({"checkedAt":"one"})),
        format_query("runtime", &json!({"checkedAt":"two"}))
    );
}

#[test]
fn due_reminder_reaches_quiet_inbox_with_history_link() {
    let mut db = db();
    db.execute("UPDATE config SET quiet=1", []).unwrap();
    let id = add(&db, "reminder", false);
    assert!(claim(&mut db, None, 159).unwrap().is_none());
    let job = claim(&mut db, None, 160).unwrap().unwrap();
    finish(&mut db, &job, "success", &job.spec.content, None, 161).unwrap();
    assert!(claim(&mut db, None, 162).unwrap().is_none());
    let state = inbox::snapshot(&db).unwrap();
    assert_eq!(state["quiet"], true);
    let msgs = state["messages"].as_array().unwrap();
    assert_eq!(msgs.len(), 1);
    assert_eq!(msgs[0]["read"], false);
    assert_eq!(msgs[0]["text"], "提醒喝水");
    assert_eq!(msgs[0]["run"], history(&db, id, 0).unwrap()[0]["id"]);
}

#[test]
fn only_reminders_and_ai_are_creatable_but_existing_checks_keep_their_schedule_controls() {
    let db = db();
    let check = json!(Spec::builtin("skills"));
    assert!(modify(&db, "save", 0, check.clone(), 100).is_err());
    let reminder = add(&db, "reminder", false);
    assert!(modify(&db, "save", reminder, check.clone(), 100).is_err());
    db.execute("INSERT INTO tasks(spec) VALUES(?)", [check.to_string()])
        .unwrap();
    let legacy = db.last_insert_rowid();
    for id in [1, legacy] {
        let mut edited = check.clone();
        edited["minutes"] = json!(30);
        modify(&db, "save", id, edited, 100).unwrap();
        assert!(modify(&db, "save", id, json!(Spec::builtin("updates")), 100).is_err());
        modify(&db, "enable", id, Value::Null, 100).unwrap();
        modify(&db, "pause", id, Value::Null, 110).unwrap();
    }
    modify(&db, "delete", legacy, Value::Null, 120).unwrap();
}

#[test]
fn alert_state_tracks_unread_failed_waiting_and_quiet() {
    let mut db = db();
    assert_eq!(
        inbox::alert_state(&db).unwrap(),
        json!({"quiet": false, "unread": 0, "waiting": 0, "failed": false})
    );
    let id = add(&db, "reminder", false);
    let ok_job = claim(&mut db, Some(id), 100).unwrap().unwrap();
    finish(&mut db, &ok_job, "success", "喝水", None, 101).unwrap();
    assert_eq!(
        inbox::alert_state(&db).unwrap(),
        json!({"quiet": false, "unread": 1, "waiting": 0, "failed": false})
    );
    let fail_job = claim(&mut db, Some(id), 102).unwrap().unwrap();
    finish(&mut db, &fail_job, "failed", "出错了", None, 103).unwrap();
    assert_eq!(
        inbox::alert_state(&db).unwrap(),
        json!({"quiet": false, "unread": 2, "waiting": 0, "failed": true})
    );
    let ai_id = add(&db, "ai", false);
    let wait_job = claim(&mut db, Some(ai_id), 104).unwrap().unwrap();
    db.execute(
        "UPDATE runs SET status='waiting' WHERE id=?",
        [wait_job.run],
    )
    .unwrap();
    assert_eq!(
        inbox::alert_state(&db).unwrap(),
        json!({"quiet": false, "unread": 2, "waiting": 1, "failed": true})
    );
    db.execute("UPDATE messages SET read=1", []).unwrap();
    db.execute("UPDATE config SET quiet=1 WHERE id=1", [])
        .unwrap();
    assert_eq!(
        inbox::alert_state(&db).unwrap(),
        json!({"quiet": true, "unread": 0, "waiting": 1, "failed": false})
    );
}

#[test]
fn inbox_single_read_unread_and_snapshot_status() {
    let mut db = db();
    let id = add(&db, "reminder", false);
    let first = claim(&mut db, Some(id), 100).unwrap().unwrap();
    finish(&mut db, &first, "success", "消息一", None, 101).unwrap();
    let second = claim(&mut db, Some(id), 102).unwrap().unwrap();
    finish(&mut db, &second, "failed", "消息二", None, 103).unwrap();

    let snap = inbox::snapshot(&db).unwrap();
    let msgs = snap["messages"].as_array().unwrap();
    assert_eq!(msgs.len(), 2);
    assert_eq!(msgs[0]["status"], "failed");
    assert_eq!(msgs[1]["status"], "success");

    let fail_id = msgs[0]["id"].as_i64().unwrap();
    let (_, alerts) = inbox::apply_action(&db, "read", Some(fail_id)).unwrap();
    assert_eq!(alerts["unread"], 1);
    assert_eq!(alerts["failed"], false);

    let (_, alerts) = inbox::apply_action(&db, "unread", Some(fail_id)).unwrap();
    assert_eq!(alerts["unread"], 2);
    assert_eq!(alerts["failed"], true);

    assert!(inbox::apply_action(&db, "unread", None).is_err());

    let (_, alerts) = inbox::apply_action(&db, "read", None).unwrap();
    assert_eq!(alerts["unread"], 0);
    assert_eq!(alerts["failed"], false);

    let (snap, _) = inbox::apply_action(&db, "delete", Some(fail_id)).unwrap();
    assert_eq!(snap["messages"].as_array().unwrap().len(), 1);

    let third = claim(&mut db, Some(id), 104).unwrap().unwrap();
    finish(&mut db, &third, "success", "消息三", None, 105).unwrap();
    let (snap, alerts) = inbox::apply_action(&db, "clear-read", None).unwrap();
    assert_eq!(snap["messages"].as_array().unwrap().len(), 1);
    assert_eq!(snap["messages"][0]["read"], false);
    assert_eq!(alerts["unread"], 1);
}

#[test]
fn once_background_run_executes_once_notifies_and_appears_in_runs_feed() {
    let mut db = db();
    let task_id = store::create_once(&db, "代码评审任务", "请评审当前改动", 200).unwrap();
    // One-shot tasks stay out of the recurring schedules list.
    assert!(list(&db).unwrap().iter().all(|t| t["id"] != task_id));
    let job = claim(&mut db, None, 200).unwrap().unwrap();
    assert_eq!(job.id, task_id);
    assert!(finish(
        &mut db,
        &job,
        "success",
        "评审完成：未发现阻塞问题",
        None,
        210
    )
    .unwrap());
    // Must not re-trigger after finishing.
    assert!(claim(&mut db, None, 500).unwrap().is_none());
    let feed = store::runs_feed(&db).unwrap();
    assert_eq!(feed.len(), 1);
    assert_eq!(feed[0]["name"], "代码评审任务");
    assert_eq!(feed[0]["schedule"], "once");
    assert_eq!(inbox::alert_state(&db).unwrap()["unread"], 1);
}

#[test]
fn live_summary_prefers_latest_output_line_then_latest_tool() {
    let mut active = super::Active {
        stop: None,
        chat: std::sync::Arc::new(crate::chat::Chat::default()),
        approval: None,
        tools: Vec::new(),
        partial: String::new(),
    };
    assert_eq!(super::live_summary(&active), "");
    active.tools.push("读取 git status".into());
    assert_eq!(super::live_summary(&active), "正在调用：读取 git status");
    active
        .partial
        .push_str("第一行\n\n正在检查 auth.rs 边界条件\n  ");
    assert_eq!(super::live_summary(&active), "正在检查 auth.rs 边界条件");
}

#[test]
fn distinguishes_cli_and_ai_automation_failures() {
    assert!(super::cli_failure_reason("updates", &json!({ "outcome": "failed" })).is_some());
    assert!(super::cli_failure_reason("updates", &json!({ "outcome": "current" })).is_none());
    assert!(super::cli_failure_reason("updates", &json!({ "outcome": "available" })).is_none());
    assert_eq!(
        super::cli_failure_reason(
            "skills",
            &json!({ "skills": [{ "name": "pptx", "status": "conflict" }, { "name": "code-review", "status": "installed" }] })
        )
        .as_deref(),
        Some("技能目录冲突 · pptx")
    );
    assert!(super::cli_failure_reason(
        "skills",
        &json!({ "skills": [{ "name": "pptx", "status": "installed" }] })
    )
    .is_none());

    let (failed1, body1) =
        super::classify_ai_outcome("构建失败：cargo test 报错\n\n`[STATUS:FAILED]`\n");
    assert!(failed1);
    assert_eq!(body1, "构建失败：cargo test 报错");

    let (failed2, body2) = super::classify_ai_outcome("巡检完成，一切正常。");
    assert!(!failed2);
    assert_eq!(body2, "巡检完成，一切正常。");

    let (failed3, body3) = super::classify_ai_outcome("日报已整理完成。\n[STATUS:OK]");
    assert!(!failed3);
    assert_eq!(body3, "日报已整理完成。");
}

#[test]
fn deletes_single_run_and_clears_finished_history() {
    let mut db = db();
    let id = add(&db, "reminder", false);

    // First finished run with inbox message
    let j1 = claim(&mut db, Some(id), 110).unwrap().unwrap();
    store::finish(&mut db, &j1, "success", "报告 1", None, 120).unwrap();
    // Second finished run
    let j2 = claim(&mut db, Some(id), 130).unwrap().unwrap();
    store::finish(&mut db, &j2, "failed", "报告 2", None, 140).unwrap();
    // Third active (running) run
    let j3 = claim(&mut db, Some(id), 150).unwrap().unwrap();

    assert!(store::delete_run(&db, j3.run).is_err());
    store::delete_run(&db, j1.run).unwrap();
    assert_eq!(store::history(&db, id, 0).unwrap().len(), 2);

    let cleared = store::clear_history(&db, id).unwrap();
    assert_eq!(cleared, 1);
    let remaining = store::history(&db, id, 0).unwrap();
    assert_eq!(remaining.len(), 1);
    assert_eq!(remaining[0]["id"], j3.run);
}

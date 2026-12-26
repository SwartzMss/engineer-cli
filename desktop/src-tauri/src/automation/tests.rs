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

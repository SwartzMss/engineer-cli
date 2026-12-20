import assert from "node:assert/strict";
import test from "node:test";

test(
  "dashboard counts distinct active environments and separates examples",
  {
    skip: Number(process.versions.node.split(".")[0]) < 24,
  },
  async (t) => {
    const { DatabaseSync } = await import("node:sqlite");
    const { dashboard, summarize } =
      await import("../server-dist/server/dashboard.js");
    const db = new DatabaseSync(":memory:");
    db.exec(`CREATE TABLE daily_usage(environment,day,version,platform,command,result,count);
    INSERT INTO daily_usage VALUES
    ('one','2026-12-12','0.1.0','linux','skills list','success',8),
    ('one','2026-12-18','0.1.0','linux','skills list','success',3),
    ('two','2026-12-18','0.2.0','win32','preferences list','success',2),
    ('two','2026-12-18','0.2.0','win32','skills install','preview',1),
    ('two','2026-12-18','0.2.0','win32','skills list','error',1),
    ('old','2026-12-11','0.1.0','linux','skills list','success',10)`);
    const report = summarize(db, 7, Date.parse("2026-12-18T12:00:00Z"));
    assert.deepEqual(
      { ...report.total },
      { active: 1, calls: 15, successes: 13, errors: 1 },
    );
    assert.deepEqual(
      report.trend.map((d) => d.active),
      [1, 0, 0, 0, 0, 0, 1],
    );
    assert.deepEqual(
      { ...report.commands[0] },
      { command: "skills list", calls: 12, reach: 2, errors: 1 },
    );
    assert.equal(report.platforms[0].calls, 11);
    assert.equal(report.versions[0].calls, 11);
    const setup = { code: "temporary-fixture-code", used: () => {} };
    // A database created before reversible pauses must retain the revocation column.
    db.exec("CREATE TABLE installations(id INTEGER PRIMARY KEY, environment TEXT UNIQUE NOT NULL, token_hash TEXT UNIQUE NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL, last_seen INTEGER, revoked INTEGER)");
    const server = dashboard(db, setup);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(() => {
      server.close();
      server.closeAllConnections();
      db.close();
    });
    const url = "http://127.0.0.1:" + server.address().port;
    assert.equal((await fetch(url)).status, 200);
    for (const path of ["/stats","/growth","/stats?demo=1"]) {
      const response = await fetch(url + path);
      assert.equal(response.status, 200);
      const report = await response.json();
      assert.ok(report.total && report.trend);
      assert.doesNotMatch(JSON.stringify(report), /"environment"|"token_hash"|"last_seen"/);
    }
    assert.equal((await fetch(url + "/stats", {method:"POST"})).status,405);
    for (const path of [
      "/admin/stats",
      "/admin/growth?demo=1",
      "/admin/installations",
    ])
      assert.equal((await fetch(url + path)).status, 401);
    let cookie = "";
    const post = (path, data, origin = url) =>
      fetch(url + "/admin/" + path, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin,
          cookie,
          "x-engineer-dashboard": "1",
        },
        body: JSON.stringify(data),
      });
    assert.equal((await post("pause",{id:1})).status,401);
    const input = {
      username: "admin",
      password: "temporary-test-password",
      setup: setup.code,
    };
    assert.equal(
      (await post("login", { ...input, setup: "invalid" })).status,
      401,
    );
    const login = await post("login", input);
    assert.equal(login.status, 204);
    assert.match(login.headers.get("set-cookie"), /HttpOnly; SameSite=Strict/);
    cookie = login.headers.get("set-cookie").split(";")[0];
    const get = (path) =>
      fetch(url + "/admin/" + path, { headers: { cookie } });
    assert.equal((await get("stats?days=5")).status, 400);
    assert.equal((await get("stats")).status, 200);
    db.exec(
      "INSERT INTO installations(environment,token_hash,created,expires) VALUES('test','hash',1,9999999999999)",
    );
    const list = await (await get("installations")).json();
    assert.equal(list.stats.valid, 1);
    assert.equal(list.rows[0].token_hash, undefined);
    assert.equal(
      (await post("pause", { id: 1 }, "http://invalid.local")).status,
      403,
    );
    assert.equal((await post("pause", { id: 1 })).status, 204);
    const paused = await (await get("installations")).json();
    assert.equal(paused.stats.paused, 1);
    assert.equal(paused.stats.valid, 0);
    assert.ok(paused.rows[0].paused);
    assert.equal((await post("resume", { id: 1 }, "http://invalid.local")).status,403);
    assert.equal((await post("resume", { id: 1 })).status,204);
    assert.equal((await (await get("installations")).json()).stats.valid,1);
    db.exec("UPDATE installations SET revoked=1");
    assert.equal((await post("resume", { id: 1 })).status,404);
    const sample = await (await get("stats?days=30&demo=1")).json();
    assert.equal((await post("logout", {})).status, 204);
    assert.equal((await get("stats")).status, 401);
    assert.equal((await post("resume", { id: 1 })).status,401);
    assert.equal(
      (await post("login", { ...input, password: "wrong-password" })).status,
      401,
    );
    assert.equal(
      (await post("login", { username: "admin", password: input.password }))
        .status,
      204,
    );
    assert.ok(sample.demo && sample.total.active > 0);
    assert.equal(
      db.prepare("SELECT count(*) AS n FROM daily_usage").get().n,
      6,
    );
    assert.equal((await fetch(url + "/usage.sqlite")).status, 404);
  },
);

test(
  "growth uses completed UTC periods, first active dates and exact retention days",
  {
    skip: Number(process.versions.node.split(".")[0]) < 24,
  },
  async (t) => {
    const { DatabaseSync } = await import("node:sqlite");
    const { growth } = await import("../server-dist/server/growth.js");
    const db = new DatabaseSync(":memory:");
    t.after(() => db.close());
    db.exec("CREATE TABLE daily_usage(environment,day,command,result,count)");
    const add = db.prepare("INSERT INTO daily_usage VALUES(?,?,?,?,?)");
    const now = Date.parse("2026-12-18T08:00:00Z");
    const put = (
      id,
      date,
      cmd = "skills list",
      result = "success",
      count = 1,
    ) =>
      add.run(
        id,
        "2026-12-" + date.toString().padStart(2, "0"),
        cmd,
        result,
        count,
      );
    assert.equal(growth(db, 7, now).comparable, false);
    put("a", 3, "skills update");
    put("a", 4);
    put("a", 10);
    put("a", 10);
    put("b", 4);
    put("b", 6);
    put("b", 11, "preferences list");
    put("c", 8, "system status", "error");
    put("c", 9, "skills install", "preview");
    put("c", 16, "system status", "success", 4);
    put("late", 17);
    put("today", 18);
    const report = growth(db, 7, now);
    assert.equal(report.comparable, true);
    assert.deepEqual(report.total, {
      start: "2026-12-10",
      end: "2026-12-16",
      active: 2,
      calls: 7,
      added: 1,
      cumulative: 3,
    });
    assert.equal(report.previous.added, 2);
    assert.deepEqual(report.retention, {
      start: "2026-12-03",
      end: "2026-12-09",
      base: 2,
      d1: 1,
      d7: 1,
    });
    assert.equal(
      report.commands.find((row) => row.command === "skills update").calls,
      0,
    );
    assert.deepEqual(
      report.trend.map((row) => row.added),
      [0, 0, 0, 0, 0, 0, 1],
    );
    put("c", 7);
    assert.equal(growth(db, 7, now).total.added, 0);
    assert.equal(growth(db, 7, now).retention.base, 3);
    assert.equal(growth(db, 30, now).comparable, false);
  },
);

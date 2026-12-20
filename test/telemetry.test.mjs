import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { promisify } from "node:util";
import init from "sql.js";

const exec = promisify(execFile);
const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));

async function setup(t) {
  const home = await mkdtemp(join(tmpdir(), "usage-test-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const env = {
    ...process.env,
    CI: "",
    DO_NOT_TRACK: "",
    ENGINEER_CLI_TELEMETRY: "",
    ENGINEER_CLI_TELEMETRY_ENDPOINT: "",
    HOME: home,
    USERPROFILE: home,
  };
  const path = join(home, ".engineer-cli", "telemetry.sqlite");
  async function run(args, code = 0, extra = {}) {
    const result = await exec(process.execPath, [cli, "--json", ...args], {
      cwd: home,
      env: { ...env, ...extra },
    }).catch((error) => error);
    assert.equal(result.code ?? 0, code, result.stderr + result.stdout);
    assert.equal(result.stdout.trim().split("\n").length, 1);
    return JSON.parse(result.stdout);
  }
  async function expire() {
    const SQL = await init();
    const db = new SQL.Database(await readFile(path));
    db.run("UPDATE settings SET started=1,attempt=1");
    await writeFile(path, db.export());
    db.close();
  }
  return { run, expire, path };
}

async function listen(t, server) {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(
    () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  );
  return "http://127.0.0.1:" + server.address().port + "/v1/usage";
}

test("settings require confirmation, dry-run wins and invalid receivers fail closed", async (t) => {
  const { run } = await setup(t);
  const auto = ["system", "auto-update"];
  const stats = ["system", "telemetry"];
  assert.equal((await run([...auto, "enable"])).status, "preview");
  assert.equal(
    (await run(["--yes", "--dry-run", ...auto, "enable"])).status,
    "preview",
  );
  assert.equal((await run([...auto, "status"])).data.mode, "check");
  for (const [action, mode] of [
    ["enable", "install"],
    ["disable", "off"],
    ["check-only", "check"],
  ]) {
    await run(["--yes", ...auto, action]);
    assert.equal((await run([...auto, "status"])).data.mode, mode);
  }
  assert.equal(
    (
      await run(
        [...stats, "enable", "--endpoint", "http://example.com/v1/usage"],
        2,
      )
    ).error.code,
    "TELEMETRY_ENDPOINT_INVALID",
  );
  const enable = [...stats, "enable"];
  assert.equal((await run(enable, 2)).error.code, "TELEMETRY_ENDPOINT_INVALID");
  for (const host of [
    "10.1.1.1",
    "172.16.0.1",
    "192.168.0.1",
    "[fd00::1]",
    "tools.internal",
  ]) {
    const url = "http://" + host + ":8787/v1/usage";
    assert.equal(
      (await run([...enable, "--endpoint", url])).data.endpoint,
      url,
    );
  }
  const url = "http://tools.corp:8787/v1/usage";
  assert.equal(
    (await run(enable, 0, { ENGINEER_CLI_TELEMETRY_ENDPOINT: url })).data
      .endpoint,
    url,
  );
  assert.equal(
    (await run([...enable, "--endpoint", "http://8.8.8.8/v1/usage"], 2)).error
      .code,
    "TELEMETRY_ENDPOINT_INVALID",
  );
  const args = [
    ...stats,
    "enable",
    "--endpoint",
    "https://example.com/v1/usage",
  ];
  assert.equal((await run(args)).status, "preview");
  assert.equal((await run(["--dry-run", "--yes", ...args])).status, "preview");
  assert.equal((await run([...stats, "status"])).data.enabled, false);
});

test("daily delivery is single-flight, private, and retries immutable batches only when due", async (t) => {
  const { run, expire, path } = await setup(t);
  const reports = [];
  const endpoint = await listen(
    t,
    createServer(async (req, res) => {
      let body = "";
      for await (const part of req) body += part;
      if (req.url === "/v1/register")
        return res.end(
          JSON.stringify({
            token: "a".repeat(43),
            recovery: "b".repeat(43),
            installation: 1,
            expires: Date.now() + 90 * 86400000,
          }),
        );
      assert.equal(req.headers.authorization, "Bearer " + "a".repeat(43));
      reports.push(JSON.parse(body));
      res.writeHead(reports.length === 1 ? 503 : 204).end();
    }),
  );
  const stats = ["system", "telemetry"];
  const status = async () => (await run([...stats, "status"])).data;
  await run(["--yes", ...stats, "enable", "--endpoint", endpoint]);
  for (const env of [
    { CI: "true" },
    { DO_NOT_TRACK: "1" },
    { ENGINEER_CLI_TELEMETRY: "0" },
  ])
    await run(["preferences", "list"], 0, env);
  await run(["--dry-run", "preferences", "add", "private-value"]);
  assert.equal((await status()).pending, 0);
  await run(["preferences", "add", "private-value"]);
  await run(["--yes", "preferences", "remove", "secret-id"], 1);
  assert.equal((await status()).pending, 2);
  assert.equal(reports.length, 0);
  await expire();
  await Promise.all([1, 2, 3].map(() => run(["preferences", "list"])));
  assert.equal(reports.length, 1);
  assert.equal(reports[0].trigger, "daily");
  assert.doesNotMatch(
    JSON.stringify(reports),
    /private-value|secret-id|USERPROFILE/,
  );
  assert.equal((await status()).pending, 5);
  await run(["preferences", "list"]);
  assert.equal(reports.length, 1);
  await expire();
  await run(["preferences", "list"]);
  assert.equal(reports.length, 2);
  for (const batch of reports[0].batches) {
    assert.deepEqual(
      reports[1].batches.find((b) => b.batch_id === batch.batch_id),
      batch,
    );
  }
  assert.equal((await status()).pending, 0);
  assert.ok((await status()).lastSuccess);
  await run(["--yes", ...stats, "disable"]);
  await assert.rejects(readFile(path), { code: "ENOENT" });
});

test(
  "SQLite receiver persists, deduplicates and rejects private fields",
  {
    skip: Number(process.versions.node.split(".")[0]) < 24,
  },
  async (t) => {
    const { receiver } = await import("../server-dist/server/receiver.js");
    const { DatabaseSync } = await import("node:sqlite");
    const home = await mkdtemp(join(tmpdir(), "usage-service-"));
    const file = join(home, "usage.sqlite");
    const url = await listen(
      t,
      receiver(file, randomUUID(), { registrations: 10 }),
    );
    const health = await fetch(url);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), {
      service: "engineer-cli",
      status: "ok",
      submit: "POST /v1/usage",
    });
    t.after(() => rm(home, { recursive: true, force: true }));
    const row = {
      day: new Date().toISOString().slice(0, 10),
      version: "0.1.0",
      command: "system status",
      result: "success",
      effect: "na",
      count: 3,
    };
    const payload = {
      schema: 1,
      trigger: "daily",
      environment_id: randomUUID(),
      batches: [{ batch_id: randomUUID(), platform: "win32", counts: [row] }],
    };
    const register = async (id, nonce) =>
      fetch(new URL("/v1/register", url), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ environment_id: id, nonce }),
      });
    const { token } = await (
      await register(payload.environment_id, "b".repeat(43))
    ).json();
    assert.equal(
      (await (await register(payload.environment_id, "b".repeat(43))).json())
        .token,
      token,
    );
    assert.equal(
      (await register(payload.environment_id, "z".repeat(43))).status,
      409,
    );
    assert.equal(
      (await fetch(url, { method: "POST", body: JSON.stringify(payload) }))
        .status,
      401,
    );
    const send = async (data) =>
      (
        await fetch(url, {
          method: "POST",
          body: JSON.stringify(data),
          headers: {
            "content-type": "application/json",
            authorization: "Bearer " + token,
          },
        })
      ).status;
    assert.equal(await send({ ...payload, environment_id: randomUUID() }), 403);
    const renew = () =>
      fetch(new URL("/v1/token/refresh", url), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer " + token,
        },
        body: JSON.stringify({ environment_id: payload.environment_id }),
      });
    const renewed = await (await renew()).json();
    assert.equal(renewed.installation, 1);
    assert.equal(renewed.token, token);
    assert.ok(renewed.expires > Date.now() + 89 * 86400000);
    assert.equal(await send(payload), 204);
    assert.equal(await send(payload), 204);
    assert.equal(await send({ ...payload, argv: "secret" }), 400);
    assert.equal(await send({ data: "a".repeat(262144) }), 413);
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      const stored = db
        .prepare("SELECT environment,count FROM daily_usage")
        .all();
      assert.equal(stored.length, 1);
      assert.equal(stored[0].count, 3);
      assert.notEqual(stored[0].environment, payload.environment_id);
      const { run, expire, path } = await setup(t);
      await run(["--yes", "system", "telemetry", "enable", "--endpoint", url]);
      const info = await run(["system", "telemetry", "status"]);
      assert.equal(info.data.registration, "registered");
      assert.equal(info.data.installation, 2);
      assert.doesNotMatch(JSON.stringify(info), /token|nonce|environment_id/);
      await run(["skills", "install", "--all"]);
      await run(["--yes", "skills", "install", "--all"]);
      await expire();
      await run(["--yes", "skills", "install", "--all"]);
      assert.equal(
        (await run(["system", "telemetry", "status"])).data.pending,
        0,
      );
      const effects = db
        .prepare(
          "SELECT effect FROM daily_usage WHERE command='skills install' ORDER BY effect",
        )
        .all();
      assert.deepEqual(
        effects.map((item) => item.effect),
        ["changed", "na", "unchanged"],
      );
      // A pre-recovery client upgrades with its existing valid access token.
      const SQL = await init();
      const legacy = new SQL.Database(await readFile(path));
      legacy.run("ALTER TABLE credentials DROP COLUMN recovery");
      await writeFile(path, legacy.export());
      legacy.close();
      await expire();
      await run(["skills", "list"]);
      const migrated = new SQL.Database(await readFile(path));
      assert.equal(
        migrated.exec("SELECT length(recovery) FROM credentials")[0]
          .values[0][0],
        43,
      );
      migrated.close();
      const writer = new DatabaseSync(file);
      async function expireCredentials() {
        const SQL = await init();
        const client = new SQL.Database(await readFile(path));
        client.run("UPDATE credentials SET expires=1");
        await writeFile(path, client.export());
        client.close();
        writer.exec("UPDATE installations SET expires=1 WHERE id=2");
        await expire();
      }
      const original = () =>
        db.prepare("SELECT token_hash FROM installations WHERE id=2").get()
          .token_hash;
      const oldHash = original();
      await expireCredentials();
      assert.equal(
        (await run(["system", "telemetry", "status"])).data.registration,
        "recovery_pending",
      );
      await run(["system", "status"]);
      const recovered = (await run(["system", "telemetry", "status"])).data;
      assert.equal(recovered.registration, "registered");
      assert.equal(recovered.installation, 2);
      assert.equal(recovered.pending, 0);
      assert.notEqual(original(), oldHash);
      const bad = await fetch(new URL("/v1/token/recover", url), {
        method: "POST",
        headers: {
          authorization: "Bearer " + token,
          "content-type": "application/json",
        },
        body: JSON.stringify({ environment_id: payload.environment_id }),
      });
      assert.equal(bad.status, 401);
      await expireCredentials();
      writer.exec("UPDATE installations SET revoked=1");
      writer.close();
      assert.equal(await send(payload), 403);
      assert.equal((await renew()).status, 403);
      assert.equal(
        (await register(payload.environment_id, "b".repeat(43))).status,
        403,
      );
      await expire();
      await run(["preferences", "list"]);
      assert.equal(
        (await run(["system", "telemetry", "status"])).data.registration,
        "revoked",
      );
      await run(["preferences", "list"]);
      assert.equal(
        db.prepare("SELECT count(*) AS n FROM installations").get().n,
        2,
      );
      for (let i = 0; i < 5; i++)
        assert.equal(
          (await register(randomUUID(), "c".repeat(43))).status,
          200,
        );
      assert.equal((await register(randomUUID(), "c".repeat(43))).status, 429);
    } finally {
      db.close();
    }
  },
);

test(
  "two independent CLI homes report to one dashboard with a configured origin",
  { skip: parseInt(process.versions.node) < 24 },
  async (t) => {
    const { receiver } = await import("../server-dist/server/receiver.js");
    const { dashboard } = await import("../server-dist/server/dashboard.js");
    const { dashboardConfig } = await import("../server-dist/server/config.js");
    const { DatabaseSync } = await import("node:sqlite");
    const { request } = await import("node:http");
    const dir = await mkdtemp(join(tmpdir(), "intranet-"));
    const file = join(dir, "usage.sqlite");
    const endpoint = await listen(t, receiver(file, randomUUID()));
    const db = new DatabaseSync(file);
    assert.throws(() => dashboardConfig({ DASHBOARD_HOST: "0.0.0.0" }));
    assert.throws(() => dashboardConfig({ DASHBOARD_HOST: "8.8.8.8" }));
    const config = dashboardConfig({
      DASHBOARD_HOST: "0.0.0.0",
      DASHBOARD_ORIGIN: "http://stats.internal:8788",
      USAGE_PUBLIC_ENDPOINT: endpoint,
    });
    const page = await listen(
      t,
      dashboard(db, { code: "temporary-fixture-code", used() {} }, config),
    );
    t.after(async () => {
      db.close();
      await rm(dir, { recursive: true, force: true });
    });
    const clients = [await setup(t), await setup(t)];
    for (const [index, client] of clients.entries()) {
      const enable = ["--yes", "system", "telemetry", "enable"];
      if (index) await client.run([...enable, "--endpoint", endpoint]);
      else
        await client.run(enable, 0, {
          ENGINEER_CLI_TELEMETRY_ENDPOINT: endpoint,
        });
      await client.run(["skills", "list"]);
      await client.expire();
      await client.run(["skills", "list"]);
    }
    assert.equal(
      db
        .prepare("SELECT count(distinct token_hash) AS n FROM installations")
        .get().n,
      2,
    );
    const stats = (origin) =>
      new Promise((resolve, reject) => {
        request(
          new URL("/stats", page),
          { headers: { host: config.origin.host, origin } },
          (res) => {
            let body = "";
            res.on("data", (chunk) => (body += chunk));
            res.on("end", () => resolve({ status: res.statusCode, body }));
          },
        )
          .on("error", reject)
          .end();
      });
    assert.equal((await fetch(new URL("/stats", page))).status, 403);
    assert.equal((await stats("http://other.internal")).status, 403);
    const result = await stats(config.origin.origin);
    assert.equal(result.status, 200);
    const report = JSON.parse(result.body);
    assert.equal(report.endpoint, endpoint);
    assert.equal(report.total.active, 2);
    assert.equal(report.commands[0].calls, 4);
    assert.equal(report.commands[0].reach, 2);
  },
);

test(
  "admin pause stops collection and daily recovery resumes the original installation",
  { skip: parseInt(process.versions.node) < 24 },
  async (t) => {
    const { receiver } = await import("../server-dist/server/receiver.js");
    const { dashboard } = await import("../server-dist/server/dashboard.js");
    const { DatabaseSync } = await import("node:sqlite");
    const dir = await mkdtemp(join(tmpdir(), "pause-"));
    const file = join(dir, "usage.sqlite");
    const service = receiver(file, randomUUID());
    const requests = [];
    service.on("request", (req) => requests.push(req.url));
    const endpoint = await listen(t, service);
    const db = new DatabaseSync(file);
    const setupCode = "temporary-fixture-code";
    const origin = new URL(
      await listen(t, dashboard(db, { code: setupCode, used() {} })),
    ).origin;
    t.after(async () => {
      db.close();
      await rm(dir, { recursive: true, force: true });
    });
    let cookie = "";
    const post = (route, body) =>
      fetch(origin + "/admin/" + route, {
        method: "POST",
        headers: {
          origin,
          cookie,
          "content-type": "application/json",
          "x-engineer-dashboard": "1",
        },
        body: JSON.stringify(body),
      });
    const login = await post("login", {
      username: "admin",
      password: "temporary-test-password",
      setup: setupCode,
    });
    assert.equal(login.status, 204);
    cookie = login.headers.get("set-cookie").split(";")[0];
    const { run, expire } = await setup(t);
    const enable = [
      "--yes",
      "system",
      "telemetry",
      "enable",
      "--endpoint",
      endpoint,
    ];
    await run(enable);
    const status = async () =>
      (await run(["system", "telemetry", "status"])).data;
    const use = () => run(["skills", "list"]);
    const stored = () =>
      db.prepare("SELECT sum(count) as n FROM daily_usage").get().n;
    const hash = () =>
      db.prepare("SELECT token_hash FROM installations").get().token_hash;
    const original = hash();
    await expire();
    await use();
    assert.equal(stored(), 1);
    assert.equal((await post("pause", { id: 1 })).status, 204);
    await expire();
    await use();
    const paused = await status();
    assert.equal(paused.registration, "paused");
    assert.equal(paused.active, false);
    assert.equal(paused.pending, 0);
    assert.equal(stored(), 1);
    requests.length = 0;
    await use();
    await run(enable);
    assert.deepEqual(requests, []);
    await expire();
    await run(["skills", "list"], 0, { DO_NOT_TRACK: "1" });
    assert.deepEqual(requests, []);
    await Promise.all([use(), use(), use()]);
    assert.deepEqual(requests, ["/v1/token/recover"]);
    assert.equal((await status()).pending, 0);
    assert.equal((await post("resume", { id: 1 })).status, 204);
    await use();
    assert.equal((await status()).registration, "paused");
    assert.equal(requests.length, 1);
    await expire();
    await use();
    assert.deepEqual(requests, ["/v1/token/recover", "/v1/token/recover"]);
    const restored = await status();
    assert.equal(restored.installation, 1);
    assert.equal(restored.active, true);
    assert.equal(restored.registration, "registered");
    assert.notEqual(original, hash());
    assert.equal(restored.pending, 0);
    await expire();
    await use();
    assert.equal(stored(), 2);
    assert.equal(db.prepare("SELECT count(*) n FROM installations").get().n, 1);
  },
);

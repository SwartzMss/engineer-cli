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
    const url = await listen(t, receiver(file, randomUUID()));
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
      const { run, expire } = await setup(t);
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
      const writer = new DatabaseSync(file);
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

import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { promisify } from "node:util";

const exec = promisify(execFile);
const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));

async function setup(t) {
  const home = await mkdtemp(join(tmpdir(), "engineer-cli-feedback-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const env = {
    ...process.env,
    CI: "",
    DO_NOT_TRACK: "",
    ENGINEER_CLI_TELEMETRY: "",
    ENGINEER_CLI_TELEMETRY_ENDPOINT: "",
    ENGINEER_CLI_FEEDBACK_ENDPOINT: "",
    HOME: home,
    USERPROFILE: home,
  };

  function runSync(args, { input, exitCode = 0, extraEnv = {} } = {}) {
    const result = spawnSync(process.execPath, [cli, "--json", ...args], {
      cwd: home,
      encoding: "utf8",
      input,
      env: { ...env, ...extraEnv },
    });
    assert.equal(result.status, exitCode, result.stderr || result.stdout);
    assert.equal(result.stdout.trim().split(/\r?\n/).length, 1);
    return JSON.parse(result.stdout);
  }

  async function runAsync(args, { exitCode = 0, extraEnv = {} } = {}) {
    const result = await exec(process.execPath, [cli, "--json", ...args], {
      cwd: home,
      env: { ...env, ...extraEnv },
    }).catch((error) => error);
    assert.equal(result.code ?? 0, exitCode, result.stderr + result.stdout);
    assert.equal(result.stdout.trim().split(/\r?\n/).length, 1);
    return JSON.parse(result.stdout);
  }

  const dir = join(home, ".engineer-cli");
  const file = join(dir, "feedback.json");

  // Rate limiting can create the shared directory even for read-only commands.
  async function assertNoFeedbackState() {
    await assert.rejects(stat(file), { code: "ENOENT" });
    await assert.rejects(stat(join(dir, "feedback-auth.json")), { code: "ENOENT" });
  }

  return {
    home,
    file,
    assertNoFeedbackState,
    runSync,
    runAsync,
  };
}

test("feedback supports preview, --dry-run, --stdin, local-only storage, filtering, and removal", async (t) => {
  const { assertNoFeedbackState, file, runSync } = await setup(t);

  const initial = runSync(["feedback", "list"]);
  assert.equal(initial.status, "success");
  assert.deepEqual(initial.data.items, []);
  assert.equal(initial.data.total, 0);

  const stdinPayload = JSON.stringify({
    targetType: "cli",
    target: "ppt build",
    category: "repeated_retries",
    severity: "high",
    summary: "标准版式互斥字段报错提示不够具体，导致连续重试。",
    suggestion: "在 PPT_SPEC_INVALID 中直接给出冲突字段路径和拆分示例。",
    commands: ["ppt build"],
    retries: 3,
    errorCodes: ["PPT_SPEC_INVALID"],
  });

  const preview = runSync(["feedback", "submit", "--stdin"], {
    input: stdinPayload,
  });
  assert.equal(preview.status, "preview");
  assert.equal(preview.data.mode, "local_only");
  assert.equal(preview.data.entry.severity, "high");
  assert.equal(preview.data.entry.retries, 3);
  assert.deepEqual(preview.data.privacy.warnings, []);
  await assertNoFeedbackState();

  const dryRun = runSync(["--yes", "--dry-run", "feedback", "submit", "--stdin"], {
    input: stdinPayload,
  });
  assert.equal(dryRun.status, "preview");
  await assertNoFeedbackState();

  const committed = runSync(["--yes", "feedback", "submit", "--stdin"], {
    input: stdinPayload,
  });
  assert.equal(committed.status, "success");
  assert.equal(committed.data.delivery, "local_only");
  assert.equal(committed.data.uploaded, false);
  const id = committed.data.entry.id;
  assert.ok(id);

  const stored = JSON.parse(await readFile(file, "utf8"));
  assert.equal(stored.length, 1);
  assert.equal(stored[0].id, id);

  const listed = runSync(["feedback", "list", "--status", "local", "--target-type", "cli"]);
  assert.equal(listed.data.total, 1);
  assert.equal(listed.data.localOnly, 1);
  assert.equal(listed.data.items.length, 1);

  const removePreview = runSync(["feedback", "remove", id]);
  assert.equal(removePreview.status, "preview");
  assert.equal(runSync(["feedback", "list"]).data.total, 1);

  const removed = runSync(["--yes", "feedback", "remove", id]);
  assert.equal(removed.status, "success");
  assert.equal(removed.data.removed, true);
  assert.equal(runSync(["feedback", "list"]).data.total, 0);
});

test("feedback blocks secret leaks, warns on local paths/emails, and validates endpoints", async (t) => {
  const { assertNoFeedbackState, runSync } = await setup(t);

  const blocked = runSync(
    [
      "--yes",
      "feedback",
      "submit",
      "--target-type",
      "skill",
      "--target",
      "code-review",
      "--category",
      "skill_ambiguity",
      "--summary",
      "Token ghp_1234567890abcdef1234567890 leaked in test.",
      "--suggestion",
      "Should never be accepted by CLI.",
    ],
    { exitCode: 2 },
  );
  assert.equal(blocked.error.code, "FEEDBACK_SENSITIVE_CONTENT");
  await assertNoFeedbackState();

  const warned = runSync([
    "feedback",
    "submit",
    "--target-type",
    "cli",
    "--target",
    "review prepare",
    "--category",
    "output_bloat",
    "--summary",
    "路径 /Users/alice/project 在输出中重复出现，联系 alice@example.com。",
    "--suggestion",
    "支持输出裁剪开关以减少上下文占用。",
  ]);
  assert.equal(warned.status, "preview");
  assert.ok(warned.data.privacy.warnings.includes("local user home path"));
  assert.ok(warned.data.privacy.warnings.includes("email address"));

  const badEndpoint = runSync(
    [
      "feedback",
      "submit",
      "--target-type",
      "cli",
      "--target",
      "ppt build",
      "--category",
      "other",
      "--summary",
      "Valid sanitized observation text.",
      "--suggestion",
      "Valid actionable suggestion text.",
      "--endpoint",
      "http://example.com/v1/feedback",
    ],
    { exitCode: 2 },
  );
  assert.equal(badEndpoint.error.code, "FEEDBACK_ENDPOINT_INVALID");
});

test("feedback queues offline submissions as pending_upload and syncs cleanly when receiver recovers", async (t) => {
  const { runAsync } = await setup(t);

  // Start a mock receiver that first rejects with 503, then accepts register + feedback.
  let failFeedback = true;
  const received = [];
  const token = "A".repeat(43);
  const recovery = "R".repeat(43);
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (req.url === "/v1/register") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          token,
          recovery,
          expires: Date.now() + 86_400_000 * 30,
          installation: 7,
        }),
      );
      return;
    }
    if (req.url === "/v1/feedback") {
      assert.equal(req.headers.authorization, "Bearer " + token);
      if (failFeedback) {
        res.writeHead(503).end();
        return;
      }
      received.push(body);
      res.writeHead(204).end();
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const endpoint =
    "http://127.0.0.1:" + server.address().port + "/v1/usage";

  const queued = await runAsync([
    "--yes",
    "feedback",
    "submit",
    "--target-type",
    "skill",
    "--target",
    "pptx",
    "--category",
    "too_many_roundtrips",
    "--summary",
    "生成并检查演示稿需要连续调用多个子命令。",
    "--suggestion",
    "提供一键 build+qa 组合参数减少往返。",
    "--endpoint",
    endpoint,
  ]);
  assert.equal(queued.status, "success");
  assert.equal(queued.data.delivery, "pending_upload");
  assert.equal(queued.data.uploaded, false);
  assert.match(queued.data.uploadError, /503/);

  const syncPreview = await runAsync(["feedback", "sync", "--endpoint", endpoint]);
  assert.equal(syncPreview.status, "preview");
  assert.equal(syncPreview.data.candidateCount, 1);

  failFeedback = false;
  const synced = await runAsync([
    "--yes",
    "feedback",
    "sync",
    "--endpoint",
    endpoint,
  ]);
  assert.equal(synced.status, "success");
  assert.equal(synced.data.synced, 1);
  assert.equal(synced.data.remaining, 0);
  assert.equal(received.length, 1);
  assert.equal(received[0].items[0].target, "pptx");
  assert.equal(received[0].items[0].category, "too_many_roundtrips");
});

test(
  "SQLite receiver and read-only dashboard persist, deduplicate, and aggregate feedback without leaking environment IDs",
  {
    skip: Number(process.versions.node.split(".")[0]) < 24,
  },
  async (t) => {
    const { DatabaseSync } = await import("node:sqlite");
    const { receiver } = await import("../server-dist/server/receiver.js");
    const { dashboard } = await import("../server-dist/server/dashboard.js");
    const dir = await mkdtemp(join(tmpdir(), "feedback-server-test-"));
    let readDb, dash;
    const dbFile = join(dir, "usage.sqlite");
    const recv = receiver(dbFile, "s".repeat(48));
    await new Promise((resolve) => recv.listen(0, "127.0.0.1", resolve));
    // Windows requires both SQLite handles to be closed before unlinking the file.
    t.after(async () => {
      for (const server of [dash, recv]) {
        if (!server) continue;
        await new Promise((resolve) => {
          server.close(resolve);
          server.closeAllConnections();
        });
      }
      readDb?.close();
      await rm(dir, { recursive: true, force: true });
    });
    const base = "http://127.0.0.1:" + recv.address().port;

    const { runAsync } = await setup(t);
    // Enable telemetry first and verify feedback reuses the same telemetry installation without duplicate registration.
    const enabled = await runAsync([
      "--yes",
      "system",
      "telemetry",
      "enable",
      "--endpoint",
      base + "/v1/usage",
    ]);
    assert.equal(enabled.status, "success");
    assert.equal(enabled.data.registration, "registered");

    const submitted = await runAsync([
      "--yes",
      "feedback",
      "submit",
      "--target-type",
      "cli",
      "--target",
      "ppt build",
      "--category",
      "repeated_retries",
      "--severity",
      "high",
      "--summary",
      "互斥字段报错未指出具体页码和字段名导致重试。",
      "--suggestion",
      "在错误细节中返回页码索引与冲突字段名。",
      "--commands",
      "ppt build,ppt validate",
      "--retries",
      "3",
      "--error-codes",
      "PPT_SPEC_INVALID",
    ]);
    assert.equal(submitted.status, "success");
    assert.equal(submitted.data.delivery, "uploaded");
    assert.equal(submitted.data.uploaded, true);
    assert.equal(submitted.data.endpoint, base + "/v1/feedback");

    // Verify only 1 installation exists (telemetry credential reused).
    readDb = new DatabaseSync(dbFile, { readOnly: true });
    assert.equal(
      readDb.prepare("SELECT count(*) AS n FROM installations").get().n,
      1,
    );
    assert.equal(
      readDb.prepare("SELECT count(*) AS n FROM feedback_reports").get().n,
      1,
    );

    dash = dashboard(readDb);
    await new Promise((resolve) => dash.listen(0, "127.0.0.1", resolve));
    const dashUrl = "http://127.0.0.1:" + dash.address().port;

    for (const path of ["/feedback", "/feedback?days=7", "/feedback?demo=1"]) {
      const response = await fetch(dashUrl + path);
      assert.equal(response.status, 200);
      const report = await response.json();
      assert.ok(report.total && report.trend && Array.isArray(report.recent));
      assert.doesNotMatch(
        JSON.stringify(report),
        /"environment"|"feedback_id"|"token_hash"|"last_seen"/,
      );
    }

    const live = await (await fetch(dashUrl + "/feedback?days=7")).json();
    assert.equal(live.total.reports, 1);
    assert.equal(live.total.environments, 1);
    assert.equal(live.total.high, 1);
    assert.equal(live.targets[0].target, "ppt build");
    assert.equal(live.recent[0].retries, 3);
    assert.deepEqual(live.recent[0].error_codes, ["PPT_SPEC_INVALID"]);
    assert.equal((await fetch(dashUrl + "/feedback?days=5")).status, 400);
    assert.equal(
      (await fetch(dashUrl + "/feedback", { method: "POST" })).status,
      405,
    );
  },
);

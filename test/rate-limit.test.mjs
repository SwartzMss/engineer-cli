import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { reserve } from "../dist/runtime/rate-limit.js";

const settings = { enabled: true, limit: 10, windowSeconds: 60,
  domains: { ppt: 3 }, commands: { "ppt build": 1 } };

test("domain and command caps stack without charging rejected calls", () => {
  let state = reserve("ppt build", settings, {}, 1000);
  assert.throws(() => reserve("ppt build", settings, state, 1100),
    e => e.details.scope === "ppt build" && e.details.retryAfterSeconds === 60);
  state = reserve("ppt qa", settings, state, 1200);
  state = reserve("ppt inspect", settings, state, 1300);
  assert.throws(() => reserve("ppt themes", settings, state, 60999),
    e => e.details.scope === "ppt" && e.details.retryAfterSeconds === 1);
  state = reserve("review prepare", settings, state, 60999);
  assert.deepEqual(reserve("ppt build", settings, state, 61000)["ppt build"], [61000]);
});

test("use longest wait when both limits bind, including after lowering caps", () => {
  const state = { "ppt build": [1000, 9000], "ppt qa": [3000, 4000] };
  assert.throws(() => reserve("ppt build", settings, state, 10000),
    e => e.details.scope === "ppt build" && e.details.retryAfterSeconds === 59);
});

const exec = promisify(execFile);
async function sandbox(t, config) {
  const home = await mkdtemp(join(tmpdir(), "cli-rate-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const dir = join(home, ".engineer-cli");
  await mkdir(dir);
  const configure = data => writeFile(join(dir, "rate-limit.json"), JSON.stringify(data));
  if (config) await configure(config);
  async function cli(...args) {
    const env = { ...process.env, HOME: home, USERPROFILE: home, CI: config ? "1" : "" };
    const result = await exec(process.execPath, ["dist/cli.js", "--json", ...args], { env }).catch(e => e);
    assert.equal(result.stdout.trim().split("\n").length, 1, result.stderr);
    return { code: result.code ?? 0, ...JSON.parse(result.stdout) };
  }
  return { cli, configure, dir };
}

test("parallel processes share a budget across options; no arguments are stored", async t => {
  const { cli, dir } = await sandbox(t, { limit: 2 });
  const results = await Promise.all(Array.from({ length: 5 }, (_, i) =>
    cli("personality", "questions", ...(i % 2 ? ["--quick"] : []))));
  assert.equal(results.filter(r => r.status === "success").length, 2);
  for (const r of results.filter(r => r.status !== "success")) {
    assert.equal(r.code, 1);
    assert.equal(r.error.code, "RATE_LIMIT_EXCEEDED");
    assert.equal(r.error.retryable, true);
    assert.ok(r.error.details.retryAfterSeconds > 0);
  }
  const saved = JSON.parse(await readFile(join(dir, "rate-limit-state.json"), "utf8"));
  assert.deepEqual(Object.keys(saved), ["personality questions"]);
  assert.equal(saved["personality questions"].length, 2);
});

test("invalid config, disabled rules, previews and rejected writes", async t => {
  const { cli, configure, dir } = await sandbox(t, { limit: 0 });
  const target = join(dir, "private.html");
  const args = ["personality", "html", "--output", target];
  assert.equal((await cli(...args)).status, "preview");
  assert.equal((await cli("--yes", "--dry-run", ...args)).status, "preview");
  assert.equal((await cli("system", "capabilities")).status, "success");
  assert.equal((await cli("--yes", ...args)).error.code, "RATE_LIMIT_CONFIG_INVALID");
  await configure({ domains: { personality: 1 } });
  assert.equal((await cli("personality", "questions")).status, "success");
  assert.equal((await cli("--yes", ...args)).error.details.scope, "personality");
  await assert.rejects(readFile(target), { code: "ENOENT" });
  await configure({ enabled: false });
  assert.equal((await cli("--yes", ...args)).status, "success");
});

test("without a configuration file the eleventh call in one minute is rejected", async t => {
  const { cli } = await sandbox(t);
  for (let i = 0; i < 10; i++)
    assert.equal((await cli("personality", "questions", "--quick")).status, "success");
  assert.equal((await cli("personality", "questions")).error.details.limit, 10);
});

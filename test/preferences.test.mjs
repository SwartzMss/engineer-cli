import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));

async function setup(t) {
  const home = await mkdtemp(join(tmpdir(), "engineer-cli-preferences-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const directory = join(home, ".engineer-cli");
  const path = join(directory, "preferences.json");

  function run(args, { cwd = home, exitCode = 0 } = {}) {
    const result = spawnSync(process.execPath, [cli, "--json", ...args], {
      cwd,
      encoding: "utf8",
      env: { ...process.env, HOME: home, USERPROFILE: home },
    });
    assert.equal(result.status, exitCode, result.stderr || result.stdout);
    assert.equal(result.stdout.trim().split(/\r?\n/).length, 1);
    const payload = JSON.parse(result.stdout);
    assert.match(payload.context.command, /^preferences /);
    assert.equal(result.stderr.trim(), "");
    return payload;
  }

  return { home, directory, path, run };
}

test("preferences are read and changed across working directories with explicit confirmation", async (t) => {
  const { home, directory, path, run } = await setup(t);
  const text = "代码评审时先列阻塞合入的问题";
  const replacement = "代码评审时按严重程度列出问题";
  const list = ["preferences", "list"];
  const add = ["preferences", "add", text];

  assert.deepEqual(run(list).data.preferences, []);
  const preview = run(add);
  assert.equal(preview.status, "preview");
  assert.deepEqual(preview.data.preference, { text });
  assert.equal(run(["--yes", "--dry-run", ...add]).status, "preview");
  await assert.rejects(stat(directory), { code: "ENOENT" });

  const added = run(["--yes", ...add]);
  assert.equal(added.status, "success");
  const { id } = added.data.preference;
  const otherProject = join(home, "another-project");
  await mkdir(otherProject);
  assert.deepEqual(run(list, { cwd: otherProject }).data.preferences, [{ id, text }]);
  assert.equal(run(["--yes", ...add]).data.changed, false);

  const edit = ["preferences", "edit", id, replacement];
  assert.equal(run(edit).status, "preview");
  assert.deepEqual(run(list).data.preferences, [{ id, text }]);
  assert.deepEqual(run(["--yes", ...edit]).data.preference, { id, text: replacement });

  const remove = ["preferences", "remove", id];
  assert.equal(run(remove).status, "preview");
  assert.deepEqual(run(list).data.preferences, [{ id, text: replacement }]);
  assert.equal(run(["--yes", ...remove]).status, "success");
  assert.deepEqual(run(list).data.preferences, []);
  assert.deepEqual(JSON.parse(await readFile(path, "utf8")), []);
});

test("preferences reject invalid input and protect locked or malformed stores", async (t) => {
  const { directory, path, run } = await setup(t);
  const add = ["--yes", "preferences", "add", "Prefer concise answers."];
  const invalid = run(["--yes", "preferences", "add", "   "], { exitCode: 2 });
  assert.equal(invalid.error.code, "INVALID_ARGUMENTS");
  await assert.rejects(stat(directory), { code: "ENOENT" });

  const missing = run(["preferences", "remove", "missing"], { exitCode: 1 });
  assert.equal(missing.error.code, "PREFERENCE_NOT_FOUND");

  await mkdir(directory);
  const lock = path + ".lock";
  await writeFile(lock, "");
  const busy = run(add, { exitCode: 1 });
  assert.equal(busy.error.code, "PREFERENCES_BUSY");
  assert.equal(busy.error.retryable, true);
  await assert.rejects(stat(path), { code: "ENOENT" });
  await rm(lock);

  const malformed = '[{"id":"missing-text"}]';
  await writeFile(path, malformed);
  assert.equal(run(add, { exitCode: 1 }).error.code, "PREFERENCES_INVALID_FILE");
  assert.equal(await readFile(path, "utf8"), malformed);
  await assert.rejects(stat(lock), { code: "ENOENT" });
});

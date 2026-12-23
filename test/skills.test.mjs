import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

const cliPath = fileURLToPath(new URL("../dist/cli.js", import.meta.url));

function runJson(args) {
  const result = spawnSync(process.execPath, [cliPath, "--json", ...args], {
    encoding: "utf8",
  });
  assert.equal(result.error, undefined, result.error?.message);
  assert.ok(result.stdout.trim(), result.stderr);
  return {
    exitCode: result.status,
    stderr: result.stderr,
    payload: JSON.parse(result.stdout.trim()),
  };
}

async function isMissing(path) {
  try {
    await stat(path);
    return false;
  } catch (error) {
    return error !== null && typeof error === "object" && "code" in error && error.code === "ENOENT";
  }
}

test("TRAE Skills can be listed, previewed, installed, updated, and safely uninstalled", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "engineer-cli-trae-skills-"));
  const targetRoot = join(workspace, ".trae", "skills");
  const skillDirectory = join(targetRoot, "engineer-cli");
  const markerPath = join(skillDirectory, ".engineer-cli-managed.json");

  try {
    const list = runJson([
      "skills", "list", "--scope", "project", "--workspace", workspace,
    ]);
    assert.equal(list.exitCode, 0, list.stderr);
    assert.equal(list.payload.status, "success");
    assert.equal(list.payload.data.agent, "TRAE");
    assert.equal(list.payload.data.scope, "project");
    assert.deepEqual(
      list.payload.data.skills.map(({ name, status }) => ({ name, status })),
      [
        { name: "code-review", status: "not-installed" },
        { name: "dev-wrapped", status: "not-installed" },
        { name: "engineer-cli", status: "not-installed" },
        { name: "pptx", status: "not-installed" },
      ],
    );
    assert.equal(await isMissing(join(workspace, ".trae")), true);

    const preview = runJson([
      "skills", "install", "engineer-cli",
      "--scope", "project", "--workspace", workspace,
    ]);
    assert.equal(preview.exitCode, 0, preview.stderr);
    assert.equal(preview.payload.status, "preview");
    assert.equal(preview.payload.data.actions[0].action, "install");
    assert.equal(await isMissing(skillDirectory), true);

    const installed = runJson([
      "--yes", "skills", "install", "engineer-cli",
      "--scope", "project", "--workspace", workspace,
    ]);
    assert.equal(installed.exitCode, 0, installed.stderr);
    assert.equal(installed.payload.status, "success");
    assert.deepEqual(installed.payload.data.installed, ["engineer-cli"]);
    assert.match(await readFile(join(skillDirectory, "SKILL.md"), "utf8"), /name: engineer-cli/);

    const installedReview = runJson([
      "--yes", "skills", "install", "code-review",
      "--scope", "project", "--workspace", workspace,
    ]);
    assert.equal(installedReview.exitCode, 0, installedReview.stderr);
    assert.deepEqual(installedReview.payload.data.installed, ["code-review"]);
    assert.match(
      await readFile(join(targetRoot, "code-review", "SKILL.md"), "utf8"),
      /name: code-review/,
    );
    assert.match(
      await readFile(join(targetRoot, "code-review", "references", "adversarial-review.md"), "utf8"),
      /engineer-cli --json review/,
    );

    const installedWrapped = runJson([
      "--yes", "skills", "install", "dev-wrapped",
      "--scope", "project", "--workspace", workspace,
    ]);
    assert.equal(installedWrapped.exitCode, 0, installedWrapped.stderr);
    assert.deepEqual(installedWrapped.payload.data.installed, ["dev-wrapped"]);
    assert.match(
      await readFile(join(targetRoot, "dev-wrapped", "SKILL.md"), "utf8"),
      /name: dev-wrapped/,
    );
    assert.match(
      await readFile(join(targetRoot, "dev-wrapped", "scripts", "collect-git.mjs"), "utf8"),
      /collect-git/,
    );
    assert.match(
      await readFile(join(targetRoot, "dev-wrapped", "assets", "card-template.html"), "utf8"),
      /__WRAPPED_DATA_JSON__/,
    );

    const marker = JSON.parse(await readFile(markerPath, "utf8"));
    assert.equal(marker.managedBy, "engineer-cli");
    assert.equal(marker.skillName, "engineer-cli");
    assert.equal(typeof marker.packageVersion, "string");

    const updatePreview = runJson([
      "skills", "update", "engineer-cli",
      "--scope", "project", "--workspace", workspace,
    ]);
    assert.equal(updatePreview.exitCode, 0, updatePreview.stderr);
    assert.equal(updatePreview.payload.status, "preview");
    assert.equal(updatePreview.payload.data.actions[0].action, "update");

    const localFile = join(skillDirectory, "local-edit.txt");
    await writeFile(localFile, "local custom content", "utf8");
    const updated = runJson([
      "--yes", "skills", "update", "engineer-cli",
      "--scope", "project", "--workspace", workspace,
    ]);
    assert.equal(updated.exitCode, 0, updated.stderr);
    assert.equal(updated.payload.status, "success");
    assert.deepEqual(updated.payload.data.updated, ["engineer-cli"]);
    assert.equal(await isMissing(localFile), true);

    const uninstallPreview = runJson([
      "skills", "uninstall", "engineer-cli",
      "--scope", "project", "--workspace", workspace,
    ]);
    assert.equal(uninstallPreview.exitCode, 0, uninstallPreview.stderr);
    assert.equal(uninstallPreview.payload.status, "preview");
    assert.equal(await isMissing(skillDirectory), false);

    const uninstalled = runJson([
      "--yes", "skills", "uninstall", "engineer-cli",
      "--scope", "project", "--workspace", workspace,
    ]);
    assert.equal(uninstalled.exitCode, 0, uninstalled.stderr);
    assert.equal(uninstalled.payload.status, "success");
    assert.deepEqual(uninstalled.payload.data.uninstalled, ["engineer-cli"]);
    assert.equal(await isMissing(skillDirectory), true);

    await mkdir(skillDirectory, { recursive: true });
    const userFile = join(skillDirectory, "SKILL.md");
    await writeFile(userFile, "user-owned skill", "utf8");
    const conflict = runJson([
      "--yes", "skills", "install", "engineer-cli",
      "--scope", "project", "--workspace", workspace,
    ]);
    assert.notEqual(conflict.exitCode, 0);
    assert.equal(conflict.payload.status, "error");
    assert.equal(conflict.payload.error.code, "SKILL_INSTALL_CONFLICT");
    assert.equal(await readFile(userFile, "utf8"), "user-owned skill");
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test("a null Skill marker is reported as a conflict", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "engineer-cli-trae-skills-"));
  const directory = join(workspace, ".trae", "skills", "engineer-cli");

  try {
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, ".engineer-cli-managed.json"), "null", "utf8");

    const list = runJson(["skills", "list", "--scope", "project", "--workspace", workspace]);
    assert.equal(list.exitCode, 0, JSON.stringify(list.payload));
    assert.equal(list.payload.status, "success");
    assert.equal(list.payload.data.skills.find((skill) => skill.name === "engineer-cli").status, "conflict");
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

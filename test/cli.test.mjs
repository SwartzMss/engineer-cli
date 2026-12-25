import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

const cliPath = fileURLToPath(new URL("../dist/cli.js", import.meta.url));

function runCli(args) {
  return spawnSync(process.execPath, [cliPath, ...args], {
    encoding: "utf8",
  });
}

test("CLI exposes root and selected-domain help plus version", () => {
  const help = runCli(["--help"]);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /system/);
  assert.doesNotMatch(help.stdout, /^\s+event\b/m);
  assert.match(help.stdout, /^Usage: engineer-cli\b/m);
  assert.doesNotMatch(help.stdout, /--verbose/);

  const domainHelp = runCli(["system", "--help"]);
  assert.equal(domainHelp.status, 0);
  assert.match(domainHelp.stdout, /status/);

  const skillsHelp = runCli(["skills", "--help"]);
  assert.equal(skillsHelp.status, 0);
  assert.match(skillsHelp.stdout, /list/);
  assert.match(skillsHelp.stdout, /install/);
  assert.match(skillsHelp.stdout, /update/);
  assert.match(skillsHelp.stdout, /uninstall/);

  assert.match(help.stdout, /^\s+preferences\b/m);
  const preferencesHelp = runCli(["preferences", "--help"]);
  assert.equal(preferencesHelp.status, 0);
  for (const command of ["list", "add", "edit", "remove"]) {
    assert.match(preferencesHelp.stdout, new RegExp("^\\s+" + command + "\\b", "m"));
  }

  assert.match(help.stdout, /^\s+review\b/m);
  const reviewHelp = runCli(["review", "--help"]);
  assert.equal(reviewHelp.status, 0);
  for (const command of ["prepare", "finalize", "extract-patch"]) {
    assert.match(reviewHelp.stdout, new RegExp("^\\s+" + command + "\\b", "m"));
  }

  assert.match(help.stdout, /^\s+ppt\b/m);
  const pptHelp = runCli(["ppt", "--help"]);
  assert.equal(pptHelp.status, 0);
  for (const command of ["themes", "build", "inspect", "validate", "qa", "theme", "unpack", "pack"]) {
    assert.match(pptHelp.stdout, new RegExp("^\\s+" + command + "\\b", "m"));
  }

  assert.match(help.stdout, /^\s+feedback\b/m);
  const feedbackHelp = runCli(["feedback", "--help"]);
  assert.equal(feedbackHelp.status, 0);
  for (const command of ["list", "submit", "sync", "remove"]) {
    assert.match(feedbackHelp.stdout, new RegExp("^\\s+" + command + "\\b", "m"));
  }

  const version = runCli(["--version"]);
  assert.equal(version.status, 0);
  assert.match(version.stdout.trim(), /^0\.1\.0$/);
});

test("system status emits one JSON envelope to stdout and progress to stderr", () => {
  const result = runCli(["--json", "system", "status"]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim().split(/\r?\n/).length, 1);

  const payload = JSON.parse(result.stdout);
  assert.equal(payload.status, "success");
  assert.equal(payload.error, null);
  assert.equal(payload.data.application, "engineer-cli");
  assert.equal(payload.context.command, "system status");
  assert.equal(payload.context.mode, "json");

  const progress = JSON.parse(result.stderr.trim());
  assert.equal(progress.event, "progress");
  assert.equal(progress.context.command, "system status");
});

test("system status supports human-readable output", () => {
  const result = runCli(["system", "status"]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Success/);
  assert.match(result.stdout, /nodeVersion:/);
  assert.match(result.stderr, /progress/);
});

test("global options are accepted before the first command domain", () => {
  const result = runCli(["--json", "--timeout", "5000", "system", "status"]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).status, "success");
});

test("invalid timeout arguments return a structured error before command execution", () => {
  for (const value of ["abc", "0", "0.5", "2147483648", "4294967296"]) {
    const result = runCli(["--timeout", value, "--json", "system", "status"]);
    assert.equal(result.status, 2, result.stderr);
    const payload = JSON.parse(result.stdout);
    assert.equal(payload.error.code, "INVALID_ARGUMENTS");
    assert.match(payload.error.message, /--timeout/);
    assert.equal(payload.context.command, "system status");
    assert.equal(result.stderr.trim(), "");
  }
});

test("JSON parse errors use the same one-line stdout envelope", () => {
  const result = runCli(["--json", "unknown-domain"]);
  assert.notEqual(result.status, 0);
  assert.equal(result.stdout.trim().split(/\r?\n/).length, 1);

  const payload = JSON.parse(result.stdout);
  assert.equal(payload.status, "error");
  assert.equal(payload.data, null);
  assert.equal(payload.error.code, "INVALID_ARGUMENTS");
  assert.match(payload.error.hint, /engineer-cli --help/);
});

test("removed domains are absent from help and rejected as commands", () => {
  const help = runCli(["--help"]);
  assert.doesNotMatch(help.stdout, /^\s+(gitlab|jenkins|debug)\b/m);
  for (const domain of ["gitlab", "jenkins", "debug"]) {
    const result = runCli(["--json", domain]);
    assert.notEqual(result.status, 0);
    assert.equal(JSON.parse(result.stdout).error.code, "INVALID_ARGUMENTS");
  }
});

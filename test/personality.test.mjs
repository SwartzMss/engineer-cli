import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { profiles, questions, score, axes } from "../dist/personality/quiz.js";

function cli(args, input = "", status = 0) {
  const result = spawnSync(process.execPath, ["dist/cli.js", "--json", ...args], {
    env: { ...process.env, CI: "1" }, encoding: "utf8", input,
  });
  assert.equal(result.status, status, result.stderr + result.stdout);
  assert.equal(result.stdout.trim().split("\n").length, 1);
  return JSON.parse(result.stdout);
}

test("both lengths cover all four dimensions and all 16 profiles", () => {
  assert.equal(questions.length, 60);
  assert.equal(Object.keys(profiles).length, 16);
  for (const count of [16, 60]) {
    const items = questions.slice(0, count);
    for (const axis of axes) {
      const group = items.filter(q => q.axis === axis);
      assert.equal(group.length, count / 4);
      assert.ok(group.every(q => axis.includes(q.a)));
      assert.ok(Math.abs(group.filter(q => q.a === axis[0]).length - count / 8) <= 0.5);
    }
    for (const type of Object.keys(profiles)) {
      const answers = items.map(q => type.includes(q.a) ? "A" : "B").join("");
      assert.deepEqual(score(items, answers, profiles).candidates, [type]);
    }
  }
});

test("real CLI supports stdin, ties and invalid answers without disclosing input", () => {
  const args = ["personality", "test", "--quick"];
  const { data } = cli(args, "aaaa\naaaa\nbbbb\nbbbb");
  assert.equal(data.type, "XXXX");
  assert.equal(data.candidates.length, 16);
  const result = cli(["personality", "test"], "A".repeat(60));
  assert.equal(result.data.type.length, 4);
  assert.equal(result.data.candidates.length, 1);
  assert.equal(cli(["personality", "questions", "--quick"]).data.questions.length, 16);
  for (const input of ["", "SECRET", "B".repeat(17)]) {
    const error = cli(args, input, 2).error;
    assert.equal(error.code, "PERSONALITY_INVALID_ANSWERS");
    assert.ok(!JSON.stringify(error).includes("SECRET"));
  }
});

test("offline page requires confirmation and never overwrites a file", t => {
  const dir = mkdtempSync(join(tmpdir(), "personality-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const file = join(dir, "test.html");
  const args = ["personality", "html", "--output", file];
  assert.equal(cli(args).status, "preview");
  assert.equal(cli(["--yes", "--dry-run", ...args]).status, "preview");
  assert.ok(!existsSync(file));
  assert.equal(cli(["--yes", ...args]).status, "success");
  const html = readFileSync(file, "utf8");
  assert.ok(html.includes(score.toString()));
  assert.ok(html.includes(questions.at(-1).prompt));
  assert.equal(cli(["--yes", ...args], "", 1).error.code, "PERSONALITY_HTML_WRITE");
});

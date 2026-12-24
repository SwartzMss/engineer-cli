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

test("both lengths cover 32 combinations and balance reversed items", () => {
  assert.equal(questions.length, 60);
  assert.equal(new Set(Object.values(profiles).map(p => p[0])).size, 16);
  for (const count of [20, 60]) {
    const items = questions.slice(0, count);
    for (const axis of axes) {
      const group = items.filter(q => q.axis === axis);
      assert.equal(group.length, count / 5);
      assert.equal(group.reduce((n, q) => n + q.direction, 0), 0);
    }
    for (const base of Object.keys(profiles)) {
      for (const suffix of ["A", "T"]) {
        const answers = items.map(q => {
          const pole = q.axis === "AT" ? suffix : base[axes.indexOf(q.axis)];
          return 4 + q.direction * (pole === q.axis[0] ? 2 : -2);
        }).join("");
        const r = score(items, answers, profiles);
        assert.equal(r.type, base + "-" + suffix);
        assert.deepEqual(r.candidates, [r.type]);
        assert.ok(r.dimensions.every(d => d.left + d.right === 100 && Math.max(d.left,d.right) === 83));
      }
    }
  }
});

test("real CLI supports seven choices, ties and safe input errors", () => {
  const args = ["personality", "test", "--quick"];
  const { data } = cli(args, "44444\n".repeat(4));
  assert.equal(data.type, "XXXX-X");
  assert.equal(data.candidates.length, 32);
  assert.ok(data.dimensions.every(d => d.left === 50));
  const result = cli(["personality", "test"], "7".repeat(60));
  assert.equal(result.data.type, "XXXX-X");
  const q = cli(["personality", "questions", "--quick"]).data;
  assert.equal(q.questions.length, 20);
  assert.equal(q.scale.length, 7);
  for (const input of ["", "SECRET", "1".repeat(21), "A".repeat(20), "8".repeat(20)]) {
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
  assert.match(html, /data:image\/webp;base64,UklGR/);
  assert.ok(html.includes(score.toString()));
  assert.ok(html.includes(questions.at(-1).prompt));
  assert.equal(cli(["--yes", ...args], "", 1).error.code, "PERSONALITY_HTML_WRITE");
});

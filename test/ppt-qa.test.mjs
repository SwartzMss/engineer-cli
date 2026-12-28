import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { analyzePages } from "../dist/runtime/ppt/visual.js";
import { buildDeckFromSpec } from "../dist/runtime/ppt/builder.js";

const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
const page = words => '<page width="720" height="405">' + words + '</page>';
const word = (text, x, y) => '<word xMin="' + x + '" xMax="' + (x + 65) +
  '" yMin="' + y + '" yMax="' + (y + 20) + '">' + text + '</word>';
const xml = pages => '<html><body><doc>' + pages.join("") + '</doc></body></html>';

test("render QA separates normal leading from overlap, overflow, clipping and missing text", () => {
  const inspected = { slides: [
    { texts: ["第一行第二行"], tables: [], part: "a" },
    { texts: ["alpha", "beta"], tables: [[["lost"]]], part: "b" },
  ] };
  const result = analyzePages(xml([
    page(word("第一行", 20, 20) + word("第二行", 20, 36)),
    page(word("alpha", 665, 50) + word("beta", 660, 52)),
  ]), inspected, [], [[], [{ text: "alpha", x: 0.92, right: 0.96, y: 0.12, bottom: 0.2 }]]);
  assert.deepEqual(result[0].findings, []);
  assert.deepEqual(result[1].findings.map(f => f.code), [
    "PPT_RENDER_OUTSIDE", "PPT_RENDER_OVERFLOW", "PPT_RENDER_OVERLAP", "PPT_RENDER_TEXT_MISSING",
  ]);
  assert.throws(() => analyzePages(xml([page("")]), inspected, []), /page count/);
});

function runQa(file, dir, ...flags) {
  const child = spawnSync(process.execPath, [cli, "--json", "ppt", "qa", file,
    "--out-dir", dir, ...flags], { env: { ...process.env, PATH: dir }, encoding: "utf8" });
  assert.equal(child.stdout.trim().split(/\r?\n/).length, 1, child.stderr);
  return { exit: child.status, ...JSON.parse(child.stdout) };
}

test("auto QA without external tools still checks the file, content and text boxes", async t => {
  const dir = await mkdtemp(join(tmpdir(), "no renderer "));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "测试.pptx");
  const text = { kind: "text", x: 1, y: 1, w: 4, h: 1, text: "第一条" };
  await buildDeckFromSpec({ title: "test", showSlideNumbers: false, slides: [
    { type: "custom", elements: [text, { ...text, text: "第二条" }] },
    { type: "custom", elements: [{ ...text, text: "TODO" }] },
  ] }, { outPath: file, baseDir: dir });
  const auto = runQa(file, dir);
  assert.equal(auto.exit, 0);
  assert.equal(auto.data.mode, "static");
  assert.equal(auto.data.visualChecked, false);
  assert.deepEqual(auto.data.missingTools, ["soffice", "pdftotext", "pdftoppm"]);
  assert.equal(auto.data.passed, false);
  assert.deepEqual(auto.data.reviewPages, [1, 2]);
  assert.deepEqual(auto.data.pages.map(p => p.findings[0].code),
    ["PPT_STATIC_FRAME_OVERLAP", "PPT_PLACEHOLDER_TEXT"]);
  assert.ok(auto.data.pages.every(p => p.image === null));
  assert.deepEqual(await readdir(auto.data.directory), ["report.json"]);
  assert.deepEqual(JSON.parse(await readFile(auto.data.reportPath, "utf8")), auto.data);
  const strict = runQa(file, dir, "--mode", "auto", "--strict");
  assert.equal(strict.exit, 1);
  assert.equal(strict.error.details.mode, "static");
  assert.equal(runQa(file, dir, "--mode", "visual").error.code, "PPT_QA_TOOL_MISSING");
  assert.equal(runQa(file, dir, "--mode", "invalid").error.code, "PPT_INVALID_ARGUMENTS");
  await writeFile(file, "not a presentation");
  assert.equal(runQa(file, dir).error.code, "PPT_QA_FAILED");
});

test("static QA also catches Chinese placeholders, media overlap, and glaring text overflow", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "qa-static-v2-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const tinyPng = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  );
  await writeFile(join(dir, "pic.png"), tinyPng);
  const file = join(dir, "issues.pptx");
  await buildDeckFromSpec({
    title: "Static QA v2",
    showSlideNumbers: false,
    slides: [
      {
        type: "custom",
        elements: [
          { kind: "text", x: 1, y: 1, w: 4, h: 1, text: "此处数据待补充" },
        ],
      },
      {
        type: "custom",
        elements: [
          { kind: "image", x: 1, y: 1, w: 3, h: 2, path: "pic.png" },
          { kind: "text", x: 1.2, y: 1.2, w: 2.5, h: 1.2, text: "覆盖在图片上的文字" },
        ],
      },
      {
        type: "custom",
        elements: [
          { kind: "text", x: 1, y: 1, w: 2.0, h: 0.4, fontSize: 18, text: "超长溢出测试内容".repeat(20) },
        ],
      },
    ],
  }, { outPath: file, baseDir: dir });

  const qa = runQa(file, dir, "--mode", "static");
  assert.equal(qa.exit, 0);
  assert.equal(qa.data.passed, false);
  assert.deepEqual(qa.data.reviewPages, [1, 2, 3]);
  assert.ok(qa.data.pages[0].findings.some((f) => f.code === "PPT_PLACEHOLDER_TEXT"));
  assert.ok(qa.data.pages[1].findings.some((f) => f.code === "PPT_STATIC_MEDIA_OVERLAP"));
  assert.ok(qa.data.pages[2].findings.some((f) => f.code === "PPT_STATIC_TEXT_OVERFLOW"));
});

test("ppt qa CLI checks missing tools, isolates runs and preserves strict findings", {
  skip: process.platform === "win32",
}, async t => {
  const dir = await mkdtemp(join(tmpdir(), "ppt qa "));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "示例 & review.pptx");
  await buildDeckFromSpec({ title: "test", showSlideNumbers: false, slides: [
    { type: "custom", elements: [{ kind: "text", x: 1, y: 1, w: 4, h: 1, text: "alpha" }] },
  ] }, { outPath: file, baseDir: dir });
  const before = await readFile(file);
  const run = (...flags) => runQa(file, dir, ...flags);
  const unavailable = run("--strict");
  assert.equal(unavailable.exit, 2);
  assert.equal(unavailable.error.code, "PPT_QA_TOOL_MISSING");
  const tool = (name, script) => writeFile(join(dir, name), "#!/bin/sh\nset -eu\n" + script, { mode: 0o755 });
  await tool("soffice", "exit 17");
  const partial = run();
  assert.equal(partial.exit, 0);
  assert.equal(partial.data.passed, true);
  assert.deepEqual(partial.data.missingTools, ["pdftotext", "pdftoppm"]);
  await tool("soffice", 'test -f deck.pptx && : > deck.pdf');
  await tool("pdftoppm", 'test -f deck.pdf && printf "\\211PNG\\r\\n\\032\\n" > page-1.png');
  const bbox = words => tool("pdftotext", "printf '%s' '" + xml([page(words)]) + "' > bbox.xml");
  await bbox(word("alpha", 80, 80));
  const clean = run("--strict");
  assert.equal(clean.exit, 0, JSON.stringify(clean.error));
  assert.equal(clean.data.passed, true);
  assert.equal(clean.data.mode, "visual");
  assert.equal(clean.data.visualChecked, true);
  assert.deepEqual(clean.data.missingTools, []);
  assert.deepEqual(JSON.parse(await readFile(clean.data.reportPath, "utf8")), clean.data);
  await bbox(word("alpha", 80, 80) + word("beta", 85, 81));
  const flagged = run();
  assert.equal(flagged.exit, 0);
  assert.equal(flagged.data.mode, "visual");
  assert.equal(flagged.data.passed, false);
  assert.deepEqual(flagged.data.reviewPages, [1]);
  const strict = run("--strict");
  assert.equal(strict.exit, 1);
  assert.equal(strict.error.code, "PPT_QA_REVIEW_REQUIRED");
  assert.notEqual(strict.error.details.directory, clean.data.directory);
  assert.equal(strict.error.details.pages[0].findings[0].code, "PPT_RENDER_OVERLAP");
  assert.ok((await readFile(strict.error.details.pages[0].image)).length);
  await tool("pdftoppm", "exit 0");
  assert.equal(run().error.code, "PPT_QA_FAILED");
  await tool("soffice", "exit 17");
  assert.equal(run().error.code, "PPT_QA_FAILED");
  const forced = run("--mode", "static", "--strict");
  assert.equal(forced.exit, 0);
  assert.equal(forced.data.mode, "static");
  assert.deepEqual(forced.data.missingTools, []);
  assert.deepEqual(await readFile(file), before);
});

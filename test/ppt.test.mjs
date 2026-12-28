import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import JSZip from "jszip";

const cliPath = fileURLToPath(new URL("../dist/cli.js", import.meta.url));

// Valid 1x1 transparent PNG
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

function runJson(args) {
  const result = spawnSync(process.execPath, [cliPath, "--json", ...args], {
    encoding: "utf8",
  });
  assert.equal(result.error, undefined, result.error?.message);
  assert.ok(result.stdout.trim(), `Empty stdout. stderr=${result.stderr}`);
  assert.equal(
    result.stdout.trim().split(/\r?\n/).length,
    1,
    `Expected single-line JSON output, got:\n${result.stdout}`,
  );
  return {
    exitCode: result.status,
    stderr: result.stderr,
    payload: JSON.parse(result.stdout.trim()),
  };
}

test("ppt themes lists curated built-in palettes and Office-safe fonts", () => {
  const res = runJson(["ppt", "themes"]);
  assert.equal(res.exitCode, 0, res.stderr);
  assert.equal(res.payload.status, "success");
  assert.ok(Array.isArray(res.payload.data.themes));
  assert.equal(res.payload.data.themes.length, 10);
  const ids = res.payload.data.themes.map((t) => t.id);
  assert.ok(ids.includes("midnight-executive"));
  assert.ok(ids.includes("teal-trust"));
  assert.ok(res.payload.data.safeFonts.cjk.includes("Microsoft YaHei"));
  assert.ok(res.payload.data.safeFonts.latin.includes("Calibri"));
});

test("ppt build, inspect, validate, theme, unpack, and pack work end-to-end across all slide types", async () => {
  const dir = await mkdtemp(join(tmpdir(), "engineer-cli-ppt-"));
  try {
    const imgPath = join(dir, "diagram.png");
    await writeFile(imgPath, TINY_PNG);

    const spec = {
      title: "Q4 Architecture Review",
      author: "Platform Team",
      subject: "Quarterly Engineering Update",
      company: "Acme & Sons",
      layout: "16x9",
      theme: "teal-trust",
      footer: "Platform Team · Q4",
      showSlideNumbers: true,
      slides: [
        {
          type: "cover",
          section: "Overview",
          tag: "Q4 BRIEFING",
          title: "Platform Reliability & Velocity",
          subtitle: "Zero-downtime migration and CI acceleration",
          meta: "December 2026",
          notes: "Opening framing for leadership.",
        },
        {
          type: "section",
          section: "Results",
          label: "01",
          title: "Key Delivery Metrics",
          subtitle: "Measured across 1,400 production deployments",
        },
        {
          type: "bullets",
          title: "Incremental builds cut CI duration by 62%",
          subtitle: "30-day rolling average on main",
          items: [
            { heading: "Remote cache hit rate 84%", detail: "Shared across all PR runners." },
            "Sharded unit tests finish in under 4 minutes",
          ],
          callout: {
            label: "IMPACT",
            value: "-62%",
            heading: "Median CI runtime",
            text: "Developers merge 1.4x more PRs per day.",
          },
          notes: "Highlight cache hit rate.",
        },
        {
          type: "two-column",
          title: "Single-pass vs Targeted Red-Blue Review",
          left: {
            heading: "Single-pass",
            items: ["Best for low-risk edits", "Minimal latency"],
          },
          right: {
            heading: "Targeted Red-Blue",
            tone: "accent",
            items: ["Triggered on high-risk findings", "Machine-verified counter-evidence"],
          },
        },
        {
          type: "cards",
          title: "Core Architecture Pillars",
          columns: 2,
          cards: [
            { badge: "P1", stat: "0 Py", heading: "Pure TypeScript", body: "Runs on Node without Python." },
            { badge: "P2", stat: "12", heading: "OOXML Checks", body: "Catches PowerPoint repair traps." },
          ],
        },
        {
          type: "metrics",
          title: "Q4 Headline Metrics",
          metrics: [
            { value: "99.96%", label: "Availability", detail: "Zero P0 incidents", accent: true },
            { value: "10.6m", label: "CI P95", detail: "Down from 28m" },
            { value: "3.2x", label: "Deploy Frequency", detail: "Automated canary rollback" },
          ],
          takeaway: "Next quarter: extend remote cache to native C++ targets.",
        },
        {
          type: "timeline",
          title: "Three-Phase Rollout",
          steps: [
            { step: "01", date: "Jan", heading: "Shadow writes", detail: "Verify parity offline." },
            { step: "02", date: "Feb", heading: "Canary rollout", detail: "Ramp 10% to 100%." },
            { step: "03", date: "Mar", heading: "Decommission", detail: "Retire legacy cluster." },
          ],
        },
        {
          type: "table",
          title: "Module Coverage Summary",
          headers: ["Module", "Coverage", "Owner"],
          rows: [
            ["review", "94%", "Platform"],
            ["ppt", "92%", "Tooling"],
          ],
          caption: "Measured from nightly CI.",
        },
        {
          type: "chart",
          title: "Quarterly Deployments by Track",
          chartType: "col",
          barGrouping: "stacked",
          chartTitle: "Deployments / Quarter",
          categories: ["Q1", "Q2", "Q3", "Q4"],
          series: [
            { name: "Backend", values: [18, 24, 35, 52] },
            { name: "Frontend", values: [26, 31, 44, 68] },
          ],
          commentary: {
            heading: "Takeaway",
            items: ["Release throughput doubled in H2."],
          },
        },
        {
          type: "image",
          title: "System Topology",
          layout: "right",
          image: { path: "./diagram.png", alt: "Production topology diagram", fit: "contain" },
          items: ["Stateless API tier", "Read-only verification pipeline"],
          caption: "Figure 1: Logical deployment layout.",
        },
        {
          type: "custom",
          title: "Custom Canvas Slide",
          elements: [
            {
              kind: "shape",
              shape: "roundRect",
              x: 0.6,
              y: 1.5,
              w: 4.0,
              h: 1.6,
              fill: "F2F9FA",
              lineColor: "CBE4E8",
              rectRadius: 0.08,
              text: "Custom Rounded Box",
            },
            {
              kind: "text",
              text: "Precisely positioned note",
              x: 5.0,
              y: 1.6,
              w: 4.2,
              h: 0.6,
              fontSize: 14,
              bold: true,
              color: "028090",
            },
          ],
        },
        {
          type: "closing",
          section: "Next Steps",
          title: "Decision & Next Steps",
          subtitle: "Confirm Q1 pilot repositories by Friday",
          nextSteps: ["Upgrade CLI across 3 core repos", "Enable automated QA gate"],
          contact: "tools@example.com",
        },
      ],
    };

    const specPath = join(dir, "deck.json");
    const deckPath = join(dir, "out", "q4-review.pptx");
    await writeFile(specPath, JSON.stringify(spec, null, 2), "utf8");

    // 1. Build
    const built = runJson(["ppt", "build", "--input", specPath, "--out", deckPath]);
    assert.equal(built.exitCode, 0, built.stderr);
    assert.equal(built.payload.status, "success");
    assert.equal(built.payload.data.slideCount, 12);
    assert.equal(built.payload.data.theme.id, "teal-trust");
    assert.equal(built.payload.data.validation.valid, true);
    assert.equal(built.payload.data.validation.errorCount, 0);
    assert.equal(built.payload.data.validation.warningCount, 0);

    // 2. Inspect (and write markdown file)
    const mdOut = join(dir, "inspected.md");
    const inspected = runJson(["ppt", "inspect", deckPath, "--out", mdOut]);
    assert.equal(inspected.exitCode, 0, inspected.stderr);
    assert.equal(inspected.payload.data.slideCount, 12);
    assert.equal(inspected.payload.data.metadata.title, "Q4 Architecture Review");
    assert.equal(inspected.payload.data.metadata.company, "Acme & Sons");
    assert.equal(inspected.payload.data.slideSize.widthInches, 10);
    assert.equal(inspected.payload.data.slideSize.heightInches, 5.625);
    assert.equal(inspected.payload.data.theme.name, "Teal Trust");
    assert.equal(inspected.payload.data.theme.colors.accent1, "028090");
    assert.deepEqual(inspected.payload.data.sections, ["Overview", "Results", "Next Steps"]);
    assert.equal(inspected.payload.data.slides[0].notes, "Opening framing for leadership.");
    assert.equal(inspected.payload.data.slides[7].tables.length, 1);
    assert.equal(inspected.payload.data.slides[7].tables[0][1][0], "review");
    assert.equal(inspected.payload.data.slides[8].charts.length, 1);
    assert.deepEqual(inspected.payload.data.slides[8].charts[0].categories, ["Q1", "Q2", "Q3", "Q4"]);
    assert.equal(inspected.payload.data.slides[9].images.length, 1);
    assert.equal(inspected.payload.data.slides[9].images[0].alt, "Production topology diagram");
    assert.deepEqual(inspected.payload.data.placeholderMatches, []);
    const savedMd = await readFile(mdOut, "utf8");
    assert.match(savedMd, /<!-- Slide number: 1 -->/);
    assert.match(savedMd, /### Notes:/);

    // 3. Validate clean deck
    const validated = runJson(["ppt", "validate", deckPath, "--strict"]);
    assert.equal(validated.exitCode, 0, validated.stderr);
    assert.equal(validated.payload.data.valid, true);
    assert.equal(validated.payload.data.errorCount, 0);

    // 4. Re-theme deck to coral-energy
    const rethemedPath = join(dir, "out", "rethemed.pptx");
    const themed = runJson([
      "ppt",
      "theme",
      deckPath,
      "--preset",
      "coral-energy",
      "--out",
      rethemedPath,
    ]);
    assert.equal(themed.exitCode, 0, themed.stderr);
    assert.equal(themed.payload.data.themeName, "Coral Energy");
    const rethemedInspect = runJson(["ppt", "inspect", rethemedPath]);
    assert.equal(rethemedInspect.payload.data.theme.name, "Coral Energy");
    assert.equal(rethemedInspect.payload.data.theme.colors.accent1, "2F3C7E");

    // 5. Unpack -> edit slide XML -> pack -> validate -> inspect
    const unpackedDir = join(dir, "unpacked");
    const unpacked = runJson(["ppt", "unpack", deckPath, "--out-dir", unpackedDir]);
    assert.equal(unpacked.exitCode, 0, unpacked.stderr);
    assert.ok(unpacked.payload.data.fileCount > 10);

    const slide1Path = join(unpackedDir, "ppt", "slides", "slide1.xml");
    const slide1Xml = await readFile(slide1Path, "utf8");
    await writeFile(
      slide1Path,
      slide1Xml.replace("Platform Reliability &amp; Velocity", "Updated Executive Title"),
      "utf8",
    );

    const repackedPath = join(dir, "out", "repacked.pptx");
    const packed = runJson(["ppt", "pack", unpackedDir, "--out", repackedPath]);
    assert.equal(packed.exitCode, 0, packed.stderr);
    const repackedValidate = runJson(["ppt", "validate", repackedPath, "--strict"]);
    assert.equal(repackedValidate.exitCode, 0, repackedValidate.stderr);
    assert.equal(repackedValidate.payload.data.valid, true);
    const repackedInspect = runJson(["ppt", "inspect", repackedPath]);
    assert.match(repackedInspect.payload.data.markdown, /Updated Executive Title/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("ppt validate detects OOXML and PowerPoint corruption traps, and ppt theme mends autoZero", async () => {
  const dir = await mkdtemp(join(tmpdir(), "engineer-cli-ppt-corrupt-"));
  try {
    const specPath = join(dir, "base.json");
    const baseDeck = join(dir, "base.pptx");
    await writeFile(
      specPath,
      JSON.stringify({
        title: "Validation Fixture",
        slides: [
          {
            type: "chart",
            title: "Stacked Revenue",
            chartType: "col",
            barGrouping: "stacked",
            categories: ["A", "B"],
            series: [{ name: "S1", values: [10, 20] }],
          },
          {
            type: "bullets",
            title: "Slide Two",
            items: ["TODO: replace placeholder text"],
          },
        ],
      }),
      "utf8",
    );
    const built = runJson(["ppt", "build", "--input", specPath, "--out", baseDeck]);
    assert.equal(built.exitCode, 0, built.stderr);
    // Placeholder text produces a warning (not a fatal error)
    assert.ok(
      built.payload.data.validation.warnings.some((w) => w.code === "PPT_PLACEHOLDER_TEXT"),
    );

    // Mutate the archive to inject multiple real PowerPoint traps
    const zip = await JSZip.loadAsync(await readFile(baseDeck));
    const slide2 = await zip.file("ppt/slides/slide2.xml").async("string");
    zip.file(
      "ppt/slides/slide2.xml",
      slide2
        .replace(/<a:srgbClr val="[0-9A-Fa-f]{6}"\/>/, '<a:srgbClr val="bg2"/>')
        .replace("</p:spTree>", '<p:sp><p:spPr><a:ln><a:prstDash val="solid,dash"/></a:ln></p:spPr></p:sp></p:spTree>'),
    );
    const chart1 = await zip.file("ppt/charts/chart1.xml").async("string");
    zip.file(
      "ppt/charts/chart1.xml",
      chart1
        .replace('<c:crosses val="autoZero"/>', '<c:crossesAt val="autoZero"/>')
        .replace('<c:dLblPos val="ctr"/>', '<c:dLblPos val="outEnd"/>'),
    );

    const brokenDeck = join(dir, "broken.pptx");
    await writeFile(brokenDeck, await zip.generateAsync({ type: "nodebuffer" }));

    const checked = runJson(["ppt", "validate", brokenDeck]);
    assert.equal(checked.exitCode, 0, checked.stderr);
    assert.equal(checked.payload.data.valid, false);
    const codes = new Set(checked.payload.data.errors.map((e) => e.code));
    assert.ok(codes.has("PPT_INVALID_SRGB_COLOR"), `Expected PPT_INVALID_SRGB_COLOR in ${[...codes]}`);
    assert.ok(codes.has("PPT_INVALID_DASH_STYLE"), `Expected PPT_INVALID_DASH_STYLE in ${[...codes]}`);
    assert.ok(
      codes.has("PPT_STACKED_BAR_OUTEND_LABEL"),
      `Expected PPT_STACKED_BAR_OUTEND_LABEL in ${[...codes]}`,
    );

    const strictRes = runJson(["ppt", "validate", brokenDeck, "--strict"]);
    assert.equal(strictRes.exitCode, 1);
    assert.equal(strictRes.payload.status, "error");
    assert.equal(strictRes.payload.error.code, "PPT_VALIDATION_FAILED");

    // Test autoZero mending via ppt theme
    const autoZeroZip = await JSZip.loadAsync(await readFile(baseDeck));
    const cleanChart = await autoZeroZip.file("ppt/charts/chart1.xml").async("string");
    autoZeroZip.file(
      "ppt/charts/chart1.xml",
      cleanChart.replace(/<c:crosses val="autoZero"\s*\/>/, '<c:crossesAt val="autoZero"/>'),
    );
    const autoZeroDeck = join(dir, "autozero.pptx");
    await writeFile(autoZeroDeck, await autoZeroZip.generateAsync({ type: "nodebuffer" }));
    const beforeMend = runJson(["ppt", "validate", autoZeroDeck]);
    assert.ok(
      beforeMend.payload.data.errors.some((e) => e.code === "PPT_CHART_AUTOZERO_CROSSES_AT"),
    );

    const mended = runJson(["ppt", "theme", autoZeroDeck, "--preset", "forest-moss"]);
    assert.equal(mended.exitCode, 0, mended.stderr);
    assert.equal(mended.payload.data.mendedAutoZeroCount, 1);

    const afterMend = runJson(["ppt", "validate", autoZeroDeck, "--strict"]);
    assert.equal(afterMend.exitCode, 0, afterMend.stderr);
    assert.equal(afterMend.payload.data.valid, true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("ppt build rejects invalid hex color with '#' and ppt unpack blocks Zip Slip", async () => {
  const dir = await mkdtemp(join(tmpdir(), "engineer-cli-ppt-safety-"));
  try {
    const badSpecPath = join(dir, "bad.json");
    await writeFile(
      badSpecPath,
      JSON.stringify({
        title: "Bad Color",
        theme: { name: "Bad", colors: { accent1: "#FF0000" } },
        slides: [{ type: "cover", title: "Hello" }],
      }),
      "utf8",
    );
    const badBuild = runJson([
      "ppt",
      "build",
      "--input",
      badSpecPath,
      "--out",
      join(dir, "never.pptx"),
    ]);
    assert.equal(badBuild.exitCode, 2);
    assert.equal(badBuild.payload.status, "error");
    assert.equal(badBuild.payload.error.code, "PPT_SPEC_INVALID");

    // Zip Slip archive: craft a genuine "../escaped.txt" entry name in ZIP headers
    // (JSZip normalizes "../" on write, so patch equal-length "xx/" -> "../" in buffer).
    const evilZip = new JSZip();
    evilZip.file("xx/escaped.txt", "boom");
    const rawZipBuf = await evilZip.generateAsync({ type: "nodebuffer" });
    const patchedStr = rawZipBuf.toString("latin1").replaceAll("xx/escaped.txt", "../escaped.txt");
    const evilPath = join(dir, "evil.pptx");
    await writeFile(evilPath, Buffer.from(patchedStr, "latin1"));

    const unpackRes = runJson([
      "ppt",
      "unpack",
      evilPath,
      "--out-dir",
      join(dir, "target"),
    ]);
    assert.equal(unpackRes.exitCode, 2);
    assert.equal(unpackRes.payload.status, "error");
    assert.equal(unpackRes.payload.error.code, "PPT_PACKAGE_FAILED");
    assert.match(unpackRes.payload.error.message, /traversal/i);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("fixed layouts preserve slots, paginate, shrink and export native charts on the real CLI", async t => {
  const dir = await mkdtemp(join(tmpdir(), "ppt-fixed-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const input = join(dir, "input.json");
  const output = join(dir, "out.pptx");
  await writeFile(join(dir, "logo.png"), TINY_PNG);
  const items = Array.from({ length: 4 }, (_, i) => ({ title: "方向" + i, body: "正文" + i }));
  const lines = Array.from({ length: 12 }, (_, i) => `记录${i}：研发 & 构建 CI`);
  const slides = [
    { layout_id: "cover", title: "项目汇报", subtitle: "迭代进展" },
    { layout_id: "agenda", title: "目录", items: ["目标", "计划"] },
    { layout_id: "section", title: "背景" },
    { layout_id: "comparison", title: "比较", items: items.slice(0, 2) },
    { layout_id: "cards", title: "三列", items: items.slice(0, 3) },
    { layout_id: "cards", title: "四宫格", items },
    { layout_id: "metrics", title: "指标", items: [{ title: "99.9%", body: "成功率" }] },
    { layout_id: "timeline", title: "时间轴", items },
    { layout_id: "image-text", title: "示意图", path: "logo.png", items: ["说明"] },
    { layout_id: "bullets", title: "项".repeat(28), items: lines, notes: "仅在首页" },
    { layout_id: "chart", title: "构建", chartType: "col", categories: ["甲", "乙"],
      series: [{ name: "次数", values: [1, 2] }, { name: "目标", values: [3, 4] }] },
    { layout_id: "closing", title: "下一步" },
  ];
  await writeFile(input, JSON.stringify({ title: "周报", theme: "teal-trust", slides }));
  const built = runJson(["ppt", "build", "--input", input, "--out", output]);
  assert.equal(built.exitCode, 0, JSON.stringify(built.payload.error));
  const { layoutReport, validation, slideCount, theme } = built.payload.data;
  assert.equal(theme.id, "teal-trust");
  assert.equal(validation.warningCount, 0);
  assert.equal(slideCount, 14);
  assert.equal(layoutReport.slidesSplit, 2);
  assert.ok(layoutReport.fontReduced > 0);
  assert.deepEqual(layoutReport.pages.slice(4, 6).map(p => p.layout), ["cards-grid-3", "cards-grid-4"]);
  const read = runJson(["ppt", "inspect", output]).payload.data.slides;
  assert.deepEqual(read.flatMap(p => p.texts).filter(x => x.startsWith("记录")), lines);
  assert.equal(read.filter(p => p.notes?.includes("仅在首页")).length, 1);
  assert.equal(read[8].images.length, 1);
  assert.deepEqual(read[12].charts[0].categories, ["甲", "乙"]);
});

test("fixed mode rejects unsafe input and legacy ambiguous fields without overwriting output", async t => {
  const dir = await mkdtemp(join(tmpdir(), "ppt-invalid-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const input = join(dir, "deck.json");
  const out = join(dir, "existing.pptx");
  await writeFile(out, "original");
  for (const slide of [
    { layout_id: "cover", title: "A", x: 3 },
    { layout_id: "bullets", title: "A", items: ["W".repeat(96)] },
    { layout_id: "chart", title: "A", chartType: "line", categories: ["Q1", "Q2"],
      series: [{ name: "CI", values: [1] }] },
    { type: "image", title: "A", layout: "full", image: { path: "demo.png" }, items: ["lost"] },
    { type: "bullets", title: "A", items: ["A"], callout: { text: "B", items: ["C"] } },
  ]) {
    await writeFile(input, JSON.stringify({ title: "A", slides: [slide] }));
    const res = runJson(["ppt", "build", "--input", input, "--out", out]);
    assert.equal(res.exitCode, 2);
    assert.equal(res.payload.error.code, "PPT_SPEC_INVALID");
    assert.match(res.payload.error.message, /slides\.0/);
    assert.equal(await readFile(out, "utf8"), "original");
  }
});

test("long cards switch to rows or split without losing duplicate content and original field paths", async () => {
  const { planStandard } = await import("../dist/runtime/ppt/standard/plan.js");
  const cards = n => ({ layout_id: "cards", title: "方案",
    items: Array.from({ length: 4 }, () => ({ title: "相同标题", body: "中".repeat(n) })) });
  const input = { title: "分析", slides: [cards(85), cards(120)] };
  const { report, deck } = planStandard(input);
  assert.equal(report.pages[0].layout, "cards-rows-4");
  assert.ok(report.slidesSplit > 0);
  const body = deck.slides.flatMap(s => s.elements)
    .filter(e => e.kind === "text" && e.text.startsWith("中")).map(e => e.text);
  assert.deepEqual(body, input.slides.flatMap(s => s.items.map(i => i.body)));
  input.slides.push({ layout_id: "chart", title: "趋势", chartType: "line",
    categories: ["Q1", "Q2"], series: [{ name: "构建", values: [42] }] });
  assert.throws(() => planStandard(input), /slides\.2\.series\.0\.values/);
});

test("standard pagination balances feasible pages and retains order, notes and numbering", async () => {
  const { planStandard } = await import("../dist/runtime/ppt/standard/plan.js");
  for (const [id, count, expected] of [
    ["cards", 5, [3, 2]], ["cards", 9, [3, 3, 3]], ["metrics", 4, [2, 2]],
    ["bullets", 7, [4, 3]], ["agenda", 7, [4, 3]], ["timeline", 6, [3, 3]],
  ]) {
    const labels = Array.from({ length: count }, (_, i) => "第" + (i + 1) + "项");
    const list = id === "bullets" || id === "agenda";
    const items = list ? labels : labels.map(title => ({ title, body: "正文" }));
    const slide = { layout_id: id, title: "计划", notes: "仅一次", items };
    const { deck, report } = planStandard({ title: "计划", slides: [slide] });
    assert.deepEqual(report.pages.map(p => p.itemCount), expected, id);
    assert.equal(report.slidesSplit, expected.length - 1);
    assert.deepEqual(deck.slides.filter(s => s.notes).map(s => s.notes), ["仅一次"]);
    const texts = deck.slides.flatMap(s => s.elements).filter(e => e.kind === "text").map(e => e.text);
    assert.deepEqual(texts.filter(s => s.startsWith("第")), labels);
    if (list) assert.deepEqual(texts.filter(s => /^\d+$/.test(s)),
      labels.map((_, i) => String(i + 1).padStart(2, "0")));
  }
});

test("peer text sizes align without reducing the title or leaking into the next page", async () => {
  const { planStandard } = await import("../dist/runtime/ppt/standard/plan.js");
  const cards = n => ({ layout_id: "cards", title: "方案",
    items: Array.from({ length: 4 }, (_, i) => ({ title: "卡片", body: "中".repeat(i ? 5 : n) })) });
  const { deck, report } = planStandard({ title: "周报", slides: [cards(60), cards(5)] });
  const sizes = (i, prefix) => deck.slides[i].elements
    .filter(e => e.kind === "text" && e.text.startsWith(prefix)).map(e => e.fontSize);
  assert.deepEqual(sizes(0, "中"), [16, 16, 16, 16]);
  assert.deepEqual(sizes(0, "卡片"), [22, 22, 22, 22]);
  assert.deepEqual(sizes(1, "中"), [18, 18, 18, 18]);
  assert.equal(report.fontReduced, 4);

  const long = planStandard({ title: "周报", slides: [cards(120)] });
  assert.deepEqual(long.report.pages.map(p => p.itemCount), [2, 2]);
});

test("template build uses real layout relationships, preserves branding and excludes original slides", async t => {
  const { createRequire } = await import("node:module");
  const Pptx = createRequire(import.meta.url)("pptxgenjs");
  const dir = await mkdtemp(join(tmpdir(), "ppt-brand-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const input = join(dir, "deck.json");
  const out = join(dir, "out.pptx");
  const source = new Pptx();
  source.layout = "LAYOUT_WIDE";
  for (const title of ["封面", "正文"]) {
    source.defineSlideMaster({
      title, background: { color: title === "封面" ? "192B49" : "FFFFFF" },
      objects: [
        { image: { data: "data:image/png;base64," + TINY_PNG.toString("base64"), x: 12, y: 0.6, w: 0.2, h: 0.2 } },
        { text: { text: "BRAND FOOTER", options: { x: 1, y: 7, w: 4, h: 0.2 } } },
      ],
    });
  }
  const original = source.addSlide({ masterName: "封面" });
  original.addText("OLD CUSTOMER CONTENT");
  original.addNotes("PRIVATE NOTES");
  const zip = await JSZip.loadAsync(await source.write({ outputType: "nodebuffer" }));
  const theme = "ppt/theme/theme1.xml";
  zip.file(theme, (await zip.file(theme).async("string"))
    .replace(/<a:accent1>.*?<\/a:accent1>/, '<a:accent1><a:srgbClr val="125D53"/></a:accent1>')
    .replace(/script="Hans" typeface="[^"]+"/g, 'script="Hans" typeface="Brand Sans"'));
  const slides = [
    { layout_id: "cover", title: "项目汇报" },
    { layout_id: "cards", title: "进展", items: [{ title: "确认", body: "完成" }] },
    { layout_id: "chart", title: "趋势", chartType: "col", categories: ["Q1", "Q2"],
      series: [{ name: "CI", values: [1, 2] }] },
  ];
  await writeFile(input, JSON.stringify({ title: "汇报", slides }));
  const build = (path, target = out, extra = []) =>
    runJson(["ppt", "build", "--template", path, "--input", input, "--out", target, ...extra]);
  for (const ext of ["pptx", "potx"]) {
    if (ext === "potx") {
      const key = "[Content_Types].xml";
      zip.file(key, (await zip.file(key).async("string"))
        .replace("presentationml.presentation.main", "presentationml.template.main"));
    }
    const path = join(dir, "brand." + ext);
    const bytes = await zip.generateAsync({ type: "nodebuffer" });
    await writeFile(path, bytes);
    const built = build(path);
    assert.equal(built.exitCode, 0, JSON.stringify(built.payload.error));
    const { templateReport, validation, theme: applied } = built.payload.data;
    assert.deepEqual(templateReport.layouts, ["封面", "正文", "正文"]);
    assert.ok(templateReport.images > 0);
    assert.deepEqual(templateReport.reviewPages, [2, 3]);
    assert.equal(applied.bodyFontFace, "Brand Sans");
    assert.equal(validation.valid, true);
    const result = await JSZip.loadAsync(await readFile(out));
    const xml = name => result.file(name).async("string");
    assert.match(await xml("[Content_Types].xml"), /presentationml\.presentation\.main/);
    assert.match(await xml("ppt/slideLayouts/slideLayout1.xml"), /192B49/);
    assert.match(await xml("ppt/slideLayouts/slideLayout2.xml"), /BRAND FOOTER/);
    assert.match(await xml("ppt/slides/_rels/slide2.xml.rels"), /slideLayout2.xml/);
    assert.match(await xml("ppt/slides/slide2.xml"), /125D53/);
    assert.match(await xml("ppt/slides/slide2.xml"), /Brand Sans/);
    assert.doesNotMatch(await xml("ppt/slides/slide1.xml"), /<p:bg>/);
    assert.deepEqual(await result.file("ppt/media/brand-1.png").async("nodebuffer"), TINY_PNG);
    for (const part of Object.keys(result.files).filter(n => n.endsWith(".xml"))) {
      assert.doesNotMatch(await xml(part), /OLD CUSTOMER CONTENT|PRIVATE NOTES/);
    }
    assert.equal(build(path, path).payload.error.code, "PPT_TEMPLATE_INVALID");
    assert.deepEqual(await readFile(path), bytes);
    assert.equal(build(path, out, ["--theme", "teal-trust"]).payload.error.code, "PPT_TEMPLATE_INVALID");
  }

  const invalid = join(dir, "invalid.pptx");
  const key = "ppt/slideLayouts/_rels/slideLayout2.xml.rels";
  zip.file(key, (await zip.file(key).async("string")).replace('Target="../media/', 'TargetMode="External" Target="../media/'));
  await writeFile(invalid, await zip.generateAsync({ type: "nodebuffer" }));
  const before = await readFile(out);
  const failure = build(invalid);
  assert.equal(failure.exitCode, 2);
  assert.match(failure.payload.error.message, /external relationship/);
  zip.file("ppt/presentation.xml", (await zip.file("ppt/presentation.xml").async("string"))
    .replace(/<p:sldSz [^>]*\/>/, '<p:sldSz cx="9144000" cy="6858000"/>'));
  await writeFile(invalid, await zip.generateAsync({ type: "nodebuffer" }));
  assert.match(build(invalid).payload.error.message, /Widescreen/);
  assert.deepEqual(await readFile(out), before);
});

test("upgraded standard layouts support table pagination, layers, matrix, rich comparison, 10 themes, and EA fonts", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "ppt-v2-std-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const input = join(dir, "deck.json");
  const out = join(dir, "deck.pptx");

  const rows = Array.from({ length: 10 }, (_, i) => [
    `module_${i + 1}`,
    `${90 + (i % 9)}%`,
    `PPT_STACKED_BAR_OUTEND_LABEL`,
  ]);

  const spec = {
    title: "Q4 平台架构升级 & 效能复盘",
    theme: "warm-terracotta",
    footer: "平台架构组 · 2026 Q4",
    slides: [
      { layout_id: "cover", tag: "Q4 REVIEW", title: "平台稳定性与架构演进", subtitle: "从单步构建到多阶段效果图工作流", meta: "平台架构组 · 2026.12" },
      {
        layout_id: "bullets",
        title: "长标识符与结构化要点均可稳定排版",
        subtitle: "验证下划线标识符自动换行与双层条目",
        items: [
          { heading: "关键校验标识", detail: "自动拦截 PPT_STACKED_BAR_OUTEND_LABEL 等陷阱" },
          "支持单行纯文本与对象条目混排",
        ],
        source: "数据来源：nightly CI 回归日志",
      },
      {
        layout_id: "comparison",
        title: "旧流程与新工作流对比",
        items: [
          { title: "单步盲生成", items: ["缺大纲确认", "无法先看风格效果图"] },
          { title: "5 阶段效果图工作流", items: ["先拍板大纲与节奏", "先选风格样张再量产", "按页局部精修"] },
        ],
      },
      {
        layout_id: "metrics",
        title: "核心交付指标",
        items: [
          { title: "99.96%", body: "核心服务可用性", detail: "季度零 P0 事故", accent: true },
          { title: "-62%", body: "CI P95 耗时", detail: "较 Q3 缩短 17 分钟" },
        ],
      },
      {
        layout_id: "layers",
        title: "四层解耦架构设计",
        items: [
          { title: "接入层", modules: ["CLI 终端", "桌面工作台", "TRAE Skill"] },
          { title: "编排层", modules: ["大纲策展", "风格样张", "DP 分页"] },
          { title: "存储层", body: "纯本地文件与只读检查，零外网强依赖" },
        ],
      },
      {
        layout_id: "matrix",
        title: "Q1 优先级四象限",
        xAxis: "复杂度",
        yAxis: "收益",
        items: [
          { badge: "P0", title: "速赢项", body: "上线风格样张与交互预览" },
          { badge: "P1", title: "战略项", body: "企业母版探查与全量推广" },
          { badge: "P2", title: "常规项", body: "补充行业场景大纲蓝图" },
          { badge: "暂缓", title: "低优项", body: "老旧 4:3 兼容" },
        ],
      },
      {
        layout_id: "table",
        title: "各模块覆盖率明细",
        headers: ["模块", "覆盖率", "校验项"],
        rows,
        columnWidths: [2, 1, 3],
        source: "数据来源：main 分支全量单测",
      },
      {
        layout_id: "chart",
        title: "季度发布频次持续攀升",
        chartType: "col",
        categories: ["2026 Q1", "2026 Q2", "2026 Q3", "2026 Q4"],
        series: [
          { name: "核心服务集群", values: [18, 24, 35, 52] },
          { name: "前端桌面端", values: [26, 31, 44, 68] },
        ],
        commentary: ["Q3 引入自动门禁后增速明显", "Q4 失败率同步下降"],
        source: "统计口径：生产主干",
      },
      { layout_id: "closing", title: "下一步行动", subtitle: "本周完成试点团队推广", meta: "tools@example.com" },
    ],
  };

  await writeFile(input, JSON.stringify(spec), "utf8");
  const built = runJson(["ppt", "build", "--input", input, "--out", out]);
  assert.equal(built.exitCode, 0, JSON.stringify(built.payload.error));
  assert.equal(built.payload.data.theme.id, "warm-terracotta");
  // 9 input slides; 10-row table splits into 2 pages (5 + 5) -> 10 slides total
  assert.equal(built.payload.data.slideCount, 10);
  assert.equal(built.payload.data.layoutReport.slidesSplit, 1);
  assert.equal(built.payload.data.validation.valid, true);
  assert.equal(built.payload.data.validation.warningCount, 0);

  // Verify East Asian theme fonts were injected into theme1.xml
  const zip = await JSZip.loadAsync(await readFile(out));
  const themeXml = await zip.file("ppt/theme/theme1.xml").async("string");
  assert.match(themeXml, /<a:ea typeface="Microsoft YaHei"\/>/);
  assert.match(themeXml, /script="Hans" typeface="Microsoft YaHei"/);

  // Verify --shapes inspection and repeated table headers on both split pages
  const inspected = runJson(["ppt", "inspect", out, "--shapes"]);
  assert.equal(inspected.exitCode, 0, inspected.stderr);
  assert.equal(inspected.payload.data.theme.majorEaFont, "Microsoft YaHei");
  assert.ok(Array.isArray(inspected.payload.data.slides[0].shapes));
  assert.ok(inspected.payload.data.slides[0].shapes.length > 0);
  assert.deepEqual(inspected.payload.data.slides[6].tables[0][0], ["模块", "覆盖率", "校验项"]);
  assert.deepEqual(inspected.payload.data.slides[7].tables[0][0], ["模块", "覆盖率", "校验项"]);
  assert.equal(inspected.payload.data.slides[6].tables[0].length, 6); // header + 5 rows
  assert.equal(inspected.payload.data.slides[7].tables[0].length, 6); // header + 5 rows
});

test("ppt mockup and ppt preview produce self-contained offline HTML/SVG boards", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "ppt-preview-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const input = join(dir, "sample.json");
  const mockupOut = join(dir, "style-board.html");
  const previewOut = join(dir, "preview.html");

  const spec = {
    title: "研发提效 <2026> & 复盘",
    theme: "teal-trust",
    slides: [
      { layout_id: "cover", title: "研发提效 <2026>", subtitle: "风格样张与全稿预览测试" },
      { layout_id: "layers", title: "平台分层架构", items: [{ title: "应用层", modules: ["CLI", "桌面端"] }, { title: "引擎层", body: "纯 TS 原生构建" }] },
      { layout_id: "chart", title: "季度吞吐增长", chartType: "col", categories: ["2026 Q1", "2026 Q2"], series: [{ name: "发布数", values: [20, 45] }], commentary: ["Q2 翻倍增长"] },
      { layout_id: "table", title: "任务清单", headers: ["事项", "状态"], rows: [["样张预览", "完成"], ["母版探查", "完成"]] },
    ],
  };
  await writeFile(input, JSON.stringify(spec), "utf8");

  const mockup = runJson([
    "ppt", "mockup",
    "--input", input,
    "--out", mockupOut,
    "--themes", "midnight-executive,teal-trust,coral-energy",
  ]);
  assert.equal(mockup.exitCode, 0, JSON.stringify(mockup.payload.error));
  assert.equal(mockup.payload.data.directions.length, 3);
  assert.deepEqual(mockup.payload.data.sampleSlides, [1, 2, 3]);
  const mockupHtml = await readFile(mockupOut, "utf8");
  assert.match(mockupHtml, /\\u003csvg /);
  assert.match(mockupHtml, /midnight-executive/);
  assert.match(mockupHtml, /coral-energy/);
  assert.doesNotMatch(mockupHtml, /<2026>/);

  const preview = runJson(["ppt", "preview", "--input", input, "--out", previewOut]);
  assert.equal(preview.exitCode, 0, JSON.stringify(preview.payload.error));
  assert.equal(preview.payload.data.slideCount, 4);
  const previewHtml = await readFile(previewOut, "utf8");
  assert.match(previewHtml, /总览网格/);
  assert.match(previewHtml, /\\u003csvg /);
});

test("ppt template-inspect summarizes corporate templates and template build tolerates harmless master rels", async (t) => {
  const { createRequire } = await import("node:module");
  const Pptx = createRequire(import.meta.url)("pptxgenjs");
  const dir = await mkdtemp(join(tmpdir(), "ppt-tpl-inspect-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const source = new Pptx();
  source.layout = "LAYOUT_WIDE";
  source.defineSlideMaster({
    title: "企业封面",
    background: { color: "102542" },
    objects: [{ text: { text: "ACME CORP", options: { x: 1, y: 6.9, w: 3, h: 0.3 } } }],
  });
  source.defineSlideMaster({
    title: "深色正文",
    background: { color: "1B263B" },
  });
  const zip = await JSZip.loadAsync(await source.write({ outputType: "nodebuffer" }));
  // Inject a harmless external hyperlink & tags relationship into slideMaster1.xml.rels
  const relsKey = "ppt/slideMasters/_rels/slideMaster1.xml.rels";
  const relsXml = await zip.file(relsKey).async("string");
  zip.file(
    relsKey,
    relsXml.replace(
      "</Relationships>",
      '<Relationship Id="rId98" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.com" TargetMode="External"/>' +
      '<Relationship Id="rId99" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/tags" Target="../tags/tag1.xml"/></Relationships>',
    ),
  );
  const tplPath = join(dir, "corp.pptx");
  await writeFile(tplPath, await zip.generateAsync({ type: "nodebuffer" }));

  const inspected = runJson(["ppt", "template-inspect", tplPath]);
  assert.equal(inspected.exitCode, 0, JSON.stringify(inspected.payload.error));
  assert.equal(inspected.payload.data.slideSize.isWidescreen1333, true);
  assert.ok(inspected.payload.data.layouts.length >= 2);
  assert.ok(inspected.payload.data.recommendedMappings.cover);

  // Build using template with harmless master rels + dark content background
  const specPath = join(dir, "deck.json");
  const outPath = join(dir, "corp-out.pptx");
  await writeFile(
    specPath,
    JSON.stringify({
      title: "企业汇报",
      slides: [
        { layout_id: "cover", title: "年度总结" },
        { layout_id: "bullets", title: "核心进展", items: ["完成架构升级", "完成模板适配"] },
      ],
    }),
    "utf8",
  );
  const built = runJson(["ppt", "build", "--template", tplPath, "--input", specPath, "--out", outPath]);
  assert.equal(built.exitCode, 0, JSON.stringify(built.payload.error));
  assert.equal(built.payload.data.validation.valid, true);

  // Mockup with --template should also work cleanly
  const tplMockup = join(dir, "tpl-board.html");
  const mocked = runJson(["ppt", "mockup", "--input", specPath, "--template", tplPath, "--out", tplMockup]);
  assert.equal(mocked.exitCode, 0, JSON.stringify(mocked.payload.error));
  assert.equal(mocked.payload.data.directions[0].label, "企业模板适配");
});

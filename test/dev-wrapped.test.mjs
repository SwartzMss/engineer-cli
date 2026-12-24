import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { extraHeroes } from "../skills/dev-wrapped/scripts/lib/casts.mjs";
import { MARVEL_HEROES, matchCharacter } from "../skills/dev-wrapped/scripts/lib/character.mjs";
import { getEmblemInnerSvg } from "../skills/dev-wrapped/scripts/lib/emblems.mjs";

const skillRoot = fileURLToPath(new URL("../skills/dev-wrapped/", import.meta.url));
const collectGitScript = join(skillRoot, "scripts", "collect-git.mjs");
const collectGitLabScript = join(skillRoot, "scripts", "collect-gitlab.mjs");
const aggregateScript = join(skillRoot, "scripts", "aggregate-recap.mjs");
const renderScript = join(skillRoot, "scripts", "render-card.mjs");
const sampleIssuesPath = join(skillRoot, "assets", "sample-issue-provider.json");
const samplePackPath = join(skillRoot, "assets", "sample-persona-pack.json");

function runNodeAsync(scriptPath, args, env = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(process.execPath, [scriptPath, ...args], {
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", rejectPromise);
    child.on("close", (status) => {
      resolvePromise({ status, stdout, stderr });
    });
  });
}

function runGit(cwd, args, env = {}) {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
  assert.equal(result.error, undefined, result.error?.message);
  assert.equal(result.status, 0, `git ${args.join(" ")} failed: ${result.stderr}`);
  return result.stdout.trim();
}

test("dev-wrapped end-to-end: git + mock gitlab + issue scaffold -> recap, cards, XSS & strict safe stripping", async () => {
  const workDir = await mkdtemp(join(tmpdir(), "engineer-cli-dev-wrapped-"));
  const repoDir = join(workDir, "secret-tbox-core");
  const outDir = join(workDir, "out");
  let server;

  try {
    // 1. Create a real temporary Git repository with noise files, late-night commit, Friday PM commit, and XSS subject
    await mkdir(repoDir, { recursive: true });
    runGit(repoDir, ["init"]);
    runGit(repoDir, ["config", "user.name", "Alice Dev"]);
    runGit(repoDir, ["config", "user.email", "alice@company.internal"]);

    await writeFile(join(repoDir, "engine.ts"), "export const a = 1;\nexport const b = 2;\n", "utf8");
    await writeFile(join(repoDir, "package-lock.json"), `${"x\n".repeat(500)}`, "utf8");
    runGit(repoDir, ["add", "."]);
    runGit(repoDir, ["commit", "-m", "feat: init core engine"], {
      GIT_AUTHOR_DATE: "2026-08-05T10:15:00+08:00",
      GIT_COMMITTER_DATE: "2026-08-05T10:15:00+08:00",
    });

    await writeFile(join(repoDir, "engine.ts"), "export const a = 1;\n", "utf8");
    runGit(repoDir, ["add", "engine.ts"]);
    runGit(
      repoDir,
      ["commit", "-m", "fix: TICKET-1042 </script><img src=x onerror=alert(1)> $$ $&"],
      {
        GIT_AUTHOR_DATE: "2026-08-14T23:42:00+08:00", // Friday night 23:42 local time
        GIT_COMMITTER_DATE: "2026-08-14T23:42:00+08:00",
      },
    );

    const gitSourcePath = join(outDir, "source-git.json");
    const gitRes = await runNodeAsync(collectGitScript, [
      "--repo", repoDir,
      "--since", "2026-01-01",
      "--until", "2026-12-31",
      "--out", gitSourcePath,
    ]);
    assert.equal(gitRes.status, 0, gitRes.stderr);

    const gitSource = JSON.parse(await readFile(gitSourcePath, "utf8"));
    assert.equal(gitSource.sourceType, "git");
    assert.equal(gitSource.commits.length, 2);
    // Lockfile 500 lines must be excluded from additions and tracked in filteredNoiseFiles
    assert.equal(gitSource.commits[0].additions, 2);
    assert.equal(gitSource.commits[0].filteredNoiseFiles, 1);
    // Local timezone hour must remain 23 (not converted to UTC 15)
    assert.equal(gitSource.commits[1].localHour, 23);
    assert.equal(gitSource.commits[1].localWeekday, 5);

    // 2. Spin up a local mock GitLab v4 API server (read-only GET)
    const secretToken = "glpat-super-secret-do-not-leak-999";
    server = createServer((req, res) => {
      if (req.headers["private-token"] !== secretToken) {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ message: "401 Unauthorized" }));
        return;
      }
      const url = new URL(req.url, "http://127.0.0.1");
      res.setHeader("content-type", "application/json");
      if (url.pathname === "/api/v4/user") {
        res.end(JSON.stringify({ id: 7, username: "alice", name: "Alice Dev", email: "alice@company.internal" }));
      } else if (url.pathname === "/api/v4/merge_requests" && url.searchParams.get("reviewer_username")) {
        res.end(
          JSON.stringify([
            {
              id: 502,
              iid: 88,
              project_id: 99,
              title: "Refactor CAN bus parser",
              state: "merged",
              created_at: "2026-09-01T09:00:00Z",
              updated_at: "2026-09-02T12:00:00Z",
              merged_at: "2026-09-02T12:00:00Z",
              author: { username: "bob_partner", name: "Bob Zhang" },
              references: { full: "vehicle/can-parser!88" },
            },
          ]),
        );
      } else if (url.pathname === "/api/v4/merge_requests") {
        res.end(
          JSON.stringify([
            {
              id: 501,
              iid: 42,
              project_id: 99,
              title: "Fix heartbeat timeout in secret-tbox-core",
              state: "merged",
              created_at: "2026-08-10T09:00:00Z",
              updated_at: "2026-08-14T15:00:00Z",
              merged_at: "2026-08-14T15:00:00Z",
              user_notes_count: 12,
              labels: ["bug", "P1"],
              reviewers: [{ username: "bob_partner", name: "Bob Zhang" }],
              author: { username: "alice", name: "Alice Dev" },
              references: { full: "vehicle/secret-tbox-core!42" },
            },
          ]),
        );
      } else if (url.pathname.endsWith("/approvals")) {
        res.end(JSON.stringify({ approved_by: [{ user: { username: "bob_partner", name: "Bob Zhang" } }] }));
      } else if (url.pathname.endsWith("/notes")) {
        res.end(
          JSON.stringify([
            { system: false, author: { username: "bob_partner", name: "Bob Zhang" }, body: "LGTM!" },
            { system: false, author: { username: "alice", name: "Alice Dev" }, body: "Thanks" },
          ]),
        );
      } else if (url.pathname === "/api/v4/issues") {
        res.end(
          JSON.stringify([
            {
              id: 801,
              iid: 19,
              title: "Memory spike during OTA",
              state: "closed",
              created_at: "2026-07-01T08:00:00Z",
              updated_at: "2026-07-04T18:00:00Z",
              closed_at: "2026-07-04T18:00:00Z",
              user_notes_count: 7,
              labels: ["bug", "high"],
              author: { username: "qa_lin", name: "QA Lin" },
              assignees: [{ username: "alice", name: "Alice Dev" }],
              references: { full: "vehicle/secret-tbox-core#19" },
            },
          ]),
        );
      } else {
        res.writeHead(404);
        res.end(JSON.stringify({ message: "Not Found" }));
      }
    });

    await new Promise((resolvePromise) => server.listen(0, "127.0.0.1", resolvePromise));
    const { port } = server.address();

    const gitlabSourcePath = join(outDir, "source-gitlab.json");
    const glRes = await runNodeAsync(
      collectGitLabScript,
      [
        "--base-url", `http://127.0.0.1:${port}`,
        "--since", "2026-01-01",
        "--until", "2026-12-31",
        "--out", gitlabSourcePath,
      ],
      { GITLAB_TOKEN: secretToken },
    );
    assert.equal(glRes.status, 0, glRes.stderr);

    const gitlabRawText = await readFile(gitlabSourcePath, "utf8");
    assert.equal(gitlabRawText.includes(secretToken), false, "GitLab token must never appear in output JSON");
    const gitlabSource = JSON.parse(gitlabRawText);
    assert.equal(gitlabSource.mergeRequests.length, 1);
    assert.equal(gitlabSource.reviewedMergeRequests.length, 1);
    assert.equal(gitlabSource.issues.length, 1);

    // 3. Aggregate Git + GitLab + sample external issue provider
    const recapPath = join(outDir, "recap.json");
    const receiptPath = join(outDir, "receipt.txt");
    const perfPath = join(outDir, "perf.md");
    const aggRes = await runNodeAsync(aggregateScript, [
      "--input", gitSourcePath,
      "--input", gitlabSourcePath,
      "--input", sampleIssuesPath,
      "--period-label", "2026 年度代码记忆",
      "--out", recapPath,
      "--receipt-out", receiptPath,
      "--perf-out", perfPath,
    ]);
    assert.equal(aggRes.status, 0, aggRes.stderr);

    const recap = JSON.parse(await readFile(recapPath, "utf8"));
    assert.equal(recap.summary.totalCommits, 2);
    assert.equal(recap.summary.mrsMerged, 1);
    assert.equal(recap.summary.reviewsGiven, 1);
    assert.equal(recap.summary.issuesResolved, 3);
    assert.equal(recap.summary.highSeverityIssuesResolved, 3);
    assert.equal(recap.bossFight.hasIssueData, true);
    assert.equal(recap.bossFight.key, "TICKET-1042");
    // Cross-linked commit from git subject containing "TICKET-1042"
    assert.ok(recap.bossFight.linkedCommits >= 2);
    assert.equal(recap.collaboration.hasCollabData, true);
    assert.ok(recap.collaboration.topPartners.some((p) => p.name === "Bob Zhang"));

    const perfMd = await readFile(perfPath, "utf8");
    assert.match(perfMd, /重点疑难问题攻关清单/);
    assert.match(perfMd, /TICKET-1042/);

    // 4. Render interactive HTML & all 3 static SVG themes with narrative override + XSS check
    const narrativePath = join(outDir, "narrative.json");
    await writeFile(
      narrativePath,
      JSON.stringify({
        personaTitle: "暗夜排雷手",
        oneLiner: "替 secret-tbox-core 扛下最难的深夜故障。",
        safeOneLiner: "替核心工程扛下最难的深夜故障。",
        closingWish: "愿 2027 零故障。",
      }),
      "utf8",
    );

    const personalHtmlPath = join(outDir, "personal.html");
    const renderPersonal = await runNodeAsync(renderScript, [
      "--recap", recapPath,
      "--narrative", narrativePath,
      "--theme", "cyber",
      "--html-out", personalHtmlPath,
    ]);
    assert.equal(renderPersonal.status, 0, renderPersonal.stderr);

    const personalHtml = await readFile(personalHtmlPath, "utf8");
    assert.match(personalHtml, /暗夜排雷手/);
    // Raw </script> inside commit message must be safely escaped in JSON block
    assert.equal(personalHtml.includes("</script><img"), false);
    assert.ok(personalHtml.includes("\\u003c/script\\u003e"));
    // $$ $& inside commit message must survive template injection & JSON round-trip intact
    const scriptMatch = personalHtml.match(/<script id="wrapped-data" type="application\/json">([\s\S]*?)<\/script>/);
    assert.ok(scriptMatch, "Embedded wrapped-data JSON script block should exist");
    const embedded = JSON.parse(scriptMatch[1]);
    assert.equal(
      embedded.recap.commitSoul.longest.subject,
      "fix: TICKET-1042 </script><img src=x onerror=alert(1)> $$ $&",
    );

    // 5. Render strict stripped safe outputs across all 3 SVG themes
    for (const theme of ["receipt", "cyber", "rpg"]) {
      const safeHtmlPath = join(outDir, `safe-${theme}.html`);
      const safeSvgPath = join(outDir, `safe-${theme}.svg`);
      const renderSafe = await runNodeAsync(renderScript, [
        "--recap", recapPath,
        "--narrative", narrativePath,
        "--theme", theme,
        "--safe",
        "--strip-raw",
        "--html-out", safeHtmlPath,
        "--svg-out", safeSvgPath,
      ]);
      assert.equal(renderSafe.status, 0, renderSafe.stderr);

      const safeHtml = await readFile(safeHtmlPath, "utf8");
      const safeSvg = await readFile(safeSvgPath, "utf8");
      for (const secret of ["secret-tbox-core", "Bob Zhang", "TICKET-1042", "Alice Dev"]) {
        assert.equal(safeHtml.includes(secret), false, `Safe HTML (${theme}) leaked raw string: ${secret}`);
        assert.equal(safeSvg.includes(secret), false, `Safe SVG (${theme}) leaked raw string: ${secret}`);
      }
      assert.match(safeSvg, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<svg /);
      assert.match(safeSvg, /<\/svg>\n$/);
    }
  } finally {
    if (server) {
      server.closeAllConnections?.();
      await new Promise((resolvePromise) => server.close(resolvePromise));
    }
    await rm(workDir, { recursive: true, force: true });
  }
});

function makeRecapFixture(overrides = {}) {
  return {
    schemaVersion: "1.0",
    meta: {
      generatedAt: "2026-12-24T00:00:00.000Z",
      period: { since: "2026-01-01", until: "2026-12-31", label: "2026 年度代码记忆" },
      user: { displayName: "Secret Engineer", safeName: "匿名极客" },
      strictSafe: false,
      sources: [{ type: "git", label: "本地 Git 仓库", counts: { commits: 50, issues: 0 } }],
    },
    summary: {
      totalCommits: 50,
      activeDays: 20,
      reposCount: 2,
      additions: 2000,
      deletions: 600,
      netLines: 1400,
      deleteRatio: 0.3,
      mrsAuthored: 10,
      mrsMerged: 8,
      reviewsGiven: 2,
      issuesResolved: 0,
      highSeverityIssuesResolved: 0,
      noiseFilesFiltered: 0,
      ...(overrides.summary ?? {}),
    },
    rhythm: {
      archetype: "稳健日行者",
      archetypeTag: "节奏掌控者",
      peakHour: 15,
      peakHourRange: "15:00–16:00",
      timeBuckets: { morning: 10, afternoon: 28, evening: 8, lateNight: 4 },
      weekdayCounts: [0, 10, 10, 10, 10, 10, 0],
      monthlyCounts: [{ month: "2026-08", commits: 50, mrs: 8, issues: 0 }],
      heatmap: [],
      longestStreakDays: 4,
      longestStreakRange: "2026-08-01 ~ 2026-08-04",
      quietestGapDays: 3,
      quietestGapRange: "2026-08-10 ~ 2026-08-13",
      busiestDay: { date: "2026-08-03", commits: 4 },
      fridayAfternoonCommits: 1,
      lateNightCommits: 2,
      latestNightSpot: null,
      ...(overrides.rhythm ?? {}),
    },
    codeStyle: {
      avgCommitLines: 95,
      styleTag: "稳扎稳打工程派",
      topLanguages: [{ label: "TypeScript", files: 40, share: 80 }],
      commitKeywords: [
        { key: "feat", label: "feat / 新功能", count: 10 },
        { key: "fix", label: "fix / 修复", count: 8 },
      ],
      topRepos: [{ name: "secret-repo-x", safeName: "核心仓库 #1", commits: 50, additions: 2000, deletions: 600, share: 100 }],
      ...(overrides.codeStyle ?? {}),
    },
    commitSoul: { shortest: null, longest: null },
    collaboration: {
      hasCollabData: false,
      topPartners: [],
      ...(overrides.collaboration ?? {}),
    },
    bossFight: overrides.bossFight ?? null,
    rpgStats: { delivery: 78, bugHunting: 72, refactoring: 68, resilience: 75, teamwork: 70 },
    persona: {
      id: "steady-keeper",
      title: "稳健守门员",
      badge: "SR · 长期主义派",
      subtitle: "安静推进、稳步落地",
      oneLiner: "secret-repo-x 里的每一步都走得稳。",
      safeOneLiner: "核心工程里的每一步都走得稳。",
      letter: "今年在 secret-repo-x 留下了不少足迹。",
      safeLetter: "今年在核心工程留下了不少足迹。",
      closingWish: "愿 2027 一切顺利。",
    },
    achievements: [
      {
        id: "demo",
        icon: "⚡",
        title: "连续在线",
        subtitle: "心流连击",
        safeSubtitle: "心流连击",
        detail: "secret-repo-x 连续推进",
        safeDetail: "核心仓库连续推进",
        rarity: "SR",
      },
    ],
    warnings: [],
  };
}

test("marvel cast matches all 8 hero archetypes distinctly and provides valid color/mono emblems", () => {
  const cases = [
    {
      expected: "iron-man",
      recap: makeRecapFixture({
        summary: { totalCommits: 120, reposCount: 4, mrsMerged: 160, additions: 5000, deletions: 800, deleteRatio: 0.16 },
        rhythm: { lateNightCommits: 45, fridayAfternoonCommits: 1, busiestDay: { date: "2026-08-03", commits: 5 } },
        codeStyle: {
          avgCommitLines: 110,
          commitKeywords: [{ key: "feat", count: 55 }, { key: "fix", count: 15 }],
        },
      }),
    },
    {
      expected: "doctor-strange",
      recap: makeRecapFixture({
        summary: { totalCommits: 60, reposCount: 2, issuesResolved: 12, highSeverityIssuesResolved: 5 },
        codeStyle: { commitKeywords: [{ key: "fix", count: 35 }, { key: "feat", count: 5 }] },
        bossFight: { hasIssueData: true, key: "DTS-999", durationDays: 10 },
      }),
    },
    {
      expected: "captain-america",
      recap: makeRecapFixture({
        summary: { totalCommits: 70, activeDays: 60, reposCount: 2, reviewsGiven: 42 },
        rhythm: { archetype: "稳健日行者", longestStreakDays: 12, fridayAfternoonCommits: 1 },
        collaboration: {
          hasCollabData: true,
          topPartners: [
            { name: "Partner One", safeName: "搭子 A", interactions: 20 },
            { name: "Partner Two", safeName: "搭子 B", interactions: 14 },
            { name: "Partner Three", safeName: "搭子 C", interactions: 8 },
          ],
        },
      }),
    },
    {
      expected: "hulk",
      recap: makeRecapFixture({
        summary: { totalCommits: 45, additions: 1200, deletions: 4800, deleteRatio: 4.0 },
        codeStyle: {
          avgCommitLines: 240,
          commitKeywords: [{ key: "refactor", count: 22 }, { key: "perf", count: 8 }],
        },
      }),
    },
    {
      expected: "spider-man",
      recap: makeRecapFixture({
        summary: { totalCommits: 90, reposCount: 2, mrsMerged: 10, additions: 2400, deletions: 900, deleteRatio: 0.37 },
        rhythm: { fridayAfternoonCommits: 5, lateNightCommits: 2, quietestGapDays: 2 },
        codeStyle: {
          avgCommitLines: 38,
          commitKeywords: [{ key: "feat", count: 20 }, { key: "fix", count: 20 }],
        },
      }),
    },
    {
      expected: "black-widow",
      recap: makeRecapFixture({
        summary: { totalCommits: 35, reposCount: 1, mrsMerged: 6, additions: 1100, deletions: 400, deleteRatio: 0.36 },
        rhythm: { fridayAfternoonCommits: 0, lateNightCommits: 1, quietestGapDays: 3 },
        codeStyle: {
          avgCommitLines: 48,
          commitKeywords: [{ key: "feat", count: 6 }, { key: "fix", count: 6 }],
        },
      }),
    },
    {
      expected: "thor",
      recap: makeRecapFixture({
        summary: { totalCommits: 32, activeDays: 8, reposCount: 2, additions: 6800, deletions: 900, deleteRatio: 0.13 },
        rhythm: { busiestDay: { date: "2026-09-12", commits: 14 }, quietestGapDays: 18, fridayAfternoonCommits: 1 },
        codeStyle: { avgCommitLines: 260, commitKeywords: [{ key: "feat", count: 8 }] },
      }),
    },
    {
      expected: "nick-fury",
      recap: makeRecapFixture({
        summary: { totalCommits: 55, reposCount: 12, mrsMerged: 20, reviewsGiven: 6, issuesResolved: 2, highSeverityIssuesResolved: 0 },
        rhythm: { fridayAfternoonCommits: 1, lateNightCommits: 2, quietestGapDays: 3 },
        collaboration: {
          hasCollabData: true,
          topPartners: [
            { name: "Agent A", safeName: "搭子 A", interactions: 6 },
            { name: "Agent B", safeName: "搭子 B", interactions: 5 },
            { name: "Agent C", safeName: "搭子 C", interactions: 4 },
            { name: "Agent D", safeName: "搭子 D", interactions: 3 },
          ],
        },
      }),
    },
  ];

  assert.equal(MARVEL_HEROES.length, 8);
  for (const { expected, recap } of cases) {
    const matched = matchCharacter(recap, { cast: "marvel", heroes: MARVEL_HEROES });
    assert.equal(matched.id, expected, `Expected hero "${expected}", got "${matched.id}" (score ${matched.matchScore})`);
    assert.ok(matched.matchScore >= 45 && matched.matchScore <= 98);
    assert.ok(matched.runnerUp && matched.runnerUp.id !== matched.id);
    assert.ok(matched.matchReasons.length > 0);
    assert.ok(matched.safeMatchReasons.length > 0);
    assert.ok(getEmblemInnerSvg(matched.emblemId, "color").includes("<"));
    assert.ok(getEmblemInnerSvg(matched.emblemId, "mono").includes("<"));
  }
});

test("render-card supports marvel cast on legacy recap.json, custom persona packs, Base64 avatar, safe stripping, and validation", async () => {
  const workDir = await mkdtemp(join(tmpdir(), "engineer-cli-dev-wrapped-hero-"));
  try {
    // Legacy recap without `character` field
    const legacyRecap = makeRecapFixture({
      summary: { totalCommits: 60, reposCount: 2, issuesResolved: 8, highSeverityIssuesResolved: 4 },
      codeStyle: { commitKeywords: [{ key: "fix", count: 30 }] },
      bossFight: {
        hasIssueData: true,
        key: "SECRET-DTS-777",
        safeKey: "#BOSS-01",
        project: "secret-repo-x",
        safeProject: "核心仓库 #1",
        title: "Secret Bug",
        safeTitle: "年度 1 号硬骨头",
        durationDays: 9,
        summary: "SECRET-DTS-777 在 secret-repo-x 历时 9 天",
        safeSummary: "年度 1 号硬骨头在核心仓库 #1 历时 9 天",
      },
    });
    const recapPath = join(workDir, "legacy-recap.json");
    await writeFile(recapPath, JSON.stringify(legacyRecap, null, 2), "utf8");

    const avatarPath = join(workDir, "secret-local-avatar-name.svg");
    await writeFile(avatarPath, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="#10b981"/></svg>', "utf8");

    // 1. Render marvel cast + embedded avatar + strict safe stripping across all 3 themes
    for (const theme of ["rpg", "cyber", "receipt"]) {
      const htmlOut = join(workDir, `hero-${theme}.html`);
      const svgOut = join(workDir, `hero-${theme}.svg`);
      const receiptOut = join(workDir, `hero-${theme}.txt`);
      const res = await runNodeAsync(renderScript, [
        "--recap", recapPath,
        "--cast", "marvel",
        "--avatar", avatarPath,
        "--theme", theme,
        "--safe",
        "--strip-raw",
        "--html-out", htmlOut,
        "--svg-out", svgOut,
        "--receipt-out", receiptOut,
      ]);
      assert.equal(res.status, 0, res.stderr);

      const html = await readFile(htmlOut, "utf8");
      const svg = await readFile(svgOut, "utf8");
      const receipt = await readFile(receiptOut, "utf8");

      assert.match(html, /奇异博士/);
      assert.match(svg, /奇异博士/);
      assert.match(receipt, /HERO\s+: 奇异博士/);
      assert.match(html, /data:image\/svg\+xml;base64,/);
      assert.match(svg, /data:image\/svg\+xml;base64,/);

      // Must never leak raw repo, DTS key, user name, or local avatar filename
      for (const secret of ["secret-repo-x", "SECRET-DTS-777", "Secret Engineer", "secret-local-avatar-name"]) {
        assert.equal(html.includes(secret), false, `Hero safe HTML (${theme}) leaked: ${secret}`);
        assert.equal(svg.includes(secret), false, `Hero safe SVG (${theme}) leaked: ${secret}`);
      }
    }

    // 2. Render with custom JSON persona pack (Three Kingdoms sample)
    const customSvgOut = join(workDir, "custom-pack.svg");
    const customRes = await runNodeAsync(renderScript, [
      "--recap", recapPath,
      "--persona-pack", samplePackPath,
      "--theme", "rpg",
      "--svg-out", customSvgOut,
    ]);
    assert.equal(customRes.status, 0, customRes.stderr);
    const customSvg = await readFile(customSvgOut, "utf8");
    assert.match(customSvg, /诸葛亮/);

    // 3. Reject invalid avatar extension, oversized avatar, and unknown character ID
    const badExtPath = join(workDir, "not-an-image.txt");
    await writeFile(badExtPath, "hello", "utf8");
    const badExtRes = await runNodeAsync(renderScript, [
      "--recap", recapPath,
      "--cast", "marvel",
      "--avatar", badExtPath,
      "--svg-out", join(workDir, "bad1.svg"),
    ]);
    assert.notEqual(badExtRes.status, 0);
    assert.match(badExtRes.stderr, /Unsupported avatar format/);

    const hugeAvatarPath = join(workDir, "huge.png");
    await writeFile(hugeAvatarPath, Buffer.alloc(600 * 1024, 1));
    const hugeRes = await runNodeAsync(renderScript, [
      "--recap", recapPath,
      "--cast", "marvel",
      "--avatar", hugeAvatarPath,
      "--svg-out", join(workDir, "bad2.svg"),
    ]);
    assert.notEqual(hugeRes.status, 0);
    assert.match(hugeRes.stderr, /too large/);

    const unknownHeroRes = await runNodeAsync(renderScript, [
      "--recap", recapPath,
      "--cast", "marvel",
      "--character", "thanos-nope",
      "--svg-out", join(workDir, "bad3.svg"),
    ]);
    assert.notEqual(unknownHeroRes.status, 0);
    assert.match(unknownHeroRes.stderr, /Unknown character ID/);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});

test("six extra casts provide 60 distinct selectable portraits and deterministic matches", () => {
  const recap = makeRecapFixture({ summary: { totalCommits: 50, highSeverityIssuesResolved: 10, issuesResolved: 30 },
    codeStyle: { commitKeywords: [{ key: "fix", count: 50 }] } });
  const ids = new Set(MARVEL_HEROES.map(hero => hero.id));
  const art = new Set();
  assert.equal(Object.keys(extraHeroes).length, 6);
  for (const [cast, heroes] of Object.entries(extraHeroes)) {
    assert.equal(heroes.length, 10);
    for (const hero of heroes) {
      ids.add(hero.id);
      const options = { cast, forcedCharacterId: hero.id };
      const result = matchCharacter(recap, options);
      assert.equal(result.name, hero.name);
      assert.equal(matchCharacter(recap, { ...options, cast: "all" }).series, cast);
      const color = getEmblemInnerSvg(hero.id);
      art.add(color);
      assert.notEqual(color, getEmblemInnerSvg(hero.id, "mono"));
      assert.doesNotMatch(color, /undefined|NaN/);
    }
  }
  assert.equal(ids.size, 68);
  assert.equal(art.size, 60);
  assert.equal(matchCharacter(recap, { cast: "conan" }).id, "conan");
  const all = matchCharacter(recap, { cast: "all" });
  assert.deepEqual(all, matchCharacter(recap, { cast: "all" }));
  assert.equal(new Set([all.id, all.runnerUp.id, all.battle.id, all.teamwork.id]).size, 4);
  assert.throws(() => matchCharacter(recap, { cast: "conan", forcedCharacterId: "naruto" }), /Unknown character/);
});

test("cross-cast aggregation, offline renders, explicit switching and invalid cast", async () => {
  const dir = await mkdtemp(join(tmpdir(), "wrapped-casts-"));
  try {
    const path = join(dir, "recap.json");
    const agg = await runNodeAsync(aggregateScript, ["--input", sampleIssuesPath, "--out", path,
      "--cast", "all", "--character", "kakashi", "--safe"]);
    assert.equal(agg.status, 0, agg.stderr);
    const { character } = JSON.parse(await readFile(path, "utf8"));
    assert.equal(character.name, "旗木卡卡西");
    for (const theme of ["receipt", "cyber", "rpg"]) {
      const html = join(dir, "card.html");
      const svg = join(dir, "card.svg");
      const txt = join(dir, "card.txt");
      const res = await runNodeAsync(renderScript, ["--recap", path, "--theme", theme, "--safe", "--strip-raw",
        "--html-out", html, "--svg-out", svg, "--receipt-out", txt]);
      assert.equal(res.status, 0, res.stderr);
      for (const file of [html, svg, txt]) {
        const data = await readFile(file, "utf8");
        for (const role of [character, character.battle, character.teamwork]) assert.ok(data.includes(role.name), file);
      }
    }
    const args = ["--recap", path, "--receipt-out", join(dir, "card.txt"), "--cast"];
    const switched = await runNodeAsync(renderScript, [...args, "conan", "--character", "agasa"]);
    assert.equal(switched.status, 0, switched.stderr);
    assert.match(await readFile(join(dir, "card.txt"), "utf8"), /阿笠博士/);
    const bad = await runNodeAsync(renderScript, [...args, "missing"]);
    assert.notEqual(bad.status, 0);
    assert.match(bad.stderr, /Unsupported --cast/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Leapmotor cast stays separate, embeds 12 local illustrations and strips identity", async () => {
  const { fleet } = await import("../skills/dev-wrapped/scripts/lib/garage.mjs");
  const { motorSvg } = await import("../skills/dev-wrapped/scripts/lib/motor-card.mjs");
  const recap = makeRecapFixture({});
  recap.meta.user = {displayName: "PRIVATE_ID"};
  assert.equal(fleet.length, 12);
  const art = new Set();
  for (const car of fleet) {
    const match = matchCharacter(recap, {cast:"leapmotor", forcedCharacterId:car.model});
    assert.equal(match.id,car.id);
    assert.ok(match.matchScore >= 0 && match.matchScore <= 100);
    const svg = await motorSvg(recap, car.id, {safe:true});
    assert.ok(svg.includes(">" + car.body + "</text>"));
    assert.doesNotMatch(svg.replace(/base64,[^"]+/, ""),/PRIVATE_ID|undefined|NaN/);
    art.add(svg.match(/base64,([^"]+)/)[1]);
    assert.throws(()=>matchCharacter(recap,{cast:"all",forcedCharacterId:car.id}),/Unknown character/);
  }
  assert.equal(art.size,12);
  const dir = await mkdtemp(join(tmpdir(),"motor-"));
  try {
    const input = join(dir,"input.json"), html = join(dir,"index.html"), out = join(dir,"card.svg");
    await writeFile(input,JSON.stringify(recap));
    const res = await runNodeAsync(renderScript,["--recap",input,"--cast","leapmotor","--character","D19",
      "--html-out",html,"--svg-out",out,"--safe","--strip-raw"]);
    assert.equal(res.status,0,res.stderr);
    for (const file of [html,out]) {
      const data=await readFile(file,"utf8");
      assert.match(data,/LP-D19-/);
      assert.doesNotMatch(data,/PRIVATE_ID/);
    }
    const agg = await runNodeAsync(aggregateScript,["--input",sampleIssuesPath,"--cast","leapmotor","--out",input]);
    assert.equal(agg.status,0,agg.stderr);
    const auto=JSON.parse(await readFile(input,"utf8"));
    assert.equal(auto.character.cast,"leapmotor");
    const rerender = await runNodeAsync(renderScript,["--recap",input,"--svg-out",out]);
    assert.equal(rerender.status,0,rerender.stderr);
    assert.ok((await readFile(out,"utf8")).includes(auto.character.codename));
  } finally {
    await rm(dir,{recursive:true,force:true});
  }
});

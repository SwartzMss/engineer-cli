import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const skillRoot = fileURLToPath(new URL("../skills/dev-wrapped/", import.meta.url));
const collectGitScript = join(skillRoot, "scripts", "collect-git.mjs");
const collectGitLabScript = join(skillRoot, "scripts", "collect-gitlab.mjs");
const aggregateScript = join(skillRoot, "scripts", "aggregate-recap.mjs");
const renderScript = join(skillRoot, "scripts", "render-card.mjs");
const sampleIssuesPath = join(skillRoot, "assets", "sample-issue-provider.json");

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

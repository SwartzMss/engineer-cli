import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  analyzeRepo,
  buildDiffContext,
  collectProjectContext,
  extractFilePatch,
  git,
  importSarif,
  parseBandit,
  parseCargoCheck,
  parseCppcheck,
  parseGoVet,
  parseMypy,
  parseRuff,
  parseTsc,
  renderGitLabComments,
  renderMarkdown,
  renderSarif,
  repoMapToMarkdown,
  runAnalyzers,
  verifyPayload,
} from "../dist/runtime/review/index.js";

const cliPath = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
const packageInfo = JSON.parse(
  readFileSync(fileURLToPath(new URL("../package.json", import.meta.url)), "utf8"),
);

function withGitRepo(fn) {
  const repo = mkdtempSync(join(tmpdir(), "engineer-cli-review-"));
  const runGit = (...args) => git(repo, ...args).toString("utf8").trim();
  runGit("init", "-q");
  runGit("config", "user.name", "Test Reviewer");
  runGit("config", "user.email", "review@example.com");
  runGit("config", "core.autocrlf", "false");
  runGit("config", "commit.gpgsign", "false");

  const write = (relPath, content) => {
    const full = join(repo, relPath);
    mkdirSync(dirname(full), { recursive: true });
    if (Buffer.isBuffer(content)) {
      writeFileSync(full, content);
    } else {
      writeFileSync(full, content, "utf8");
    }
  };

  const commit = (message) => {
    runGit("add", "-A");
    runGit("commit", "-qm", message);
    return runGit("rev-parse", "HEAD");
  };

  const cli = (args) => {
    const res = spawnSync(process.execPath, [cliPath, "--json", ...args], {
      cwd: repo,
      encoding: "utf8",
      env: { ...process.env, CI: "1" },
    });
    assert.equal(res.error, undefined, res.error?.message);
    assert.equal(res.stdout.trim().split(/\r?\n/).length, 1, res.stdout);
    return {
      exitCode: res.status,
      stderr: res.stderr,
      envelope: JSON.parse(res.stdout.trim()),
    };
  };

  try {
    return fn({ repo, runGit, write, commit, cli });
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
}

function evidence(file, line, snippet, side = "new") {
  return { file, start_line: line, end_line: line, snippet, side };
}

function diffBinding(context) {
  return { base: context.base, head: context.head, diff_id: context.diff_id };
}

function candidate(evList, overrides = {}) {
  return {
    title: "Order calculation regresses",
    description: "The response no longer matches the caller's contract.",
    trigger_path: "A caller requests the total for an empty order.",
    change_reason: "The change removes behavior the caller relies on.",
    suggestion: "Preserve the existing behavior.",
    severity: "high",
    confidence: 0.95,
    evidence: evList,
    ...overrides,
  };
}

test("CLI review prepare and finalize diff pipeline pins commits, imports SARIF, and emits reports", () => {
  withGitRepo(({ repo, write, commit, cli }) => {
    write("AGENTS.md", "Keep public C API binary compatible.\n");
    write("src/.clang-tidy", "Checks: '*'\n");
    write("src/base.h", "int decode(int x);\n");
    write("src/mid.h", '#include "base.h"\n');
    write("src/impl.cpp", '#include "mid.h"\nint run() { return decode(1); }\n');
    const base = commit("base");

    write("src/base.h", "int decode(int x, int flags);\n");
    const head = commit("break decode signature");

    // Mutate working tree after commit to confirm prepare/finalize stay pinned.
    write("AGENTS.md", "Dirty working tree rules.\n");
    write("NEW_UNCOMMITTED.md", "Should not be discovered.\n");

    const extDb = join(repo, ".ci", "compile_commands.json");
    write(
      ".ci/compile_commands.json",
      JSON.stringify([
        { file: "src/impl.cpp", arguments: ["qcc", "-Vgcc_ntoaarch64le", "-D__QNXNTO__", "src/impl.cpp"] },
      ]),
    );

    const sarif = join(repo, ".ci", "clang.sarif");
    write(
      ".ci/clang.sarif",
      JSON.stringify({
        version: "2.1.0",
        runs: [
          {
            tool: { driver: { name: "clang-tidy" } },
            results: [
              {
                ruleId: "misc-unused",
                level: "error",
                message: { text: "Signature mismatch" },
                locations: [
                  {
                    physicalLocation: {
                      artifactLocation: { uri: "file:///ci/work/src/base.h" },
                      region: { startLine: 1, endLine: 1 },
                    },
                  },
                ],
              },
            ],
          },
        ],
      }),
    );

    const prep = cli([
      "review",
      "prepare",
      "--repo",
      repo,
      "--base",
      base,
      "--head",
      head,
      "--exact-base",
      "--compile-commands",
      extDb,
      "--sarif",
      sarif,
      "--strip-prefix",
      "/ci/work",
      "--out-dir",
      ".review",
    ]);
    assert.equal(prep.exitCode, 0, prep.stderr);
    assert.equal(prep.envelope.status, "success");
    assert.equal(prep.envelope.context.command, "review prepare");
    const prepData = prep.envelope.data;
    assert.equal(prepData.mode, "diff");
    assert.equal(prepData.native_detected, true);
    assert.equal(prepData.triage.adversarial_recommended, true);
    assert.equal(prepData.static_high_in_diff, 1);
    assert.ok(prepData.standards_candidates.includes("AGENTS.md"));
    assert.ok(prepData.standards_candidates.includes("src/.clang-tidy"));

    const brief = readFileSync(join(repo, ".review", "review-brief.md"), "utf8");
    assert.match(brief, /engineer-cli --json review finalize/);

    const template = JSON.parse(readFileSync(join(repo, ".review", "candidates.template.json"), "utf8"));
    template.reviewed_standards = [{ file: "AGENTS.md", applied: "Keep public C API binary compatible." }];
    template.platform_coverage = [
      {
        target: "QNX ARM64",
        source_review: "reviewed",
        notes: "Verified QNX caller src/impl.cpp breaks on signature change.",
        build: { status: "not_verified" },
      },
    ];
    template.findings = [
      candidate(
        [
          evidence("src/impl.cpp", 2, "int run() { return decode(1); }"),
          evidence("src/base.h", 1, "int decode(int x, int flags);"),
        ],
        { change_reason: "decode now requires a second flags parameter." },
      ),
    ];
    write(".review/candidates.json", JSON.stringify(template));

    // Re-running prepare must never overwrite an existing candidates.json.
    const reprep = cli([
      "review",
      "prepare",
      "--repo",
      repo,
      "--base",
      base,
      "--head",
      head,
      "--exact-base",
      "--compile-commands",
      extDb,
      "--sarif",
      sarif,
      "--strip-prefix",
      "/ci/work",
      "--out-dir",
      ".review",
    ]);
    assert.equal(reprep.exitCode, 0, reprep.stderr);
    assert.equal(
      JSON.parse(readFileSync(join(repo, ".review", "candidates.json"), "utf8")).findings.length,
      1,
    );

    const fin = cli(["review", "finalize", "--repo", repo, "--dir", ".review"]);
    assert.equal(fin.exitCode, 0, fin.stderr);
    assert.equal(fin.envelope.status, "success");
    assert.equal(fin.envelope.context.command, "review finalize");
    assert.equal(fin.envelope.data.verdict, "request_changes");
    assert.equal(fin.envelope.data.unaddressed_static_count, 0);

    const verified = JSON.parse(readFileSync(join(repo, ".review", "verified.json"), "utf8"));
    assert.equal(verified.static_summary.total_issues, 1);
    const sarifOut = JSON.parse(readFileSync(join(repo, ".review", "report.sarif"), "utf8"));
    assert.equal(sarifOut.version, "2.1.0");
    assert.equal(sarifOut.runs[0].tool.driver.version, packageInfo.version);
    assert.match(readFileSync(join(repo, ".review", "report.md"), "utf8"), /采用的项目规范/);
    const glOut = JSON.parse(readFileSync(join(repo, ".review", "gitlab-comments.json"), "utf8"));
    assert.equal(glOut.discussions.length, 1);
    assert.equal(glOut.discussions[0].position.new_path, "src/base.h");
    assert.equal(glOut.discussions[0].affected_file, "src/impl.cpp");
  });
});

test("CLI review full mode discovers scoped/nested standards and honors --formats", () => {
  withGitRepo(({ repo, write, commit, cli }) => {
    write("AGENTS.md", "root\n");
    write("services/AGENTS.md", "services\n");
    write("services/billing/AGENTS.md", "billing\n");
    write("services/billing/sub/.clang-tidy", "Checks: '*'\n");
    write("services/other/AGENTS.md", "other\n");
    write("services/billing/app.py", "def bill():\n    return 1\n");
    commit("init");

    const prep = cli([
      "review",
      "prepare",
      "--repo",
      repo,
      "--mode",
      "full",
      "--scope",
      "services/billing",
      "--out-dir",
      ".review",
    ]);
    assert.equal(prep.exitCode, 0, prep.stderr);
    const cands = prep.envelope.data.standards_candidates;
    assert.ok(cands.includes("AGENTS.md"));
    assert.ok(cands.includes("services/AGENTS.md"));
    assert.ok(cands.includes("services/billing/AGENTS.md"));
    assert.ok(cands.includes("services/billing/sub/.clang-tidy"));
    assert.ok(!cands.includes("services/other/AGENTS.md"));

    const template = JSON.parse(readFileSync(join(repo, ".review", "candidates.template.json"), "utf8"));
    template.reviewed_standards = [{ file: "services/billing/AGENTS.md", applied: "billing" }];
    write(".review/candidates.json", JSON.stringify(template));

    const fin = cli([
      "review",
      "finalize",
      "--repo",
      repo,
      "--dir",
      ".review",
      "--formats",
      "markdown,sarif",
    ]);
    assert.equal(fin.exitCode, 0, fin.stderr);
    assert.equal(fin.envelope.data.mode, "full");
    assert.equal(fin.envelope.data.stats.verified_count, 0);
    assert.equal(fin.envelope.data.artifacts["gitlab-comments"], undefined);
  });
});

test("CLI review validates arguments and rejects missing repos or invalid flags cleanly", () => {
  withGitRepo(({ repo, cli }) => {
    const noBase = cli(["review", "prepare", "--repo", repo]);
    assert.equal(noBase.exitCode, 2);
    assert.equal(noBase.envelope.error.code, "REVIEW_INVALID_ARGUMENTS");

    const badRepo = cli(["review", "prepare", "--repo", join(repo, "nonexistent"), "--mode", "full"]);
    assert.equal(badRepo.exitCode, 2);
    assert.equal(badRepo.envelope.error.code, "REVIEW_REPO_NOT_FOUND");

    const badConf = cli(["review", "finalize", "--repo", repo, "--min-confidence", "1.5"]);
    assert.equal(badConf.exitCode, 2);
    assert.equal(badConf.envelope.error.code, "REVIEW_INVALID_ARGUMENTS");

    const badFmt = cli(["review", "finalize", "--repo", repo, "--formats", "xml"]);
    assert.equal(badFmt.exitCode, 2);
    assert.equal(badFmt.envelope.error.code, "REVIEW_INVALID_ARGUMENTS");
  });
});

test("delete-only diff verifies pinned old side and rejects MR-added standards", () => {
  withGitRepo(({ repo, runGit, write, commit }) => {
    write("AGENTS.md", "Preserve the total for empty orders.\n");
    write("totals.py", "def total(items):\n    if not items: return 0\n    return items[0]\n");
    write("defaults.py", "DEFAULT_TOTAL = 0\n");
    const base = commit("base");

    write("totals.py", "def total(items):\n    return items[0]\n");
    unlinkSync(join(repo, "defaults.py"));
    write("NEW_RULE.md", "Added by MR\n");
    const head = commit("remove defaults");

    const context = buildDiffContext(repo, base, head, { exactBase: true });
    runGit("checkout", "--detach", base);
    write("totals.py", "dirty worktree\n");

    const verified = verifyPayload(
      repo,
      {
        mode: "diff",
        diff: diffBinding(context),
        reviewed_files: ["totals.py", "defaults.py", "NEW_RULE.md"],
        reviewed_standards: [{ file: "AGENTS.md", applied: "Preserve total." }],
        findings: [
          candidate([
            evidence("totals.py", 2, "    if not items: return 0", "old"),
            evidence("defaults.py", 1, "DEFAULT_TOTAL = 0", "old"),
          ]),
        ],
      },
      { diffContext: context },
    );
    assert.equal(verified.verdict, "request_changes");
    assert.equal(verified.findings[0].evidence[0].in_diff, true);
    assert.match(renderMarkdown(verified), /totals\.py:2-2`（旧侧）/);
    const sarif = JSON.parse(renderSarif(verified));
    const loc = sarif.runs[0].results[0].locations[0];
    assert.deepEqual(loc.properties, { gitSide: "old", gitCommit: base });
    assert.equal(loc.physicalLocation.artifactLocation.uriBaseId, "%BASE%");

    assert.throws(
      () =>
        verifyPayload(
          repo,
          {
            diff: diffBinding(context),
            reviewed_files: ["NEW_RULE.md"],
            reviewed_standards: [{ file: "NEW_RULE.md", applied: "Added in MR" }],
            findings: [],
          },
          { diffContext: context },
        ),
      /unavailable in the diff base: NEW_RULE\.md/,
    );
  });
});

test("GitLab comments populate old_path/new_path on renames, anchor related callers, and support start_sha", () => {
  withGitRepo(({ repo, runGit, write, commit, cli }) => {
    write(
      "old_calc.py",
      "def total(items):\n    subtotal = sum(items)\n    tax = subtotal * 0.1\n    return subtotal + tax\n",
    );
    write("caller.py", "from new_calc import total\nprint(total([]))\n");
    write("pure_old.py", "X = 1\n");
    const base = commit("base");

    write("target_other.txt", "target branch moved\n");
    const target = commit("target moved");

    runGit("checkout", "--detach", base);
    runGit("mv", "old_calc.py", "new_calc.py");
    runGit("mv", "pure_old.py", "pure_new.py");
    write(
      "new_calc.py",
      "def total(items, discount):\n    subtotal = sum(items)\n    tax = subtotal * 0.1\n    return subtotal + tax\n",
    );
    const head = commit("rename and break signature");

    const context = buildDiffContext(repo, target, head);
    const renamedEntry = context.files.find((f) => f.new_path === "new_calc.py");
    assert.equal(renamedEntry.status, "R");

    const pureEv = { ...evidence("pure_old.py", 1, "X = 1", "old"), change_kind: "path" };
    const verified = verifyPayload(
      repo,
      {
        diff: diffBinding(context),
        reviewed_files: ["new_calc.py", "pure_new.py"],
        findings: [
          candidate([evidence("new_calc.py", 1, "def total(items, discount):")], {
            title: "Direct issue on renamed file",
          }),
          candidate(
            [
              evidence("caller.py", 2, "print(total([]))"),
              evidence("new_calc.py", 1, "def total(items, discount):"),
            ],
            { title: "Caller breaks on signature change" },
          ),
          candidate([pureEv], { title: "Import path breaks on pure rename" }),
        ],
      },
      { diffContext: context },
    );

    const gl = JSON.parse(renderGitLabComments(verified));
    const findByTitle = (substr) => gl.discussions.find((d) => d.body.includes(substr));

    const direct = findByTitle("Direct issue");
    assert.equal(direct.inline, true);
    assert.equal(direct.position.old_path, "old_calc.py");
    assert.equal(direct.position.new_path, "new_calc.py");
    assert.equal(direct.position.new_line, 1);
    assert.equal(direct.position.base_sha, base);
    assert.equal(direct.position.start_sha, target);
    assert.equal(direct.position.head_sha, head);

    const caller = findByTitle("Caller breaks");
    assert.equal(caller.inline, true);
    assert.equal(caller.position.old_path, "old_calc.py");
    assert.equal(caller.position.new_path, "new_calc.py");
    assert.equal(caller.affected_file, "caller.py");
    assert.equal(caller.affected_line, 2);
    assert.match(caller.body, /`caller\.py:2-2`/);

    const pure = findByTitle("pure rename");
    assert.equal(pure.inline, false);
    assert.equal(pure.position, undefined);
    assert.equal(pure.file, "pure_old.py");

    const overrideSha = "1".repeat(40);
    const prep = cli(["review", "prepare", "--repo", repo, "--base", target, "--head", head, "--out-dir", ".review"]);
    assert.equal(prep.exitCode, 0);
    write(
      ".review/candidates.json",
      JSON.stringify({
        mode: "diff",
        diff: diffBinding(context),
        reviewed_files: ["new_calc.py", "pure_new.py"],
        findings: [candidate([evidence("new_calc.py", 1, "def total(items, discount):")])],
      }),
    );
    const fin = cli([
      "review",
      "finalize",
      "--repo",
      repo,
      "--dir",
      ".review",
      "--start-sha",
      overrideSha,
    ]);
    assert.equal(fin.exitCode, 0);
    const glFile = JSON.parse(readFileSync(join(repo, ".review", "gitlab-comments.json"), "utf8"));
    assert.equal(glFile.discussions[0].position.start_sha, overrideSha);
  });
});

test("stale static.json diff_id is rejected and prepare cleans stale artifacts", () => {
  withGitRepo(({ repo, write, commit, cli }) => {
    write("src/app.py", "def f():\n    return 1\n");
    const base = commit("base");
    write("src/app.py", "import os\ndef f(x):\n    return os.system(x)\n");
    const head1 = commit("first push");

    const sarif = join(repo, ".ci", "s.sarif");
    write(
      ".ci/s.sarif",
      JSON.stringify({
        version: "2.1.0",
        runs: [
          {
            tool: { driver: { name: "semgrep" } },
            results: [
              {
                ruleId: "os-system",
                level: "error",
                message: { text: "Avoid os.system" },
                locations: [
                  {
                    physicalLocation: {
                      artifactLocation: { uri: "src/app.py" },
                      region: { startLine: 3, endLine: 3 },
                    },
                  },
                ],
              },
            ],
          },
        ],
      }),
    );

    const prep1 = cli([
      "review",
      "prepare",
      "--repo",
      repo,
      "--base",
      base,
      "--head",
      head1,
      "--exact-base",
      "--sarif",
      sarif,
      "--run-static",
      "--out-dir",
      ".review",
    ]);
    assert.equal(prep1.exitCode, 0);
    const oldStatic = JSON.parse(readFileSync(join(repo, ".review", "static.json"), "utf8"));
    assert.ok(oldStatic.tools.some((t) => t.tool === "semgrep"));
    assert.ok(oldStatic.tools.length > 1);

    write("src/app.py", "def f(x):\n    return x\n");
    const head2 = commit("second push");
    const diff2 = buildDiffContext(repo, base, head2, { exactBase: true });
    assert.throws(
      () =>
        verifyPayload(
          repo,
          { diff: diffBinding(diff2), reviewed_files: ["src/app.py"], findings: [] },
          { staticData: oldStatic, diffContext: diff2 },
        ),
      /diff_id/,
    );

    const prep2 = cli([
      "review",
      "prepare",
      "--repo",
      repo,
      "--base",
      base,
      "--head",
      head2,
      "--exact-base",
      "--out-dir",
      ".review",
    ]);
    assert.equal(prep2.exitCode, 0);
    assert.throws(() => readFileSync(join(repo, ".review", "static.json")));

    const prepFull = cli(["review", "prepare", "--repo", repo, "--mode", "full", "--out-dir", ".review"]);
    assert.equal(prepFull.exitCode, 0);
    assert.throws(() => readFileSync(join(repo, ".review", "diff.json")));
  });
});

test("project_context handles multi-hop includes, duplicate compile_commands basenames, directory, and QNX -V", () => {
  withGitRepo(({ repo, write, commit }) => {
    write("src/base.h", "int api(void);\n");
    write("src/mid.h", '#include "base.h"\n');
    write("src/impl.cpp", '#include "mid.h"\nint run() { return api(); }\n');
    const base = commit("base");

    write("src/base.h", "int api(int mode);\n");
    const head = commit("update api");

    const qnxDb = join(repo, ".ci", "build-qnx", "compile_commands.json");
    const androidDb = join(repo, ".ci", "build-android", "compile_commands.json");
    write(
      ".ci/build-qnx/compile_commands.json",
      JSON.stringify([
        {
          directory: "/builds/repo/build",
          file: "../src/impl.cpp",
          command: 'qcc -V gcc_ntoaarch64le -D"__QNXNTO__=1" -I"/opt/qnx/include" -fno-exceptions ../src/impl.cpp',
        },
      ]),
    );
    write(
      ".ci/build-android/compile_commands.json",
      JSON.stringify([
        {
          directory: "/builds/repo/src",
          file: "impl.cpp",
          arguments: ["clang++", "--target", "aarch64-linux-android33", "-D__ANDROID__", "impl.cpp"],
        },
      ]),
    );

    const diff = buildDiffContext(repo, base, head, { exactBase: true });
    const proj = collectProjectContext(repo, diff, {
      externalCompileCommands: [qnxDb, androidDb],
    });
    assert.deepEqual(proj.new.transitive_include_candidates["src/base.h"].files, ["src/impl.cpp"]);
    const dbs = proj.new.compilation_variants;
    assert.ok("build-qnx/compile_commands.json" in dbs);
    assert.ok("build-android/compile_commands.json" in dbs);
    const qnxEntry = dbs["build-qnx/compile_commands.json"][0];
    assert.equal(qnxEntry.file, "src/impl.cpp");
    assert.ok(qnxEntry.target_flags.includes("-Vgcc_ntoaarch64le"));
    assert.ok(qnxEntry.target_flags.includes("-fno-exceptions"));
    assert.ok(qnxEntry.defines.includes("__QNXNTO__=1"));
    assert.ok(qnxEntry.include_paths.includes("/opt/qnx/include"));
    const androidEntry = dbs["build-android/compile_commands.json"][0];
    assert.equal(androidEntry.file, "src/impl.cpp");
    assert.ok(androidEntry.target_flags.includes("aarch64-linux-android33"));
  });
});

test("extract-patch preserves UTF-8 boundaries and large security diff keeps adversarial_recommended", () => {
  withGitRepo(({ repo, write, commit, cli }) => {
    write("auth_big.py", "# 初始版本\n");
    const base = commit("base");
    const payload =
      "def verify_jwt(token):\n    return bool(token)\n" +
      Array.from({ length: 4000 }, (_, i) => `# 中文权限校验说明行 ${String(i).padStart(5, "0")}：验证租户边界\n`).join("");
    write("auth_big.py", payload);
    const head = commit("large utf8 security diff");

    const context = buildDiffContext(repo, base, head, { exactBase: true });
    assert.equal(context.files[0].skipped, "patch_too_large");
    assert.equal(context.triage.adversarial_recommended, true);

    const pieces = [];
    let offset = 0;
    for (let i = 0; i < 20; i += 1) {
      const res = cli([
        "review",
        "extract-patch",
        "--repo",
        repo,
        "--base",
        base,
        "--head",
        head,
        "--exact-base",
        "--path",
        "auth_big.py",
        "--offset",
        String(offset),
        "--max-bytes",
        "101",
      ]);
      assert.equal(res.exitCode, 0, res.stderr);
      assert.ok(!res.envelope.data.patch.includes("\ufffd"));
      pieces.push(res.envelope.data.patch);
      if (!res.envelope.data.has_more) break;
      offset = res.envelope.data.next_offset;
    }
    const fullPrefix = extractFilePatch(repo, base, head, "auth_big.py", {
      exactBase: true,
      offset: 0,
      maxBytes: offset + 101,
    }).patch;
    assert.ok(fullPrefix.startsWith(pieces.join("")));

    const verified = verifyPayload(
      repo,
      {
        diff: diffBinding(context),
        reviewed_files: ["auth_big.py"],
        reviewed_large_files: ["auth_big.py"],
        findings: [],
      },
      { diffContext: context },
    );
    assert.equal(verified.diff.coverage.status, "complete");
    assert.equal(verified.verdict, "approve");
  });
});

test("adversarial review enforces counter_evidence, allows low-confidence uncertain, and normalizes disposition", () => {
  withGitRepo(({ repo, write, commit }) => {
    write("routes.py", "def endpoint(user, oid):\n    check_owner(user, oid)\n    return remove_order(oid)\n");
    write("orders.py", "def remove_order(oid):\n    return db_remove(oid)\n");
    const base = commit("base");
    write("orders.py", "def remove_order(oid):\n    return db_force_remove(oid)\n");
    const head = commit("update remove");
    const context = buildDiffContext(repo, base, head, { exactBase: true });

    const dismissedOk = candidate([evidence("orders.py", 2, "    return db_force_remove(oid)")], {
      source: "red",
      attribution: "preexisting",
      disposition: "DISMISSED",
      defense: {
        basis: "guarded_upstream",
        reason: "Caller checks ownership before invoking remove_order.",
        counter_evidence: [evidence("routes.py", 2, "    check_owner(user, oid)")],
      },
    });
    const dismissedFake = candidate([evidence("orders.py", 2, "    return db_force_remove(oid)")], {
      source: "red",
      disposition: "dismissed",
      defense: {
        reason: "Fake guard",
        counter_evidence: [evidence("routes.py", 2, "    nonexistent_guard()")],
      },
    });
    const lowConfUncertain = candidate([evidence("orders.py", 2, "    return db_force_remove(oid)")], {
      source: "red",
      disposition: "uncertain",
      confidence: 0.45,
      open_question: "Need to verify gateway checks.",
    });

    const clean = verifyPayload(
      repo,
      { diff: diffBinding(context), reviewed_files: ["orders.py"], findings: [dismissedOk] },
      { diffContext: context },
    );
    assert.equal(clean.verdict, "approve");
    assert.equal(clean.stats.dismissed_count, 1);
    assert.equal(clean.stats.preexisting_count, 0);

    const mixed = verifyPayload(
      repo,
      {
        diff: diffBinding(context),
        reviewed_files: ["orders.py"],
        findings: [dismissedFake, lowConfUncertain],
      },
      { minConfidence: 0.6, diffContext: context },
    );
    assert.equal(mixed.verdict, "comment");
    assert.equal(mixed.stats.uncertain_count, 1);
    assert.equal(mixed.stats.adversarial.rejected_dismissals_count, 1);
    assert.equal(mixed.rejected[0].reason, "snippet_mismatch");
  });
});

test("shared header platform_coverage, binary skip, dedup, and full-mode single-line substring matching", () => {
  withGitRepo(({ repo, write, commit }) => {
    write("frame.h", "int decode(int value);\n");
    write("qnx.c", '#include "frame.h"\nint run(void) { return decode(0); }\n');
    const base = commit("base");
    write(
      "frame.h",
      "#ifdef __QNXNTO__\nint decode(int value, int channel);\n#else\nint decode(int value);\n#endif\n",
    );
    write("asset.bin", Buffer.from([0, 1, 2, 3]));
    const head = commit("change header and add binary");
    const context = buildDiffContext(repo, base, head, { exactBase: true });

    const autoPending = verifyPayload(
      repo,
      { diff: diffBinding(context), reviewed_files: ["frame.h"], findings: [] },
      { diffContext: context },
    );
    assert.equal(autoPending.verdict, "comment");
    assert.equal(autoPending.platform_coverage[0].source_review, "pending");
    assert.equal(autoPending.diff.coverage.status, "partial");

    // Full mode single-line substring snippet matching (verifies fixed snippetMatches branch)
    const fullVerified = verifyPayload(repo, {
      mode: "full",
      findings: [
        {
          source: "agent",
          category: "logic",
          severity: "medium",
          confidence: 0.8,
          title: "Substring match works",
          description: "desc",
          trigger_path: "path",
          suggestion: "fix",
          evidence: [{ file: "qnx.c", start_line: 2, end_line: 2, snippet: "decode(0)" }],
        },
      ],
    });
    assert.equal(fullVerified.stats.verified_count, 1);
    assert.equal(fullVerified.stats.rejected_count, 0);
  });
});

test("repo_map detects Python cycles, C++ includes, and prioritizes --scope before max_files limit", () => {
  const root = mkdtempSync(join(tmpdir(), "engineer-cli-repomap-"));
  try {
    mkdirSync(join(root, "src", "auth"), { recursive: true });
    mkdirSync(join(root, "src", "orders"), { recursive: true });
    mkdirSync(join(root, "aaa"), { recursive: true });
    mkdirSync(join(root, "zzz"), { recursive: true });
    mkdirSync(join(root, "include"), { recursive: true });

    writeFileSync(
      join(root, "src", "auth", "service.py"),
      "from src.orders.api import get_order\ndef check_token(token):\n    return bool(token) and get_order(1) is not None\n",
    );
    writeFileSync(
      join(root, "src", "orders", "api.py"),
      "from src.auth.service import check_token\ndef get_order(order_id):\n    return {'id': order_id} if check_token('x') else None\nif __name__ == '__main__':\n    print(get_order(1))\n",
    );
    writeFileSync(join(root, "include", "codec.hpp"), "class FrameCodec { int decode(); };\n");
    writeFileSync(join(root, "zzz", "main.cpp"), '#include "codec.hpp"\nint main() { return 0; }\n');
    writeFileSync(join(root, "aaa", "a1.py"), "x = 1\n");
    writeFileSync(join(root, "aaa", "a2.py"), "x = 2\n");
    writeFileSync(join(root, "aaa", "a3.py"), "x = 3\n");

    const full = analyzeRepo(root, { maxFiles: 100 });
    assert.ok(full.stats.dependency_cycles_count >= 1);
    assert.ok(full.entrypoints.includes("src/orders/api.py"));
    assert.ok(full.entrypoints.includes("zzz/main.cpp"));
    assert.match(repoMapToMarkdown(full), /## Dependency Cycles/);

    const scoped = analyzeRepo(root, { scopes: ["zzz"], maxFiles: 2 });
    assert.equal(scoped.stats.scoped_code_files, 1);
    assert.deepEqual(scoped.review_units[0].files, ["zzz/main.cpp"]);
    assert.equal(scoped.review_units[0].total_lines, 2);
    assert.equal(scoped.stats.inventory_truncated, true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("static parsers, SARIF import, header-only cppcheck, delete-only diff, and JSON tool error detection", () => {
  const root = mkdtempSync(join(tmpdir(), "engineer-cli-static-"));
  try {
    const repo = resolve(root);
    writeFileSync(join(repo, "app.py"), "x = 1\n");
    writeFileSync(join(repo, "api.h"), "int f(void);\n");

    assert.equal(
      parseRuff(
        repo,
        JSON.stringify([{ filename: join(repo, "a.py"), location: { row: 3 }, code: "F401", message: "unused" }]),
      )[0].rule_id,
      "F401",
    );
    assert.equal(
      parseTsc(repo, "src/index.ts(12,5): error TS2322: Type string is not assignable.")[0].rule_id,
      "TS2322",
    );
    assert.equal(parseGoVet(repo, "pkg/svc.go:19:2: printf format mismatch")[0].line, 19);
    assert.equal(parseMypy(repo, "src/app.py:8:4: error: Incompatible types [assignment]")[0].rule_id, "assignment");
    assert.equal(
      parseBandit(
        repo,
        JSON.stringify({
          results: [{ filename: "src/cmd.py", line_range: [4, 5], issue_severity: "HIGH", test_id: "B602", issue_text: "shell=True" }],
        }),
      )[0].end_line,
      5,
    );
    assert.equal(
      parseCppcheck(repo, "src/mem.c:12:1: error: memleak: Memory leak: buf")[0].rule_id,
      "memleak",
    );
    assert.equal(
      parseCargoCheck(
        repo,
        JSON.stringify({
          reason: "compiler-message",
          message: {
            level: "error",
            code: { code: "E0308" },
            message: "mismatched types",
            spans: [{ is_primary: true, file_name: "src/main.rs", line_start: 10, line_end: 10 }],
          },
        }),
      )[0].rule_id,
      "E0308",
    );

    const sarifPath = join(repo, "ci.sarif");
    writeFileSync(
      sarifPath,
      JSON.stringify({
        version: "2.1.0",
        runs: [
          {
            tool: { driver: { name: "semgrep" } },
            results: [
              {
                ruleId: "r1",
                level: "error",
                message: { text: "bad" },
                locations: [
                  {
                    physicalLocation: {
                      artifactLocation: { uri: "file:///builds/team/repo/src/a.py" },
                      region: { startLine: 10, endLine: 12 },
                    },
                  },
                ],
              },
              {
                ruleId: "r2",
                level: "note",
                message: { text: "info" },
                locations: [
                  {
                    physicalLocation: {
                      artifactLocation: { uri: "src/b.py", uriBaseId: "SRCROOT" },
                      region: { startLine: 4 },
                    },
                  },
                ],
              },
            ],
          },
        ],
      }),
    );
    const imported = importSarif(repo, [sarifPath], [], { stripPrefixes: ["/builds/team/repo"] });
    assert.deepEqual(
      imported.issues.map((i) => i.file),
      ["src/a.py", "src/b.py"],
    );

    // Delete-only diff must skip all tools with no_matching_files (never fall back to ".").
    const deleteOnlyDiff = {
      base: "a",
      head: "b",
      target: "a",
      diff_id: "d1",
      additions: 0,
      deletions: 1,
      files: [{ status: "D", old_path: "gone.py", new_path: null, old_mode: "100644", new_mode: "000000", old_ranges: [[1, 1]], new_ranges: [], additions: 0, deletions: 1, skipped: null, patch: "", patch_bytes: 0, is_test: false, risk_signals: [], risk_score: 1 }],
      triage: { risk_level: "low", adversarial_recommended: false, adversarial_triggers: [], recommended_rules: [], review_order: [] },
    };
    const delRes = runAnalyzers(repo, { diffContext: deleteOnlyDiff });
    assert.ok(delRes.tools.every((t) => t.status === "skipped" && t.reason === "no_matching_files"));

    // Header-only diff must mark cppcheck applicable (not_installed when binary absent).
    const headerDiff = {
      ...deleteOnlyDiff,
      diff_id: "d2",
      files: [{ ...deleteOnlyDiff.files[0], status: "M", old_path: "api.h", new_path: "api.h", new_ranges: [[1, 1]] }],
    };
    const hdrRes = runAnalyzers(repo, {
      diffContext: headerDiff,
      hooks: { which: () => null },
    });
    assert.equal(hdrRes.tools.find((t) => t.tool === "cppcheck").reason, "not_installed");

    // JSON tool non-zero exit with empty stdout and stderr error must be marked failed.
    const errRes = runAnalyzers(repo, {
      files: ["app.py"],
      hooks: {
        which: (bin) => (bin === "ruff" ? "/usr/bin/ruff" : null),
        runCmd: () => ({ returncode: 2, stdout: "", stderr: "ruff failed: bad config\n" }),
      },
    });
    const ruffTool = errRes.tools.find((t) => t.tool === "ruff");
    assert.equal(ruffTool.status, "failed");
    assert.match(ruffTool.reason, /bad config/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

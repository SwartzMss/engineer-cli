#!/usr/bin/env node
/**
 * collect-git.mjs — Read-only local Git collector for dev-wrapped.
 * Pure Node.js ESM (Node 18.19+), zero third-party dependencies.
 */

import { spawnSync } from "node:child_process";
import { mkdir, stat, writeFile } from "node:fs/promises";
import { basename, dirname, extname, resolve } from "node:path";

const NOISE_FILENAMES = new Set([
  "package-lock.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "cargo.lock",
  "go.sum",
  "composer.lock",
  "poetry.lock",
  "podfile.lock",
  "gemfile.lock",
]);

const NOISE_SUFFIXES = [
  ".min.js",
  ".min.css",
  ".map",
  ".pb.go",
  ".pb.cc",
  ".pb.h",
  ".pb.ts",
  ".lock",
];

function printHelp() {
  console.log(`Usage: node collect-git.mjs --repo <path> [options]

Options:
  --repo <path>       Local Git repository path (repeatable, required)
  --since <YYYY-MM-DD> Start date inclusive (default: Jan 1 of current year)
  --until <YYYY-MM-DD> End date inclusive (default: today)
  --author <pattern>  Author email/name substring match (repeatable; defaults to git config)
  --all-authors       Include commits from all authors in the repository
  --include-merges    Keep merge commits (marked isMerge: true)
  --out <path>        Write JSON output to file instead of stdout
  --help              Show this help message`);
}

function parseArgs(argv) {
  const now = new Date();
  const year = now.getFullYear();
  const today = `${year}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

  const options = {
    repos: [],
    authors: [],
    allAuthors: false,
    since: `${year}-01-01`,
    until: today,
    includeMerges: false,
    out: null,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else if (arg === "--repo") {
      const value = argv[++i];
      if (!value) throw new Error("--repo requires a directory path.");
      options.repos.push(value);
    } else if (arg === "--author") {
      const value = argv[++i];
      if (!value) throw new Error("--author requires a value.");
      options.authors.push(value);
    } else if (arg === "--all-authors") {
      options.allAuthors = true;
    } else if (arg === "--since") {
      const value = argv[++i];
      if (!value) throw new Error("--since requires YYYY-MM-DD.");
      options.since = value;
    } else if (arg === "--until") {
      const value = argv[++i];
      if (!value) throw new Error("--until requires YYYY-MM-DD.");
      options.until = value;
    } else if (arg === "--include-merges") {
      options.includeMerges = true;
    } else if (arg === "--out") {
      const value = argv[++i];
      if (!value) throw new Error("--out requires a file path.");
      options.out = value;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return options;
}

function isValidDateString(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function runGit(repoPath, args) {
  const result = spawnSync("git", ["-C", repoPath, ...args], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) {
    throw new Error(`Failed to execute git in ${repoPath}: ${result.error.message}`);
  }
  return result;
}

function isNoiseFile(filePath) {
  const normalized = filePath.replace(/\\/g, "/").toLowerCase();
  const base = basename(normalized);
  if (NOISE_FILENAMES.has(base)) return true;
  return NOISE_SUFFIXES.some((suffix) => normalized.endsWith(suffix));
}

function normalizeExtension(filePath) {
  // Handle rename syntax like "a/{old.ts => new.ts}"
  let cleaned = filePath.trim();
  const arrowIndex = cleaned.lastIndexOf("=>");
  if (arrowIndex !== -1) {
    cleaned = cleaned.slice(arrowIndex + 2).replace(/[{}]/g, "").trim();
  }
  const base = basename(cleaned).toLowerCase();
  if (base === "dockerfile") return "dockerfile";
  if (base === "makefile" || base === "cmakelists.txt") return base;
  const ext = extname(base);
  return ext || "(no-ext)";
}

function inferRepoName(repoPath) {
  const remote = runGit(repoPath, ["remote", "get-url", "origin"]);
  if (remote.status === 0 && remote.stdout.trim()) {
    const raw = remote.stdout.trim().replace(/\/+$/, "").replace(/\.git$/i, "");
    const parts = raw.split(/[/:]/).filter(Boolean);
    const tail = parts[parts.length - 1];
    if (tail) return tail;
  }
  return basename(resolve(repoPath));
}

function getLocalWeekday(localDate) {
  const probe = new Date(`${localDate}T12:00:00Z`);
  return Number.isNaN(probe.getTime()) ? 0 : probe.getUTCDay();
}

function matchesAuthor(name, email, patterns) {
  if (patterns.length === 0) return true;
  const haystacks = [name.toLowerCase(), email.toLowerCase()];
  return patterns.some((pattern) => {
    const needle = pattern.toLowerCase().trim();
    return needle.length > 0 && haystacks.some((h) => h.includes(needle));
  });
}

function parseGitLogOutput(rawOutput, repoName, authorPatterns, since, until, includeMerges) {
  const commits = [];
  const records = rawOutput.split("\x1eCOMMIT\x1f");

  for (const record of records) {
    if (!record.trim()) continue;
    const markerIndex = record.indexOf("\x1eNUMSTAT");
    if (markerIndex === -1) continue;

    const headerPart = record.slice(0, markerIndex);
    const statsPart = record.slice(markerIndex + "\x1eNUMSTAT".length);
    const fields = headerPart.split("\x1f");
    if (fields.length < 7) continue;

    const [id, shortId, authorName, authorEmail, timestamp, parentsRaw, subject, ...bodyRest] = fields;
    const body = bodyRest.join("\x1f").trim();
    const parents = parentsRaw.trim() ? parentsRaw.trim().split(/\s+/) : [];
    const isMerge = parents.length > 1;
    if (isMerge && !includeMerges) continue;

    const localDate = timestamp.slice(0, 10);
    if (!isValidDateString(localDate)) continue;
    if (localDate < since || localDate > until) continue;
    if (!matchesAuthor(authorName, authorEmail, authorPatterns)) continue;

    const localHour = Number.parseInt(timestamp.slice(11, 13), 10);
    const localWeekday = getLocalWeekday(localDate);

    let additions = 0;
    let deletions = 0;
    let filesChanged = 0;
    let filteredNoiseFiles = 0;
    const extensions = {};

    for (const line of statsPart.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const parts = line.split("\t");
      if (parts.length < 3) continue;
      const [addStr, delStr, ...pathParts] = parts;
      const filePath = pathParts.join("\t");
      if (isNoiseFile(filePath)) {
        filteredNoiseFiles += 1;
        continue;
      }
      filesChanged += 1;
      const ext = normalizeExtension(filePath);
      extensions[ext] = (extensions[ext] ?? 0) + 1;
      if (addStr !== "-" && delStr !== "-") {
        const added = Number.parseInt(addStr, 10);
        const deleted = Number.parseInt(delStr, 10);
        if (!Number.isNaN(added)) additions += added;
        if (!Number.isNaN(deleted)) deletions += deleted;
      }
    }

    commits.push({
      id: id.trim(),
      shortId: shortId.trim(),
      repo: repoName,
      authorName: authorName.trim(),
      authorEmail: authorEmail.trim(),
      timestamp: timestamp.trim(),
      localDate,
      localHour: Number.isNaN(localHour) ? 0 : localHour,
      localWeekday,
      additions,
      deletions,
      filesChanged,
      filteredNoiseFiles,
      extensions,
      subject: subject.trim(),
      bodyLength: body.length,
      isMerge,
    });
  }

  return commits;
}

async function collectRepo(repoInput, options, warnings) {
  const repoPath = resolve(repoInput);
  try {
    const info = await stat(repoPath);
    if (!info.isDirectory()) {
      throw new Error(`Not a directory: ${repoPath}`);
    }
  } catch (error) {
    throw new Error(`Repository path unavailable (${repoPath}): ${error.message}`);
  }

  const verify = runGit(repoPath, ["rev-parse", "--is-inside-work-tree"]);
  if (verify.status !== 0 || verify.stdout.trim() !== "true") {
    throw new Error(`Not a valid Git repository: ${repoPath}`);
  }

  const headRes = runGit(repoPath, ["rev-parse", "--short", "HEAD"]);
  const headSha = headRes.status === 0 ? headRes.stdout.trim() : null;

  const shallowRes = runGit(repoPath, ["rev-parse", "--is-shallow-repository"]);
  if (shallowRes.status === 0 && shallowRes.stdout.trim() === "true") {
    warnings.push(`仓库 ${basename(repoPath)} 为浅克隆（shallow clone），历史提交可能不完整。`);
  }

  const repoName = inferRepoName(repoPath);
  const effectiveAuthors = options.allAuthors ? [] : [...options.authors];
  if (!options.allAuthors && effectiveAuthors.length === 0) {
    const emailRes = runGit(repoPath, ["config", "user.email"]);
    const nameRes = runGit(repoPath, ["config", "user.name"]);
    if (emailRes.status === 0 && emailRes.stdout.trim()) effectiveAuthors.push(emailRes.stdout.trim());
    if (nameRes.status === 0 && nameRes.stdout.trim()) effectiveAuthors.push(nameRes.stdout.trim());
  }

  // Pad git --since / --until by 1 day on both sides to avoid timezone cutoff drops,
  // then filter strictly on author localDate in JS.
  const sinceDate = new Date(`${options.since}T00:00:00Z`);
  sinceDate.setUTCDate(sinceDate.getUTCDate() - 1);
  const untilDate = new Date(`${options.until}T23:59:59Z`);
  untilDate.setUTCDate(untilDate.getUTCDate() + 1);

  const logArgs = [
    "log",
    `--since=${sinceDate.toISOString()}`,
    `--until=${untilDate.toISOString()}`,
    "--numstat",
    "--date=iso-strict",
    "--format=%x1eCOMMIT%x1f%H%x1f%h%x1f%an%x1f%ae%x1f%aI%x1f%P%x1f%s%x1f%b%x1eNUMSTAT",
  ];
  if (!options.includeMerges) {
    logArgs.push("--no-merges");
  }

  const logRes = runGit(repoPath, logArgs);
  if (logRes.status !== 0) {
    // Empty repository without commits returns status 128 ("does not have any commits yet")
    if (/does not have any commits yet/i.test(logRes.stderr)) {
      warnings.push(`仓库 ${repoName} 暂无提交记录。`);
      return {
        repoMeta: { name: repoName, path: repoPath, headSha, commitCount: 0 },
        commits: [],
        detectedAuthors: effectiveAuthors,
      };
    }
    throw new Error(`git log failed in ${repoPath}: ${logRes.stderr.trim()}`);
  }

  const commits = parseGitLogOutput(
    logRes.stdout,
    repoName,
    effectiveAuthors,
    options.since,
    options.until,
    options.includeMerges,
  );

  return {
    repoMeta: { name: repoName, path: repoPath, headSha, commitCount: commits.length },
    commits,
    detectedAuthors: effectiveAuthors,
  };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }
  if (options.repos.length === 0) {
    throw new Error("At least one --repo <path> is required. Run with --help for usage.");
  }
  if (!isValidDateString(options.since) || !isValidDateString(options.until)) {
    throw new Error("--since and --until must use YYYY-MM-DD format.");
  }
  if (options.since > options.until) {
    throw new Error(`--since (${options.since}) cannot be later than --until (${options.until}).`);
  }

  const warnings = [];
  const reposScanned = [];
  const commitMap = new Map();
  const emails = new Set();
  const names = new Set();

  for (const repoInput of options.repos) {
    const { repoMeta, commits } = await collectRepo(repoInput, options, warnings);
    reposScanned.push(repoMeta);
    for (const commit of commits) {
      const dedupeKey = `${commit.repo}::${commit.id}`;
      if (!commitMap.has(dedupeKey)) {
        commitMap.set(dedupeKey, commit);
        if (commit.authorEmail) emails.add(commit.authorEmail);
        if (commit.authorName) names.add(commit.authorName);
      }
    }
  }

  const commits = [...commitMap.values()].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  if (commits.length === 0) {
    warnings.push("指定周期与作者条件下未匹配到提交，请核对 --author 邮箱或时间范围。");
  }

  const payload = {
    schemaVersion: "1.0",
    sourceType: "git",
    sourceLabel: "本地 Git 仓库",
    collectedAt: new Date().toISOString(),
    period: { since: options.since, until: options.until },
    user: {
      displayName: [...names][0] ?? options.authors[0] ?? "工程师",
      handle: [...names][0] ?? "",
      emails: [...emails],
    },
    meta: {
      reposScanned,
      includeMerges: options.includeMerges,
    },
    commits,
    warnings,
  };

  const json = `${JSON.stringify(payload, null, 2)}\n`;
  if (options.out) {
    const outPath = resolve(options.out);
    await mkdir(dirname(outPath), { recursive: true });
    await writeFile(outPath, json, "utf8");
    console.error(`[collect-git] Scanned ${reposScanned.length} repo(s), collected ${commits.length} commit(s) -> ${outPath}`);
  } else {
    process.stdout.write(json);
  }
}

main().catch((error) => {
  console.error(`[collect-git] Error: ${error.message}`);
  process.exit(1);
});

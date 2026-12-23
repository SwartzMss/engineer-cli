#!/usr/bin/env node
/**
 * collect-gitlab.mjs — Read-only GitLab REST API v4 collector for dev-wrapped.
 * Pure Node.js ESM (Node 18.19+), zero third-party dependencies.
 *
 * Security notes:
 * - Only issues HTTP GET requests.
 * - Token is read exclusively from environment variables (never CLI args) and never written to output.
 */

import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

function printHelp() {
  console.log(`Usage: node collect-gitlab.mjs --base-url <url> [options]

Options:
  --base-url <url>        GitLab root URL (or env GITLAB_BASE_URL / GITLAB_URL)
  --token-env <ENV_NAME>  Env var holding read_api token (default: GITLAB_TOKEN / GITLAB_PRIVATE_TOKEN)
  --username <handle>     Target username (defaults to authenticated /api/v4/user)
  --project <id-or-path>  Restrict to specific project ID or path (repeatable)
  --since <YYYY-MM-DD>    Start date inclusive (default: Jan 1 of current year)
  --until <YYYY-MM-DD>    End date inclusive (default: today)
  --max-pages <n>         Max pages per list endpoint (default: 10, 100 items/page)
  --max-detail-mrs <n>    Max MRs to enrich with approvals/notes (default: 25)
  --timeout-ms <n>        Per-request timeout in ms (default: 15000)
  --out <path>            Write JSON output to file instead of stdout
  --help                  Show this help message`);
}

function parseArgs(argv) {
  const now = new Date();
  const year = now.getFullYear();
  const today = `${year}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

  const options = {
    baseUrl: process.env.GITLAB_BASE_URL || process.env.GITLAB_URL || "",
    tokenEnv: "",
    username: "",
    projects: [],
    since: `${year}-01-01`,
    until: today,
    maxPages: 10,
    maxDetailMrs: 25,
    timeoutMs: 15000,
    out: null,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else if (arg === "--base-url") {
      options.baseUrl = argv[++i] ?? "";
    } else if (arg === "--token-env") {
      options.tokenEnv = argv[++i] ?? "";
    } else if (arg === "--username") {
      options.username = argv[++i] ?? "";
    } else if (arg === "--project") {
      const value = argv[++i];
      if (!value) throw new Error("--project requires an ID or path.");
      options.projects.push(value);
    } else if (arg === "--since") {
      options.since = argv[++i] ?? "";
    } else if (arg === "--until") {
      options.until = argv[++i] ?? "";
    } else if (arg === "--max-pages") {
      options.maxPages = Math.max(1, Number.parseInt(argv[++i] ?? "10", 10) || 10);
    } else if (arg === "--max-detail-mrs") {
      options.maxDetailMrs = Math.max(0, Number.parseInt(argv[++i] ?? "25", 10) || 0);
    } else if (arg === "--timeout-ms") {
      options.timeoutMs = Math.max(1000, Number.parseInt(argv[++i] ?? "15000", 10) || 15000);
    } else if (arg === "--out") {
      options.out = argv[++i] ?? "";
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return options;
}

function resolveToken(tokenEnvName) {
  if (tokenEnvName) {
    const token = process.env[tokenEnvName];
    if (!token) {
      throw new Error(`Environment variable ${tokenEnvName} is not set. Create a read_api GitLab token and export it.`);
    }
    return token.trim();
  }
  const fallback = process.env.GITLAB_TOKEN || process.env.GITLAB_PRIVATE_TOKEN;
  if (!fallback) {
    throw new Error("Missing GitLab token. Set GITLAB_TOKEN (or GITLAB_PRIVATE_TOKEN) with read_api scope.");
  }
  return fallback.trim();
}

function isValidDateString(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function inDateRange(isoTimestamp, since, until) {
  if (!isoTimestamp || typeof isoTimestamp !== "string") return false;
  const datePart = isoTimestamp.slice(0, 10);
  return datePart >= since && datePart <= until;
}

function extractProjectName(item) {
  if (item?.references?.full) {
    const ref = String(item.references.full);
    const marker = ref.search(/[!#]\d+$/);
    if (marker > 0) return ref.slice(0, marker);
  }
  if (typeof item?.web_url === "string") {
    try {
      const parsed = new URL(item.web_url);
      const segments = parsed.pathname.split("/-/")[0].replace(/^\/+/, "");
      if (segments) return segments;
    } catch {
      // ignore malformed URL
    }
  }
  return item?.project_id ? `project-${item.project_id}` : "unknown-project";
}

function inferIssueType(labels) {
  const lower = labels.map((l) => String(l).toLowerCase());
  if (lower.some((l) => /incident|outage|sev|故障|线上/.test(l))) return "incident";
  if (lower.some((l) => /bug|defect|fix|缺陷|问题/.test(l))) return "bug";
  if (lower.some((l) => /feat|feature|enhancement|需求/.test(l))) return "feature";
  if (lower.some((l) => /task|chore|任务/.test(l))) return "task";
  return "other";
}

function inferIssueSeverity(labels) {
  const lower = labels.map((l) => String(l).toLowerCase());
  if (lower.some((l) => /\bp0\b|sev[:\-_ ]?0|sev[:\-_ ]?1|critical|blocker|致命|紧急/.test(l))) return "critical";
  if (lower.some((l) => /\bp1\b|sev[:\-_ ]?2|high|major|严重|高优/.test(l))) return "high";
  if (lower.some((l) => /\bp2\b|medium|normal|一般/.test(l))) return "medium";
  if (lower.some((l) => /\bp3\b|low|minor|轻微/.test(l))) return "low";
  return "unknown";
}

function createClient(baseUrl, token, timeoutMs) {
  const normalizedBase = baseUrl.replace(/\/+$/, "");

  async function getJson(pathWithQuery) {
    const url = `${normalizedBase}/api/v4${pathWithQuery}`;
    const response = await fetch(url, {
      method: "GET",
      headers: {
        "PRIVATE-TOKEN": token,
        Accept: "application/json",
        "User-Agent": "engineer-cli-dev-wrapped/1.0",
      },
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!response.ok) {
      const err = new Error(`GitLab API GET ${pathWithQuery} failed with HTTP ${response.status}`);
      err.status = response.status;
      throw err;
    }

    const data = await response.json();
    const nextPage = response.headers.get("x-next-page");
    return { data, nextPage: nextPage && nextPage.trim() ? nextPage.trim() : null };
  }

  async function getPaginated(basePath, params, maxPages) {
    const items = [];
    let page = "1";
    let pageCount = 0;

    while (page && pageCount < maxPages) {
      const search = new URLSearchParams({ ...params, per_page: "100", page });
      const { data, nextPage } = await getJson(`${basePath}?${search.toString()}`);
      if (!Array.isArray(data) || data.length === 0) break;
      items.push(...data);
      pageCount += 1;
      page = nextPage;
    }

    return { items, truncated: Boolean(page) };
  }

  return { getJson, getPaginated };
}

async function resolveTargetUser(client, explicitUsername) {
  if (explicitUsername) {
    const { data } = await client.getJson(`/users?username=${encodeURIComponent(explicitUsername)}`);
    if (Array.isArray(data) && data.length > 0) {
      return {
        id: data[0].id,
        username: data[0].username,
        name: data[0].name || data[0].username,
        email: data[0].public_email || data[0].email || "",
        isSelf: false,
      };
    }
    throw new Error(`GitLab user not found: ${explicitUsername}`);
  }
  const { data } = await client.getJson("/user");
  return {
    id: data.id,
    username: data.username,
    name: data.name || data.username,
    email: data.email || data.public_email || "",
    isSelf: true,
  };
}

async function fetchScopedList(client, projects, globalPath, projectPathBuilder, params, maxPages, warnings, label) {
  if (projects.length === 0) {
    const res = await client.getPaginated(globalPath, params, maxPages);
    if (res.truncated) {
      warnings.push(`GitLab ${label} 超过最大分页上限（${maxPages} 页），结果已按上限截断。`);
    }
    return res.items;
  }

  const all = [];
  for (const project of projects) {
    const encoded = encodeURIComponent(project);
    try {
      const res = await client.getPaginated(projectPathBuilder(encoded), params, maxPages);
      all.push(...res.items);
      if (res.truncated) {
        warnings.push(`项目 ${project} 的 ${label} 超过最大分页上限，已截断。`);
      }
    } catch (error) {
      warnings.push(`跳过项目 ${project} 的 ${label}（HTTP ${error.status ?? "ERR"}）。`);
    }
  }
  return all;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }
  if (!options.baseUrl) {
    throw new Error("Missing --base-url (or env GITLAB_BASE_URL). Run with --help for usage.");
  }
  if (!isValidDateString(options.since) || !isValidDateString(options.until)) {
    throw new Error("--since and --until must use YYYY-MM-DD format.");
  }
  if (options.since > options.until) {
    throw new Error(`--since (${options.since}) cannot be later than --until (${options.until}).`);
  }

  let baseUrlHost;
  try {
    baseUrlHost = new URL(options.baseUrl).host;
  } catch {
    throw new Error(`Invalid --base-url: ${options.baseUrl}`);
  }

  const token = resolveToken(options.tokenEnv);
  const client = createClient(options.baseUrl, token, options.timeoutMs);
  const warnings = [];

  const user = await resolveTargetUser(client, options.username);
  const updatedAfter = `${options.since}T00:00:00Z`;
  const createdBefore = `${options.until}T23:59:59Z`;

  // 1. Authored MRs
  const authoredParams = {
    ...(options.projects.length === 0 ? { scope: user.isSelf ? "created_by_me" : "all" } : {}),
    author_username: user.username,
    updated_after: updatedAfter,
    created_before: createdBefore,
    order_by: "updated_at",
    sort: "desc",
  };
  const rawAuthored = await fetchScopedList(
    client,
    options.projects,
    "/merge_requests",
    (p) => `/projects/${p}/merge_requests`,
    authoredParams,
    options.maxPages,
    warnings,
    "发起的 MR",
  );

  const authoredFiltered = rawAuthored.filter(
    (mr) => inDateRange(mr.created_at, options.since, options.until) || inDateRange(mr.merged_at, options.since, options.until),
  );

  // 2. Reviewed MRs (where user is assigned as reviewer)
  let rawReviewed = [];
  try {
    rawReviewed = await fetchScopedList(
      client,
      options.projects,
      "/merge_requests",
      (p) => `/projects/${p}/merge_requests`,
      {
        ...(options.projects.length === 0 ? { scope: "all" } : {}),
        reviewer_username: user.username,
        updated_after: updatedAfter,
        order_by: "updated_at",
        sort: "desc",
      },
      options.maxPages,
      warnings,
      "评审的 MR",
    );
  } catch (error) {
    warnings.push(`未能拉取 reviewer 维度 MR（HTTP ${error.status ?? "ERR"}），可能当前 GitLab 版本不支持 reviewer_username 过滤。`);
  }

  const reviewedFiltered = rawReviewed.filter(
    (mr) =>
      mr?.author?.username !== user.username &&
      (inDateRange(mr.updated_at, options.since, options.until) || inDateRange(mr.merged_at, options.since, options.until)),
  );

  // 3. Enrich top MRs with approvals & notes (bounded by maxDetailMrs)
  const mrDetailsBudget = options.maxDetailMrs;
  const authoredSortedForDetail = [...authoredFiltered].sort(
    (a, b) => (b.user_notes_count ?? 0) - (a.user_notes_count ?? 0),
  );
  const authoredDetailSet = new Set(
    authoredSortedForDetail.slice(0, Math.ceil(mrDetailsBudget * 0.6)).map((mr) => `${mr.project_id}:${mr.iid}`),
  );
  const reviewedDetailSet = new Set(
    reviewedFiltered.slice(0, Math.floor(mrDetailsBudget * 0.4)).map((mr) => `${mr.project_id}:${mr.iid}`),
  );

  const mergeRequests = [];
  for (const mr of authoredFiltered) {
    const key = `${mr.project_id}:${mr.iid}`;
    const reviewers = new Set((mr.reviewers ?? []).map((r) => r.name || r.username).filter(Boolean));
    const approvedBy = new Set();

    if (authoredDetailSet.has(key) && mr.project_id && mr.iid) {
      try {
        const { data: approvals } = await client.getJson(
          `/projects/${mr.project_id}/merge_requests/${mr.iid}/approvals`,
        );
        for (const entry of approvals?.approved_by ?? []) {
          const who = entry?.user?.name || entry?.user?.username;
          if (who) approvedBy.add(who);
        }
      } catch {
        // GitLab CE or restricted permissions may return 403/404; safely ignore
      }

      try {
        const { data: notes } = await client.getJson(
          `/projects/${mr.project_id}/merge_requests/${mr.iid}/notes?per_page=100`,
        );
        if (Array.isArray(notes)) {
          for (const note of notes) {
            if (note.system) continue;
            const who = note?.author?.name || note?.author?.username;
            if (who && note?.author?.username !== user.username) {
              reviewers.add(who);
            }
          }
        }
      } catch {
        // Safely ignore notes errors on individual MRs
      }
    }

    mergeRequests.push({
      id: String(mr.id),
      iid: Number(mr.iid),
      project: extractProjectName(mr),
      title: String(mr.title ?? "").trim(),
      state: String(mr.state ?? "opened"),
      createdAt: mr.created_at ?? null,
      mergedAt: mr.merged_at ?? null,
      updatedAt: mr.updated_at ?? null,
      userNotesCount: Number(mr.user_notes_count ?? 0),
      labels: Array.isArray(mr.labels) ? mr.labels : [],
      reviewers: [...reviewers],
      approvedBy: [...approvedBy],
      author: mr?.author?.name || mr?.author?.username || user.name,
    });
  }

  const reviewedMergeRequests = [];
  for (const mr of reviewedFiltered) {
    const key = `${mr.project_id}:${mr.iid}`;
    let commentsGiven = 0;
    let approved = false;

    if (reviewedDetailSet.has(key) && mr.project_id && mr.iid) {
      try {
        const { data: approvals } = await client.getJson(
          `/projects/${mr.project_id}/merge_requests/${mr.iid}/approvals`,
        );
        approved = (approvals?.approved_by ?? []).some(
          (entry) => entry?.user?.username === user.username,
        );
      } catch {
        // Safely ignore
      }

      try {
        const { data: notes } = await client.getJson(
          `/projects/${mr.project_id}/merge_requests/${mr.iid}/notes?per_page=100`,
        );
        if (Array.isArray(notes)) {
          commentsGiven = notes.filter(
            (n) => !n.system && n?.author?.username === user.username,
          ).length;
        }
      } catch {
        // Safely ignore
      }
    }

    reviewedMergeRequests.push({
      id: String(mr.id),
      iid: Number(mr.iid),
      project: extractProjectName(mr),
      title: String(mr.title ?? "").trim(),
      author: mr?.author?.name || mr?.author?.username || "unknown",
      mergedAt: mr.merged_at ?? null,
      commentsGiven,
      approved,
    });
  }

  // 4. GitLab Issues assigned to user (mapped straight to unified issues[] schema)
  let issues = [];
  try {
    const rawIssues = await fetchScopedList(
      client,
      options.projects,
      "/issues",
      (p) => `/projects/${p}/issues`,
      {
        ...(options.projects.length === 0 ? { scope: user.isSelf ? "assigned_to_me" : "all" } : {}),
        assignee_username: user.username,
        updated_after: updatedAfter,
        order_by: "updated_at",
        sort: "desc",
      },
      options.maxPages,
      warnings,
      "GitLab Issues",
    );

    issues = rawIssues
      .filter(
        (issue) =>
          inDateRange(issue.created_at, options.since, options.until) ||
          inDateRange(issue.closed_at, options.since, options.until),
      )
      .map((issue) => {
        const labels = Array.isArray(issue.labels) ? issue.labels : [];
        const collaborators = new Set();
        if (issue?.author?.username && issue.author.username !== user.username) {
          collaborators.add(issue.author.name || issue.author.username);
        }
        for (const assignee of issue.assignees ?? []) {
          if (assignee?.username && assignee.username !== user.username) {
            collaborators.add(assignee.name || assignee.username);
          }
        }
        return {
          id: String(issue.id),
          key: `#${issue.iid}`,
          project: extractProjectName(issue),
          title: String(issue.title ?? "").trim(),
          type: inferIssueType(labels),
          severity: inferIssueSeverity(labels),
          status: issue.state === "closed" ? "closed" : "open",
          createdAt: issue.created_at ?? null,
          resolvedAt: issue.closed_at ?? null,
          reopenCount: 0,
          commentCount: Number(issue.user_notes_count ?? 0),
          linkedCommits: [],
          linkedMrs: [],
          collaborators: [...collaborators],
          labels,
          source: "gitlab",
        };
      });
  } catch (error) {
    warnings.push(`未能拉取 GitLab Issues（HTTP ${error.status ?? "ERR"}），已跳过。`);
  }

  const payload = {
    schemaVersion: "1.0",
    sourceType: "gitlab",
    sourceLabel: `GitLab (${baseUrlHost})`,
    collectedAt: new Date().toISOString(),
    period: { since: options.since, until: options.until },
    user: {
      displayName: user.name,
      handle: user.username,
      emails: user.email ? [user.email] : [],
    },
    meta: {
      baseUrlHost,
      projectsFilter: options.projects,
    },
    mergeRequests,
    reviewedMergeRequests,
    issues,
    warnings,
  };

  const json = `${JSON.stringify(payload, null, 2)}\n`;
  if (options.out) {
    const outPath = resolve(options.out);
    await mkdir(dirname(outPath), { recursive: true });
    await writeFile(outPath, json, "utf8");
    console.error(
      `[collect-gitlab] Collected ${mergeRequests.length} authored MR(s), ${reviewedMergeRequests.length} reviewed MR(s), ${issues.length} issue(s) -> ${outPath}`,
    );
  } else {
    process.stdout.write(json);
  }
}

main().catch((error) => {
  console.error(`[collect-gitlab] Error: ${error.message}`);
  process.exit(1);
});

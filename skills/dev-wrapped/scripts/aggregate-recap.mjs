#!/usr/bin/env node
/**
 * aggregate-recap.mjs — Multi-source recap aggregator for dev-wrapped.
 * Pure Node.js ESM (Node 18.19+), zero third-party dependencies.
 *
 * Accepts any combination of Git, GitLab, Issue-provider, or custom Provider JSON files
 * matching references/data-schema.md, and emits:
 * - recap.json (canonical analytics + emotional clues + persona + achievements)
 * - optional terminal-receipt.txt (plain-text receipt preview)
 * - optional perf-summary.md (dual-mode objective year-end review draft)
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { loadPersonaPack, CAST_NAMES, matchCharacter } from "./lib/character.mjs";

const LANGUAGE_MAP = {
  ".ts": "TypeScript",
  ".tsx": "TypeScript",
  ".js": "JavaScript",
  ".mjs": "JavaScript",
  ".cjs": "JavaScript",
  ".jsx": "JavaScript",
  ".cpp": "C++",
  ".cc": "C++",
  ".cxx": "C++",
  ".hpp": "C++",
  ".hh": "C++",
  ".c": "C",
  ".h": "C/C++ Header",
  ".py": "Python",
  ".go": "Go",
  ".rs": "Rust",
  ".java": "Java",
  ".kt": "Kotlin",
  ".swift": "Swift",
  ".cs": "C#",
  ".vue": "Vue",
  ".html": "HTML",
  ".css": "CSS",
  ".scss": "SCSS",
  ".sh": "Shell",
  ".ps1": "PowerShell",
  ".sql": "SQL",
  ".md": "Markdown",
  ".json": "JSON",
  ".yaml": "YAML",
  ".yml": "YAML",
  ".toml": "TOML",
  ".xml": "XML",
  "dockerfile": "Docker",
  "cmakelists.txt": "CMake",
  "makefile": "Make",
};

const KEYWORD_RULES = [
  { key: "fix", label: "fix / 修复", pattern: /\b(fix|bugfix|hotfix)\b|修复|解决|兜底|修正/i },
  { key: "feat", label: "feat / 新功能", pattern: /\b(feat|feature|add)\b|新增|支持|实现/i },
  { key: "refactor", label: "refactor / 重构", pattern: /\b(refactor|clean|simplify)\b|重构|整理|清理|拆分/i },
  { key: "perf", label: "perf / 优化", pattern: /\b(perf|optimi[sz]e)\b|优化|提速|降耗/i },
  { key: "test", label: "test / 测试", pattern: /\b(test|spec)\b|单测|测试|校验/i },
  { key: "docs", label: "docs / 文档", pattern: /\b(docs?|readme)\b|文档|注释|说明/i },
  { key: "revert", label: "revert / 回滚", pattern: /\brevert\b|回滚|撤销/i },
  { key: "wip", label: "wip / 暂存", pattern: /\b(wip|tmp|temp)\b|暂存|调试/i },
];

const SEVERITY_WEIGHT = {
  critical: 18,
  high: 10,
  medium: 4,
  low: 1,
  unknown: 2,
};

function printHelp() {
  console.log(`Usage: node aggregate-recap.mjs --input <source.json> [options]

Options:
  --input <path>          Provider JSON file (repeatable; git/gitlab/issues/custom)
  --period-label <text>   Display label for this recap (e.g. "2026 年度代码记忆")
  --display-name <text>   Override engineer display name
  --cast <default|${CAST_NAMES.join("|")}> Optional character portrait cast (default: default)
  --persona-pack <path>   Custom JSON persona pack file (overrides --cast)
  --character <id>        Force a specific hero ID from the selected cast
  --safe                  Strict anonymization: strip raw repo/MR/issue/colleague names
  --out <path>            Output path for recap.json (default: stdout)
  --receipt-out <path>    Optional path to write terminal receipt text
  --perf-out <path>       Optional path to write objective year-end summary Markdown
  --help                  Show this help message`);
}

function parseArgs(argv) {
  const options = {
    inputs: [],
    periodLabel: "",
    displayName: "",
    cast: "default",
    personaPack: null,
    character: null,
    safe: false,
    out: null,
    receiptOut: null,
    perfOut: null,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else if (arg === "--input" || arg === "-i") {
      const value = argv[++i];
      if (!value) throw new Error("--input requires a JSON file path.");
      options.inputs.push(value);
    } else if (arg === "--period-label") {
      options.periodLabel = argv[++i] ?? "";
    } else if (arg === "--display-name") {
      options.displayName = argv[++i] ?? "";
    } else if (arg === "--cast") {
      options.cast = (argv[++i] ?? "").toLowerCase();
    } else if (arg === "--persona-pack") {
      options.personaPack = argv[++i] ?? null;
    } else if (arg === "--character") {
      options.character = argv[++i] ?? null;
    } else if (arg === "--safe") {
      options.safe = true;
    } else if (arg === "--out") {
      options.out = argv[++i] ?? null;
    } else if (arg === "--receipt-out") {
      options.receiptOut = argv[++i] ?? null;
    } else if (arg === "--perf-out") {
      options.perfOut = argv[++i] ?? null;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return options;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, Math.round(value)));
}

function daysBetween(dateStrA, dateStrB) {
  const a = Date.parse(`${dateStrA.slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${dateStrB.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.max(0, Math.round((b - a) / 86400000));
}

function computeStreaks(sortedDates) {
  if (sortedDates.length === 0) {
    return {
      longestStreakDays: 0,
      longestStreakRange: null,
      quietestGapDays: 0,
      quietestGapRange: null,
    };
  }

  let bestStreak = 1;
  let bestStart = sortedDates[0];
  let bestEnd = sortedDates[0];

  let curStreak = 1;
  let curStart = sortedDates[0];

  let maxGap = 0;
  let gapStart = null;
  let gapEnd = null;

  for (let i = 1; i < sortedDates.length; i += 1) {
    const prev = sortedDates[i - 1];
    const curr = sortedDates[i];
    const diff = daysBetween(prev, curr);

    if (diff === 1) {
      curStreak += 1;
      if (curStreak > bestStreak) {
        bestStreak = curStreak;
        bestStart = curStart;
        bestEnd = curr;
      }
    } else {
      const restDays = diff - 1;
      if (restDays > maxGap) {
        maxGap = restDays;
        gapStart = prev;
        gapEnd = curr;
      }
      curStreak = 1;
      curStart = curr;
    }
  }

  return {
    longestStreakDays: bestStreak,
    longestStreakRange: `${bestStart} ~ ${bestEnd}`,
    quietestGapDays: maxGap,
    quietestGapRange: gapStart && gapEnd ? `${gapStart} ~ ${gapEnd}` : null,
  };
}

function nightDepthScore(hour, minute) {
  // 04:59 -> deepest late-night coder moment; 00:00-05:59 ranked above 22:00-23:59
  if (hour >= 0 && hour < 6) {
    return 1000 + hour * 60 + minute;
  }
  if (hour >= 22) {
    return (hour - 22) * 60 + minute;
  }
  return -1;
}

function indexToLetter(index) {
  let n = index;
  let label = "";
  do {
    label = String.fromCharCode(65 + (n % 26)) + label;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return label;
}

function buildMonthlySeries(since, until, commits, mrs, issues) {
  const startMonth = since ? since.slice(0, 7) : "";
  const endMonth = until ? until.slice(0, 7) : "";
  const monthMap = new Map();

  if (/^\d{4}-\d{2}$/.test(startMonth) && /^\d{4}-\d{2}$/.test(endMonth) && startMonth <= endMonth) {
    let [y, m] = startMonth.split("-").map(Number);
    const [ey, em] = endMonth.split("-").map(Number);
    let guard = 0;
    while ((y < ey || (y === ey && m <= em)) && guard < 24) {
      const key = `${y}-${String(m).padStart(2, "0")}`;
      monthMap.set(key, { month: key, commits: 0, mrs: 0, issues: 0 });
      m += 1;
      if (m > 12) {
        m = 1;
        y += 1;
      }
      guard += 1;
    }
  }

  const ensure = (month) => {
    if (!month || !/^\d{4}-\d{2}$/.test(month)) return null;
    if (!monthMap.has(month)) {
      monthMap.set(month, { month, commits: 0, mrs: 0, issues: 0 });
    }
    return monthMap.get(month);
  };

  for (const c of commits) {
    const slot = ensure(c.localDate?.slice(0, 7));
    if (slot) slot.commits += 1;
  }
  for (const mr of mrs) {
    const date = mr.mergedAt || mr.createdAt;
    const slot = ensure(date?.slice(0, 7));
    if (slot) slot.mrs += 1;
  }
  for (const issue of issues) {
    const date = issue.resolvedAt || issue.createdAt;
    const slot = ensure(date?.slice(0, 7));
    if (slot) slot.issues += 1;
  }

  return [...monthMap.values()].sort((a, b) => a.month.localeCompare(b.month));
}

function chooseBossFight(issues, mergeRequests, commits, repoAliasMap) {
  const safeRepoOf = (repo) => repoAliasMap.get(repo) ?? "核心模块";

  // Priority 1: Real issue tracker / GitLab issues
  if (issues.length > 0) {
    const resolved = issues.filter((i) => i.status === "resolved" || i.status === "closed");
    const pool = resolved.length > 0 ? resolved : issues;
    let best = null;
    let bestScore = -1;

    for (const issue of pool) {
      const duration =
        issue.createdAt && issue.resolvedAt
          ? Math.max(1, daysBetween(issue.createdAt, issue.resolvedAt))
          : 1;
      const linkedCommitsCount = (issue.linkedCommits ?? []).length;
      const reopen = Number(issue.reopenCount ?? 0);
      const comments = Number(issue.commentCount ?? 0);
      const sevWeight = SEVERITY_WEIGHT[issue.severity] ?? 2;
      const score = duration * 1.5 + reopen * 8 + linkedCommitsCount * 3 + comments * 0.8 + sevWeight;

      if (score > bestScore) {
        bestScore = score;
        best = { issue, duration, linkedCommitsCount, reopen, comments };
      }
    }

    if (best) {
      const { issue, duration, linkedCommitsCount, reopen, comments } = best;
      const safeProject = safeRepoOf(issue.project);
      const sevText =
        issue.severity === "critical"
          ? "P0 级高危"
          : issue.severity === "high"
            ? "高优"
            : "疑难";
      const safeTitle = `年度 1 号硬骨头（${sevText}${issue.type === "incident" ? "线上故障" : "问题单"}）`;
      const parts = [`历时 ${duration} 天`];
      if (linkedCommitsCount > 0) parts.push(`关联 ${linkedCommitsCount} 次提交`);
      if (reopen > 0) parts.push(`历经 ${reopen} 次拉锯重开`);
      if (comments > 0) parts.push(`${comments} 条定位讨论`);
      const trail = parts.join(" · ");

      return {
        hasIssueData: true,
        source: issue.source || "issues",
        key: issue.key || issue.id,
        safeKey: "#BOSS-01",
        project: issue.project,
        safeProject,
        title: issue.title,
        safeTitle,
        durationDays: duration,
        linkedCommits: linkedCommitsCount,
        commentCount: comments,
        reopenCount: reopen,
        severity: issue.severity || "unknown",
        resolvedDate: issue.resolvedAt ? issue.resolvedAt.slice(0, 10) : null,
        summary: `${issue.key}（${issue.project}）：${trail}，最终由你亲手画上句号。`,
        safeSummary: `${safeTitle}（${safeProject}）：${trail}，最终由你亲手画上句号。`,
      };
    }
  }

  // Priority 2: Fallback to highest-discussion / longest-iterated GitLab MR
  if (mergeRequests.length > 0) {
    let bestMr = null;
    let bestScore = -1;
    for (const mr of mergeRequests) {
      const duration =
        mr.createdAt && mr.mergedAt ? Math.max(1, daysBetween(mr.createdAt, mr.mergedAt)) : 1;
      const notes = Number(mr.userNotesCount ?? 0);
      const score = notes * 2 + duration * 1.2 + (mr.state === "merged" ? 5 : 0);
      if (score > bestScore) {
        bestScore = score;
        bestMr = { mr, duration, notes };
      }
    }
    if (bestMr) {
      const { mr, duration, notes } = bestMr;
      const safeProject = safeRepoOf(mr.project);
      const trail = `历时 ${duration} 天${notes > 0 ? ` · ${notes} 条评审讨论` : ""}`;
      return {
        hasIssueData: false,
        source: "gitlab-mr",
        key: `!${mr.iid}`,
        safeKey: "!MR-TOP",
        project: mr.project,
        safeProject,
        title: mr.title,
        safeTitle: "年度最具分量的一次 MR 合并战役",
        durationDays: duration,
        linkedCommits: 0,
        commentCount: notes,
        reopenCount: 0,
        severity: "unknown",
        resolvedDate: mr.mergedAt ? mr.mergedAt.slice(0, 10) : null,
        summary: `MR !${mr.iid}（${mr.project}）：${trail}，一路打磨到顺利合入。`,
        safeSummary: `年度重点合并请求（${safeProject}）：${trail}，一路打磨到顺利合入。`,
      };
    }
  }

  // Priority 3: Fallback to local Git single-day / high-churn commit sprint
  if (commits.length > 0) {
    const byDayRepo = new Map();
    for (const c of commits) {
      const key = `${c.localDate}::${c.repo}`;
      const prev = byDayRepo.get(key) ?? {
        date: c.localDate,
        repo: c.repo,
        count: 0,
        churn: 0,
        sampleSubject: c.subject,
      };
      prev.count += 1;
      prev.churn += c.additions + c.deletions;
      byDayRepo.set(key, prev);
    }
    const peak = [...byDayRepo.values()].sort(
      (a, b) => b.count * 100 + b.churn - (a.count * 100 + a.churn),
    )[0];
    if (peak) {
      const safeProject = safeRepoOf(peak.repo);
      return {
        hasIssueData: false,
        source: "git-sprint",
        key: peak.date,
        safeKey: peak.date,
        project: peak.repo,
        safeProject,
        title: `${peak.date} 单日高能攻坚（${peak.count} 次提交）`,
        safeTitle: `${peak.date} 单日高能攻坚（${peak.count} 次提交）`,
        durationDays: 1,
        linkedCommits: peak.count,
        commentCount: 0,
        reopenCount: 0,
        severity: "unknown",
        resolvedDate: peak.date,
        summary: `${peak.date} 在 ${peak.repo} 连续推进 ${peak.count} 次提交（变更 ${peak.churn.toLocaleString()} 行），火力全开。`,
        safeSummary: `${peak.date} 在 ${safeProject} 连续推进 ${peak.count} 次提交（变更 ${peak.churn.toLocaleString()} 行），火力全开。`,
      };
    }
  }

  return null;
}

function derivePersona(summary, rhythm, codeStyle, collaboration, bossFight) {
  if (summary.highSeverityIssuesResolved >= 3) {
    return {
      id: "incident-shield",
      title: "高优排雷手",
      badge: "SSR · 稳态守护者",
      subtitle: "越是棘手的现场，越能看出你的定力",
      oneLiner: `全年亲手拆解 ${summary.highSeverityIssuesResolved} 个高优/致命问题单，你是团队最踏实的定海神针。`,
      safeOneLiner: `全年亲手拆解 ${summary.highSeverityIssuesResolved} 个高优/致命问题单，你是团队最踏实的定海神针。`,
    };
  }
  if (summary.deletions > summary.additions && summary.deletions >= 200) {
    return {
      id: "code-minimalist",
      title: "代码断舍离大师",
      badge: "SSR · 架构清道夫",
      subtitle: "删掉冗余的勇气，比堆砌新代码更稀缺",
      oneLiner: `删掉的 ${summary.deletions.toLocaleString()} 行超过了新增的 ${summary.additions.toLocaleString()} 行，替未来的自己省下无数排障夜晚。`,
      safeOneLiner: `删掉的 ${summary.deletions.toLocaleString()} 行超过了新增的 ${summary.additions.toLocaleString()} 行，替未来的自己省下无数排障夜晚。`,
    };
  }
  if (rhythm.archetype === "深夜灵感流" && rhythm.lateNightCommits >= 5) {
    return {
      id: "night-watch",
      title: "深夜守夜人",
      badge: "SR · 静谧灵感派",
      subtitle: "当世界安静下来，你的思路反而最清晰",
      oneLiner: `有 ${rhythm.lateNightCommits} 次提交落在夜深人静之后，愿来年少一点兜底救火，多一点准点好梦。`,
      safeOneLiner: `有 ${rhythm.lateNightCommits} 次提交落在夜深人静之后，愿来年少一点兜底救火，多一点准点好梦。`,
    };
  }
  if (summary.reviewsGiven >= 10 && collaboration.hasCollabData) {
    return {
      id: "review-lighthouse",
      title: "代码评审灯塔",
      badge: "SSR · 团队共振者",
      subtitle: "写好自己的代码，也照亮身边的伙伴",
      oneLiner: `全年参与 ${summary.reviewsGiven} 次代码评审，你的每一条建议都在悄悄抬高团队的工程下限。`,
      safeOneLiner: `全年参与 ${summary.reviewsGiven} 次代码评审，你的每一条建议都在悄悄抬高团队的工程下限。`,
    };
  }
  if (codeStyle.styleTag === "外科手术刀") {
    return {
      id: "precision-surgeon",
      title: "外科手术刀",
      badge: "SR · 精准微操派",
      subtitle: "落刀精准、克制干净，绝不轻易惊动无关代码",
      oneLiner: `平均每次提交仅改动 ${codeStyle.avgCommitLines} 行，小步快跑、清晰可控，是让评审者最舒服的节奏。`,
      safeOneLiner: `平均每次提交仅改动 ${codeStyle.avgCommitLines} 行，小步快跑、清晰可控，是让评审者最舒服的节奏。`,
    };
  }
  if (bossFight && bossFight.durationDays >= 7) {
    return {
      id: "boss-slayer",
      title: "硬骨头终结者",
      badge: "SSR · 死磕根因派",
      subtitle: "不绕路、不凑合，把难题啃到底",
      oneLiner: "面对缠斗多日的棘手战役，你选择一步步追到根因，而不是打个临时补丁草草收场。",
      safeOneLiner: "面对缠斗多日的棘手战役，你选择一步步追到根因，而不是打个临时补丁草草收场。",
    };
  }
  return {
    id: "steady-keeper",
    title: "稳健守门员",
    badge: "SR · 长期主义派",
    subtitle: "安静推进、稳步落地，时间会记住每一次提交",
    oneLiner: `在 ${summary.activeDays} 个活跃的日子里留下 ${summary.totalCommits} 次足迹，平凡的坚持往往最有力量。`,
    safeOneLiner: `在 ${summary.activeDays} 个活跃的日子里留下 ${summary.totalCommits} 次足迹，平凡的坚持往往最有力量。`,
  };
}

function buildDefaultLetter(summary, rhythm, codeStyle, collaboration, bossFight, safeOnly) {
  const lines = [];
  const repoLabel =
    codeStyle.topRepos.length > 0
      ? safeOnly
        ? `${summary.reposCount} 个工程仓库`
        : `${summary.reposCount} 个仓库（最常驻扎在 ${codeStyle.topRepos[0].name}）`
      : "你的代码世界";

  lines.push(
    `这一周期里，你在 ${repoLabel} 度过了 ${summary.activeDays} 个编码日，累计留下 ${summary.totalCommits} 次提交。`,
  );

  if (summary.deletions > summary.additions && summary.deletions > 0) {
    lines.push("更难得的是，你删掉的冗余代码比新增的还多——克制的减法是资深工程师最体面的浪漫。");
  } else if (summary.mrsMerged > 0 || summary.issuesResolved > 0) {
    const pieces = [];
    if (summary.mrsMerged > 0) pieces.push(`顺利合入 ${summary.mrsMerged} 个 MR`);
    if (summary.issuesResolved > 0) pieces.push(`亲手解决 ${summary.issuesResolved} 张问题单`);
    lines.push(`一路走来，你${pieces.join("，并")}，把一个个棘手的想法与隐患落成了稳定的线上版本。`);
  }

  if (bossFight) {
    lines.push(
      bossFight.hasIssueData
        ? `今年最难啃的一块硬骨头历时 ${bossFight.durationDays} 天，你没有绕路，而是把它彻底画上了句号。`
        : `在年度最集中的那场攻坚战里，你稳扎稳打完成了关键推进。`,
    );
  }

  if (collaboration.topPartners.length > 0) {
    const partner = collaboration.topPartners[0];
    const pName = safeOnly ? partner.safeName : partner.name;
    lines.push(`并肩作战最多的「年度搭子」是 ${pName}（共同互动 ${partner.interactions} 次），好代码从来不是孤军奋战。`);
  } else if (rhythm.quietestGapDays >= 7) {
    lines.push(`全年也留出了最长 ${rhythm.quietestGapDays} 天的安静蓄力期，张弛有度才走得更远。`);
  }

  return lines.join("");
}

function buildAchievements(summary, rhythm, codeStyle, collaboration, bossFight) {
  const list = [];

  if (summary.deletions > summary.additions && summary.deletions >= 100) {
    list.push({
      id: "clean-slayer",
      icon: "🧹",
      title: "代码断舍离",
      subtitle: "删减大于新增",
      detail: `净减 ${(summary.deletions - summary.additions).toLocaleString()} 行冗余代码`,
      safeDetail: `净减 ${(summary.deletions - summary.additions).toLocaleString()} 行冗余代码`,
      rarity: "SSR",
    });
  }

  if (bossFight) {
    list.push({
      id: "boss-crusher",
      icon: "🛡️",
      title: bossFight.hasIssueData ? "硬骨头终结者" : "高能攻坚手",
      subtitle: bossFight.hasIssueData ? `攻克 ${bossFight.key}` : "年度重点战役",
      safeSubtitle: bossFight.hasIssueData ? "攻克年度高优硬骨头" : "年度重点战役",
      detail: bossFight.summary,
      safeDetail: bossFight.safeSummary,
      rarity: "SSR",
    });
  }

  if (rhythm.fridayAfternoonCommits === 0 && summary.totalCommits >= 10) {
    list.push({
      id: "friday-zen",
      icon: "🧘",
      title: "周五稳健派",
      subtitle: "绝不在周五下午冒险",
      detail: "周五 14:00 后 0 提交，守护周末和平",
      safeDetail: "周五 14:00 后 0 提交，守护周末和平",
      rarity: "SR",
    });
  } else if (rhythm.fridayAfternoonCommits >= 3) {
    list.push({
      id: "friday-warrior",
      icon: "🔥",
      title: "周五下午战神",
      subtitle: "收官从不手软",
      detail: `周五 14:00 后完成 ${rhythm.fridayAfternoonCommits} 次提交`,
      safeDetail: `周五 14:00 后完成 ${rhythm.fridayAfternoonCommits} 次提交`,
      rarity: "SR",
    });
  }

  if (rhythm.longestStreakDays >= 3) {
    list.push({
      id: "streak-master",
      icon: "⚡",
      title: `连续在线 ${rhythm.longestStreakDays} 天`,
      subtitle: "年度最长心流连击",
      detail: `连击区间：${rhythm.longestStreakRange}`,
      safeDetail: `连击区间：${rhythm.longestStreakRange}`,
      rarity: rhythm.longestStreakDays >= 7 ? "SSR" : "SR",
    });
  }

  if (rhythm.latestNightSpot) {
    list.push({
      id: "night-light",
      icon: "🌙",
      title: "深夜微光",
      subtitle: `最晚足迹 ${rhythm.latestNightSpot.time}`,
      detail: `${rhythm.latestNightSpot.date} ${rhythm.latestNightSpot.time} 在 ${rhythm.latestNightSpot.repo} 留下提交`,
      safeDetail: `${rhythm.latestNightSpot.date} ${rhythm.latestNightSpot.time} 在 ${rhythm.latestNightSpot.safeRepo} 留下提交`,
      rarity: "SR",
    });
  }

  if (collaboration.topPartners.length > 0) {
    const top = collaboration.topPartners[0];
    list.push({
      id: "best-partner",
      icon: "🤝",
      title: "年度黄金搭子",
      subtitle: `${top.interactions} 次并肩协作`,
      detail: `与 ${top.name} 在评审与问题攻坚中配合最默契`,
      safeDetail: `与 ${top.safeName} 在评审与问题攻坚中配合最默契`,
      rarity: "SSR",
    });
  }

  if (rhythm.quietestGapDays >= 5) {
    list.push({
      id: "recharge-award",
      icon: "🌿",
      title: "认真蓄力奖",
      subtitle: `最长留白 ${rhythm.quietestGapDays} 天`,
      detail: `${rhythm.quietestGapRange} 好好放空，也是优秀工程师的必修课`,
      safeDetail: `${rhythm.quietestGapRange} 好好放空，也是优秀工程师的必修课`,
      rarity: "R",
    });
  }

  if (list.length < 3 && codeStyle.topLanguages.length > 0) {
    const lang = codeStyle.topLanguages[0];
    list.push({
      id: "main-craft",
      icon: "🛠️",
      title: `${lang.label} 主力匠人`,
      subtitle: `占比 ${lang.share}%`,
      detail: `最顺手的武器是 ${lang.label}，贯穿全年 ${lang.files} 次文件变更`,
      safeDetail: `最顺手的武器是 ${lang.label}，贯穿全年 ${lang.files} 次文件变更`,
      rarity: "R",
    });
  }

  return list.slice(0, 6);
}

function buildTerminalReceipt(recap, safeMode) {
  const width = 46;
  const hr = "=".repeat(width);
  const dash = "-".repeat(width);
  const userName = safeMode ? recap.meta.user.safeName : recap.meta.user.displayName;
  const s = recap.summary;
  const r = recap.rhythm;

  const row = (label, value) => {
    const left = `  ${label}`;
    const right = `${value}  `;
    const pad = Math.max(1, width - left.length - right.length);
    return `${left}${".".repeat(pad)}${right}`;
  };

  const lines = [
    hr,
    `  DEV WRAPPED RECEIPT  //  ${recap.meta.period.label}`,
    `  ENGINEER: ${userName}   (${recap.meta.period.since} ~ ${recap.meta.period.until})`,
    hr,
    `  PERSONA : [${recap.persona.title}]  ${recap.persona.badge}`,
    ...(recap.character
      ? [`  HERO    : ${recap.character.name}${recap.character.alias ? ` (${recap.character.alias})` : ""} · ${recap.character.matchScore}%`]
      : []),
    ...(recap.character?.battle && recap.character.teamwork
      ? [`  隐藏：${recap.character.runnerUp.name} · 战斗：${recap.character.battle.name} · 团队：${recap.character.teamwork.name}`]
      : []),
    `  RHYTHM  : ${r.archetype} (Peak ${r.peakHourRange})`,
    dash,
    row("ACTIVE DAYS", `${s.activeDays} days`),
    row("COMMITS", `${s.totalCommits}`),
    row("LINES ADDED", `+${s.additions.toLocaleString()}`),
    row("LINES DELETED", `-${s.deletions.toLocaleString()}`),
    row("REPOSITORIES", `${s.reposCount}`),
  ];

  if (s.mrsAuthored > 0 || s.reviewsGiven > 0) {
    lines.push(row("MRs MERGED", `${s.mrsMerged} / ${s.mrsAuthored}`));
    lines.push(row("REVIEWS GIVEN", `${s.reviewsGiven}`));
  }
  if (s.issuesResolved > 0) {
    lines.push(row("ISSUES RESOLVED", `${s.issuesResolved} (High: ${s.highSeverityIssuesResolved})`));
  }
  lines.push(row("LONGEST STREAK", `${r.longestStreakDays} days`));
  lines.push(row("FRIDAY PM PUSH", `${r.fridayAfternoonCommits}`));

  if (recap.collaboration.topPartners.length > 0) {
    const top = recap.collaboration.topPartners[0];
    lines.push(row("TOP PARTNER", `${safeMode ? top.safeName : top.name} (${top.interactions})`));
  }

  lines.push(dash);
  if (recap.bossFight) {
    lines.push("  BOSS FIGHT:");
    lines.push(`  ${safeMode ? recap.bossFight.safeSummary : recap.bossFight.summary}`);
    lines.push(dash);
  }
  lines.push(`  "${safeMode ? recap.persona.safeOneLiner : recap.persona.oneLiner}"`);
  lines.push(dash);
  lines.push(`  WISH: ${recap.persona.closingWish}`);
  lines.push(`  MODE: ${safeMode ? "SAFE / ANONYMIZED" : "PERSONAL (CONTAINS REPO NAMES)"}`);
  lines.push("  |||| ||| || |||| | ||| || |||| ||| ||||");
  lines.push(hr);

  return `${lines.join("\n")}\n`;
}

function buildPerfSummaryMarkdown(recap, rawMergeRequests, rawIssues) {
  const s = recap.summary;
  const lines = [
    `# 工程交付与复盘素材草稿（${recap.meta.period.label}）`,
    "",
    `> 统计周期：${recap.meta.period.since} ~ ${recap.meta.period.until} ｜ 数据来源：${recap.meta.sources.map((src) => src.label).join("、")}`,
    "> 说明：本草稿基于只读工程记录客观汇总，可直接筛选润色后用于年终总结或述职材料。",
    "",
    "## 1. 核心交付概览",
    "",
    `- **有效提交**：${s.totalCommits} 次（覆盖 ${s.activeDays} 个活跃日、${s.reposCount} 个代码仓）`,
    `- **代码演进**：新增 +${s.additions.toLocaleString()} 行 / 清理 -${s.deletions.toLocaleString()} 行（已自动剔除 ${s.noiseFilesFiltered} 次锁文件与生成产物噪音）`,
  ];

  if (s.mrsAuthored > 0 || s.reviewsGiven > 0) {
    lines.push(`- **代码合并与评审**：主导合入 MR ${s.mrsMerged} / ${s.mrsAuthored} 个；参与团队代码评审 ${s.reviewsGiven} 次`);
  }
  if (s.issuesResolved > 0) {
    lines.push(`- **问题单闭环**：解决/关闭问题单 ${s.issuesResolved} 张（其中高优/致命级 ${s.highSeverityIssuesResolved} 张）`);
  }

  let sectionNo = 2;
  const commitRepos = recap.codeStyle.topRepos.filter((r) => r.commits > 0).slice(0, 8);
  if (commitRepos.length > 0) {
    lines.push("", `## ${sectionNo}. 主要负责仓库分布`, "", "| 仓库 | 提交数 | 占比 | 新增行 | 删除行 |", "| --- | ---: | ---: | ---: | ---: |");
    sectionNo += 1;
    for (const repo of commitRepos) {
      const label = recap.meta.strictSafe ? repo.safeName : repo.name;
      lines.push(
        `| ${label} | ${repo.commits} | ${repo.share}% | +${repo.additions.toLocaleString()} | -${repo.deletions.toLocaleString()} |`,
      );
    }
  }

  const mergedMrs = rawMergeRequests.filter((mr) => mr.state === "merged").slice(0, 15);
  if (mergedMrs.length > 0 && !recap.meta.strictSafe) {
    lines.push("", `## ${sectionNo}. 已合入重点 MR 清单（按活跃度/时间节选）`, "");
    sectionNo += 1;
    for (const mr of mergedMrs) {
      const mergedDate = mr.mergedAt ? mr.mergedAt.slice(0, 10) : "-";
      lines.push(`- \`${mr.project}\` !${mr.iid} **${mr.title}**（合入：${mergedDate}，讨论：${mr.userNotesCount}）`);
    }
  }

  const closedIssues = rawIssues
    .filter((i) => i.status === "resolved" || i.status === "closed")
    .sort((a, b) => (SEVERITY_WEIGHT[b.severity] ?? 0) - (SEVERITY_WEIGHT[a.severity] ?? 0))
    .slice(0, 15);
  if (closedIssues.length > 0 && !recap.meta.strictSafe) {
    lines.push("", `## ${sectionNo}. 重点疑难问题攻关清单`, "");
    sectionNo += 1;
    for (const issue of closedIssues) {
      const dur = issue.createdAt && issue.resolvedAt ? `${Math.max(1, daysBetween(issue.createdAt, issue.resolvedAt))}天` : "-";
      lines.push(
        `- \`${issue.key}\` [${issue.severity}] **${issue.title}**（项目：${issue.project}，耗时：${dur}，重开：${issue.reopenCount ?? 0}）`,
      );
    }
  }

  if (recap.warnings.length > 0) {
    lines.push("", "## 数据范围备注", "");
    for (const warning of recap.warnings) {
      lines.push(`- ${warning}`);
    }
  }

  return `${lines.join("\n")}\n`;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }
  if (options.inputs.length === 0) {
    throw new Error("At least one --input <source.json> is required. Run with --help for usage.");
  }
  if (!options.personaPack && options.cast !== "default" && !CAST_NAMES.includes(options.cast)) {
    throw new Error(`Unsupported --cast "${options.cast}". Expected default or ${CAST_NAMES.join(", ")} (or use --persona-pack).`);
  }

  const loadedSources = [];
  for (const inputPath of options.inputs) {
    const absPath = resolve(inputPath);
    const content = await readFile(absPath, "utf8");
    loadedSources.push(JSON.parse(content));
  }

  const warnings = [];
  const sourcesSummary = [];
  const commitMap = new Map();
  const mrMap = new Map();
  const reviewedMap = new Map();
  const issueMap = new Map();

  let since = "";
  let until = "";
  let detectedDisplayName = "";
  const selfIdentifiers = new Set();

  for (const src of loadedSources) {
    if (src?.period?.since && (!since || src.period.since < since)) since = src.period.since;
    if (src?.period?.until && (!until || src.period.until > until)) until = src.period.until;
    if (src?.user?.displayName) {
      if (!detectedDisplayName) detectedDisplayName = src.user.displayName;
      selfIdentifiers.add(src.user.displayName.toLowerCase());
    }
    if (src?.user?.handle) selfIdentifiers.add(src.user.handle.toLowerCase());
    for (const email of src?.user?.emails ?? []) {
      if (email) selfIdentifiers.add(String(email).toLowerCase());
    }
    for (const w of src?.warnings ?? []) {
      if (w) warnings.push(String(w));
    }

    const srcCommits = Array.isArray(src.commits) ? src.commits : [];
    const srcMrs = Array.isArray(src.mergeRequests) ? src.mergeRequests : [];
    const srcReviewed = Array.isArray(src.reviewedMergeRequests) ? src.reviewedMergeRequests : [];
    const srcIssues = Array.isArray(src.issues) ? src.issues : [];

    for (const c of srcCommits) {
      const key = `${c.repo ?? "repo"}::${c.id}`;
      if (!commitMap.has(key)) commitMap.set(key, c);
    }
    for (const mr of srcMrs) {
      const key = `${mr.project ?? "proj"}::${mr.iid ?? mr.id}`;
      if (!mrMap.has(key)) mrMap.set(key, mr);
    }
    for (const rmr of srcReviewed) {
      const key = `${rmr.project ?? "proj"}::${rmr.iid ?? rmr.id}`;
      if (!reviewedMap.has(key)) reviewedMap.set(key, rmr);
    }
    for (const issue of srcIssues) {
      const key = `${issue.project ?? "proj"}::${issue.key ?? issue.id}`;
      if (!issueMap.has(key)) {
        issueMap.set(key, {
          ...issue,
          linkedCommits: [...(issue.linkedCommits ?? [])],
          collaborators: [...(issue.collaborators ?? [])],
        });
      }
    }

    sourcesSummary.push({
      type: src.sourceType || "custom",
      label: src.sourceLabel || src.sourceType || "外部数据源",
      counts: {
        commits: srcCommits.length,
        mergeRequests: srcMrs.length,
        reviewedMergeRequests: srcReviewed.length,
        issues: srcIssues.length,
      },
    });
  }

  const commits = [...commitMap.values()].sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp)));
  const mergeRequests = [...mrMap.values()];
  const reviewedMergeRequests = [...reviewedMap.values()];
  const issues = [...issueMap.values()];

  // Cross-link commits to issues by issue key occurrence in commit subject
  for (const issue of issues) {
    const key = String(issue.key ?? "").trim();
    if (key.length < 4 || !key.includes("-")) continue;
    const lowerKey = key.toLowerCase();
    const existing = new Set(issue.linkedCommits);
    for (const c of commits) {
      if (String(c.subject ?? "").toLowerCase().includes(lowerKey)) {
        existing.add(c.shortId || c.id);
      }
    }
    issue.linkedCommits = [...existing];
  }

  const hasGitLab = sourcesSummary.some((s) => s.type === "gitlab");
  const hasExternalIssues = sourcesSummary.some((s) => s.type === "issues" || s.counts.issues > 0);
  if (!hasGitLab) {
    warnings.push("未接入 GitLab 数据源：MR 合并、评审次数与年度搭子模块处于待解锁状态。");
  }
  if (!hasExternalIssues) {
    warnings.push("未接入外部问题单源：排雷力与硬骨头战役当前基于 GitLab/Git 线索推算，后续接入问题单 JSON 后自动升级。");
  }

  // Fallback dates if inputs omitted period
  if (!since && commits.length > 0) since = commits[0].localDate;
  if (!until && commits.length > 0) until = commits[commits.length - 1].localDate;
  const nowYear = new Date().getFullYear();
  if (!since) since = `${nowYear}-01-01`;
  if (!until) until = `${nowYear}-12-31`;

  const periodLabel = options.periodLabel || `${since.slice(0, 4)} 年度代码记忆`;
  const displayName = options.displayName || detectedDisplayName || "工程师";

  // Repo stats & stable anonymized aliases
  const repoStatsMap = new Map();
  const dateCountMap = new Map();
  const hourCounts = new Array(24).fill(0);
  const weekdayCounts = new Array(7).fill(0);
  const extCounts = new Map();
  const keywordCounts = new Map(KEYWORD_RULES.map((r) => [r.key, { key: r.key, label: r.label, count: 0 }]));

  let additions = 0;
  let deletions = 0;
  let noiseFilesFiltered = 0;
  let fridayAfternoonCommits = 0;
  let lateNightCommits = 0;
  let latestNightBest = null;
  let latestNightScore = -1;
  let shortestCommit = null;
  let longestCommit = null;

  for (const c of commits) {
    const repo = c.repo || "unknown-repo";
    const rStat = repoStatsMap.get(repo) ?? { name: repo, commits: 0, additions: 0, deletions: 0 };
    rStat.commits += 1;
    rStat.additions += Number(c.additions ?? 0);
    rStat.deletions += Number(c.deletions ?? 0);
    repoStatsMap.set(repo, rStat);

    additions += Number(c.additions ?? 0);
    deletions += Number(c.deletions ?? 0);
    noiseFilesFiltered += Number(c.filteredNoiseFiles ?? 0);

    if (c.localDate) {
      dateCountMap.set(c.localDate, (dateCountMap.get(c.localDate) ?? 0) + 1);
    }

    const hour = Number.isInteger(c.localHour) ? c.localHour : 0;
    const minute = Number.parseInt(String(c.timestamp ?? "").slice(14, 16), 10) || 0;
    if (hour >= 0 && hour < 24) hourCounts[hour] += 1;
    if (Number.isInteger(c.localWeekday) && c.localWeekday >= 0 && c.localWeekday < 7) {
      weekdayCounts[c.localWeekday] += 1;
    }

    if (c.localWeekday === 5 && hour >= 14) fridayAfternoonCommits += 1;
    if (hour >= 22 || hour < 6) {
      lateNightCommits += 1;
      const nScore = nightDepthScore(hour, minute);
      if (nScore > latestNightScore) {
        latestNightScore = nScore;
        latestNightBest = {
          date: c.localDate,
          time: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
          repo,
          subject: c.subject || "",
        };
      }
    }

    for (const [ext, count] of Object.entries(c.extensions ?? {})) {
      extCounts.set(ext, (extCounts.get(ext) ?? 0) + Number(count));
    }

    const subj = String(c.subject ?? "").trim();
    if (subj) {
      for (const rule of KEYWORD_RULES) {
        if (rule.pattern.test(subj)) {
          keywordCounts.get(rule.key).count += 1;
        }
      }
      if (!c.isMerge) {
        if (!shortestCommit || subj.length < shortestCommit.subject.length) {
          shortestCommit = { date: c.localDate, repo, subject: subj };
        }
        if (!longestCommit || subj.length > longestCommit.subject.length) {
          longestCommit = { date: c.localDate, repo, subject: subj };
        }
      }
    }
  }

  // Ensure MR / issue projects also exist in alias map
  for (const mr of mergeRequests) {
    if (mr.project && !repoStatsMap.has(mr.project)) {
      repoStatsMap.set(mr.project, { name: mr.project, commits: 0, additions: 0, deletions: 0 });
    }
  }
  for (const issue of issues) {
    if (issue.project && !repoStatsMap.has(issue.project)) {
      repoStatsMap.set(issue.project, { name: issue.project, commits: 0, additions: 0, deletions: 0 });
    }
  }

  const sortedRepos = [...repoStatsMap.values()].sort((a, b) => b.commits - a.commits || a.name.localeCompare(b.name));
  const repoAliasMap = new Map();
  const topRepos = sortedRepos.map((repo, idx) => {
    const safeName = `核心仓库 #${idx + 1}`;
    repoAliasMap.set(repo.name, safeName);
    return {
      name: repo.name,
      safeName,
      commits: repo.commits,
      additions: repo.additions,
      deletions: repo.deletions,
      share: commits.length > 0 ? Math.round((repo.commits / commits.length) * 100) : 0,
    };
  });

  // Activity dates, streaks, heatmap
  const sortedActiveDates = [...dateCountMap.keys()].sort();
  const streaks = computeStreaks(sortedActiveDates);
  let busiestDay = null;
  for (const [date, count] of dateCountMap.entries()) {
    if (!busiestDay || count > busiestDay.commits) {
      busiestDay = { date, commits: count };
    }
  }
  const maxDayCommits = busiestDay?.commits ?? 1;
  const heatmap = sortedActiveDates.map((date) => {
    const count = dateCountMap.get(date);
    const ratio = count / maxDayCommits;
    const level = ratio >= 0.75 ? 4 : ratio >= 0.5 ? 3 : ratio >= 0.25 ? 2 : 1;
    return { date, count, level };
  });

  // Time buckets & archetype
  const sumHours = (hours) => hours.reduce((acc, h) => acc + hourCounts[h], 0);
  const timeBuckets = {
    morning: sumHours([6, 7, 8, 9, 10, 11]),
    afternoon: sumHours([12, 13, 14, 15, 16, 17]),
    evening: sumHours([18, 19, 20, 21]),
    lateNight: sumHours([22, 23, 0, 1, 2, 3, 4, 5]),
  };
  let peakHour = 14;
  let peakHourCount = -1;
  for (let h = 0; h < 24; h += 1) {
    if (hourCounts[h] > peakHourCount) {
      peakHourCount = hourCounts[h];
      peakHour = h;
    }
  }
  const peakHourRange = `${String(peakHour).padStart(2, "0")}:00–${String((peakHour + 1) % 24).padStart(2, "0")}:00`;
  const totalForBuckets = Math.max(1, commits.length);
  let archetype = "稳健日行者";
  let archetypeTag = "节奏掌控者";
  if (timeBuckets.lateNight / totalForBuckets >= 0.28) {
    archetype = "深夜灵感流";
    archetypeTag = "夜间高能输出";
  } else if (timeBuckets.morning / totalForBuckets >= 0.35) {
    archetype = "晨间代码诗人";
    archetypeTag = "清晨专注派";
  } else if (timeBuckets.evening / totalForBuckets >= 0.3) {
    archetype = "黄昏冲刺手";
    archetypeTag = "收官发力型";
  }

  // Languages
  const langTotals = new Map();
  let totalExtFiles = 0;
  for (const [ext, count] of extCounts.entries()) {
    const label = LANGUAGE_MAP[ext] ?? ext.replace(/^\./, "").toUpperCase();
    langTotals.set(label, (langTotals.get(label) ?? 0) + count);
    totalExtFiles += count;
  }
  const topLanguages = [...langTotals.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([label, files]) => ({
      label,
      files,
      share: totalExtFiles > 0 ? Math.round((files / totalExtFiles) * 100) : 0,
    }));

  // Collaboration partners
  const partnerMap = new Map();
  const recordPartner = (rawName, field) => {
    const name = String(rawName ?? "").trim();
    if (!name) return;
    if (selfIdentifiers.has(name.toLowerCase())) return;
    const prev = partnerMap.get(name) ?? {
      name,
      interactions: 0,
      reviewsFrom: 0,
      reviewsTo: 0,
      sharedIssues: 0,
    };
    prev[field] += 1;
    prev.interactions += 1;
    partnerMap.set(name, prev);
  };

  for (const mr of mergeRequests) {
    const uniq = new Set([...(mr.reviewers ?? []), ...(mr.approvedBy ?? [])]);
    for (const p of uniq) recordPartner(p, "reviewsFrom");
  }
  for (const rmr of reviewedMergeRequests) {
    recordPartner(rmr.author, "reviewsTo");
  }
  for (const issue of issues) {
    for (const p of issue.collaborators ?? []) recordPartner(p, "sharedIssues");
  }

  const topPartners = [...partnerMap.values()]
    .sort((a, b) => b.interactions - a.interactions || a.name.localeCompare(b.name))
    .slice(0, 5)
    .map((partner, idx) => ({
      ...partner,
      safeName: `搭子 ${indexToLetter(idx)}`,
    }));

  // Summary metrics
  const mrsMerged = mergeRequests.filter((mr) => mr.state === "merged").length;
  const reviewsGiven = reviewedMergeRequests.length;
  const resolvedIssues = issues.filter((i) => i.status === "resolved" || i.status === "closed");
  const highSeverityIssuesResolved = resolvedIssues.filter(
    (i) => i.severity === "critical" || i.severity === "high",
  ).length;

  const summary = {
    totalCommits: commits.length,
    activeDays: sortedActiveDates.length,
    reposCount: topRepos.filter((r) => r.commits > 0).length || topRepos.length,
    additions,
    deletions,
    netLines: additions - deletions,
    deleteRatio: Number((deletions / Math.max(1, additions)).toFixed(2)),
    mrsAuthored: mergeRequests.length,
    mrsMerged,
    reviewsGiven,
    issuesResolved: resolvedIssues.length,
    highSeverityIssuesResolved,
    noiseFilesFiltered,
  };

  const avgCommitLines = commits.length > 0 ? Math.round((additions + deletions) / commits.length) : 0;
  let styleTag = "稳扎稳打工程派";
  if (deletions > additions && deletions >= 200) styleTag = "代码断舍离大师";
  else if (avgCommitLines <= 45 && commits.length >= 15) styleTag = "外科手术刀";
  else if (avgCommitLines >= 350) styleTag = "大刀阔斧基建派";

  const commitKeywords = [...keywordCounts.values()]
    .filter((k) => k.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, 6);

  const rhythm = {
    archetype,
    archetypeTag,
    peakHour,
    peakHourRange,
    timeBuckets,
    weekdayCounts,
    monthlyCounts: buildMonthlySeries(since, until, commits, mergeRequests, issues),
    heatmap,
    ...streaks,
    busiestDay,
    fridayAfternoonCommits,
    lateNightCommits,
    latestNightSpot: latestNightBest
      ? {
          date: latestNightBest.date,
          time: latestNightBest.time,
          repo: latestNightBest.repo,
          safeRepo: repoAliasMap.get(latestNightBest.repo) ?? "核心仓库 #1",
          subject: latestNightBest.subject,
          safeSubject: `深夜提交（${latestNightBest.subject.length} 字）`,
        }
      : null,
  };

  const codeStyle = {
    avgCommitLines,
    styleTag,
    topLanguages,
    commitKeywords,
    topRepos: topRepos.slice(0, 8),
  };

  const commitSoul = {
    shortest: shortestCommit
      ? {
          date: shortestCommit.date,
          repo: shortestCommit.repo,
          safeRepo: repoAliasMap.get(shortestCommit.repo) ?? "核心仓库 #1",
          subject: shortestCommit.subject,
          safeSubject: `年度最简短提交（仅 ${shortestCommit.subject.length} 字符）`,
        }
      : null,
    longest: longestCommit
      ? {
          date: longestCommit.date,
          repo: longestCommit.repo,
          safeRepo: repoAliasMap.get(longestCommit.repo) ?? "核心仓库 #1",
          subject: longestCommit.subject,
          safeSubject: `年度最严谨长文提交（${longestCommit.subject.length} 字符）`,
        }
      : null,
  };

  const collaboration = {
    hasCollabData: topPartners.length > 0 || reviewsGiven > 0 || mergeRequests.length > 0,
    topPartners,
  };

  const bossFight = chooseBossFight(issues, mergeRequests, commits, repoAliasMap);

  const fixCount = keywordCounts.get("fix")?.count ?? 0;
  const refactorCount = (keywordCounts.get("refactor")?.count ?? 0) + (keywordCounts.get("perf")?.count ?? 0);

  const rpgStats = {
    delivery: clamp(38 + Math.log2(1 + summary.totalCommits) * 6.5 + Math.log2(1 + summary.activeDays) * 3.5 + Math.min(12, summary.mrsMerged), 38, 98),
    bugHunting:
      summary.issuesResolved > 0
        ? clamp(48 + Math.log2(1 + summary.issuesResolved) * 10 + summary.highSeverityIssuesResolved * 4, 48, 99)
        : clamp(42 + Math.log2(1 + fixCount) * 9, 42, 92),
    refactoring: clamp(40 + Math.min(35, summary.deleteRatio * 28) + Math.log2(1 + refactorCount) * 7, 40, 98),
    resilience: clamp(
      42 +
        Math.min(24, rhythm.longestStreakDays * 2.5) +
        Math.min(18, (bossFight?.durationDays ?? 1) * 1.4) +
        Math.min(14, rhythm.lateNightCommits * 1.5),
      42,
      98,
    ),
    teamwork: collaboration.hasCollabData
      ? clamp(45 + Math.log2(1 + summary.reviewsGiven + topPartners.length * 2) * 11, 45, 98)
      : 60,
    notes: {
      bugHuntingSource: summary.issuesResolved > 0 ? "real-issues" : "git-fix-estimate",
      teamworkSource: collaboration.hasCollabData ? "gitlab-or-issues" : "offline-baseline",
    },
  };

  const basePersona = derivePersona(summary, rhythm, codeStyle, collaboration, bossFight);
  const nextYear = Number.parseInt(until.slice(0, 4), 10) + 1;
  const persona = {
    ...basePersona,
    letter: buildDefaultLetter(summary, rhythm, codeStyle, collaboration, bossFight, false),
    safeLetter: buildDefaultLetter(summary, rhythm, codeStyle, collaboration, bossFight, true),
    closingWish: `愿 ${Number.isNaN(nextYear) ? "新的一年" : `${nextYear} 年`}，编译一次通过，少一点凌晨救火，多一点准点下班。`,
  };

  const achievements = buildAchievements(summary, rhythm, codeStyle, collaboration, bossFight);

  const recap = {
    schemaVersion: "1.0",
    meta: {
      generatedAt: new Date().toISOString(),
      period: { since, until, label: periodLabel },
      user: {
        displayName: options.safe ? "匿名极客" : displayName,
        safeName: "匿名极客",
      },
      strictSafe: options.safe,
      sources: sourcesSummary,
    },
    summary,
    rhythm,
    codeStyle,
    commitSoul,
    collaboration,
    bossFight,
    rpgStats,
    persona,
    character: null,
    achievements,
    warnings,
  };

  if (options.personaPack) {
    const pack = await loadPersonaPack(options.personaPack);
    recap.character = matchCharacter(recap, {
      cast: pack.castName,
      heroes: pack.heroes,
      forcedCharacterId: options.character,
    });
  } else if (CAST_NAMES.includes(options.cast) || options.character) {
    recap.character = matchCharacter(recap, {
      cast: CAST_NAMES.includes(options.cast) ? options.cast : "marvel",
      forcedCharacterId: options.character,
    });
  }

  // In strict --safe mode, scrub every raw string before writing recap.json
  if (options.safe) {
    if (recap.character) {
      recap.character.matchReasons = [...recap.character.safeMatchReasons];
    }
    recap.codeStyle.topRepos = recap.codeStyle.topRepos.map((r) => ({ ...r, name: r.safeName }));
    recap.collaboration.topPartners = recap.collaboration.topPartners.map((p) => ({ ...p, name: p.safeName }));
    if (recap.rhythm.latestNightSpot) {
      recap.rhythm.latestNightSpot.repo = recap.rhythm.latestNightSpot.safeRepo;
      recap.rhythm.latestNightSpot.subject = recap.rhythm.latestNightSpot.safeSubject;
    }
    if (recap.commitSoul.shortest) {
      recap.commitSoul.shortest.repo = recap.commitSoul.shortest.safeRepo;
      recap.commitSoul.shortest.subject = recap.commitSoul.shortest.safeSubject;
    }
    if (recap.commitSoul.longest) {
      recap.commitSoul.longest.repo = recap.commitSoul.longest.safeRepo;
      recap.commitSoul.longest.subject = recap.commitSoul.longest.safeSubject;
    }
    if (recap.bossFight) {
      recap.bossFight.key = recap.bossFight.safeKey;
      recap.bossFight.project = recap.bossFight.safeProject;
      recap.bossFight.title = recap.bossFight.safeTitle;
      recap.bossFight.summary = recap.bossFight.safeSummary;
    }
    recap.persona.oneLiner = recap.persona.safeOneLiner;
    recap.persona.letter = recap.persona.safeLetter;
    recap.achievements = recap.achievements.map((a) => ({
      ...a,
      subtitle: a.safeSubtitle ?? a.subtitle,
      detail: a.safeDetail,
    }));
    recap.meta.sources = recap.meta.sources.map((src) => ({
      ...src,
      label:
        src.type === "git"
          ? "本地 Git"
          : src.type === "gitlab"
            ? "GitLab"
            : src.type === "issues"
              ? "问题单系统"
              : "外部数据源",
    }));
    recap.warnings = recap.warnings.filter((w) => w.startsWith("未接入"));
  }

  const json = `${JSON.stringify(recap, null, 2)}\n`;
  if (options.out) {
    const outPath = resolve(options.out);
    await mkdir(dirname(outPath), { recursive: true });
    await writeFile(outPath, json, "utf8");
    console.error(`[aggregate-recap] Wrote recap JSON -> ${outPath}`);
  } else {
    process.stdout.write(json);
  }

  if (options.receiptOut) {
    const receiptPath = resolve(options.receiptOut);
    await mkdir(dirname(receiptPath), { recursive: true });
    await writeFile(receiptPath, buildTerminalReceipt(recap, options.safe), "utf8");
    console.error(`[aggregate-recap] Wrote terminal receipt -> ${receiptPath}`);
  }

  if (options.perfOut) {
    const perfPath = resolve(options.perfOut);
    await mkdir(dirname(perfPath), { recursive: true });
    await writeFile(perfPath, buildPerfSummaryMarkdown(recap, mergeRequests, issues), "utf8");
    console.error(`[aggregate-recap] Wrote perf summary draft -> ${perfPath}`);
  }
}

main().catch((error) => {
  console.error(`[aggregate-recap] Error: ${error.message}`);
  process.exit(1);
});

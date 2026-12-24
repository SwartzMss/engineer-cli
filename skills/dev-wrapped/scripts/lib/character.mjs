import { vehicleCharacter } from "./garage.mjs";
import { extraHeroes } from "./casts.mjs";
/**
 * character.mjs — Extensible hero persona matcher & avatar loader for dev-wrapped.
 * Pure Node.js ESM (Node 18.19+), zero third-party dependencies.
 *
 * Supports:
 * - Seven built-in casts and cross-series matching
 * - Custom JSON persona packs (--persona-pack <path.json>)
 * - Optional local avatar image embedding (base64 data URI, <= 512KB, allowlisted formats)
 */

import { readFile, stat } from "node:fs/promises";
import { extname, resolve } from "node:path";

const MAX_AVATAR_BYTES = 512 * 1024;

const AVATAR_MIME_TYPES = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
};

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, Math.round(value)));
}

function extractSignals(recap) {
  const summary = recap?.summary ?? {};
  const rhythm = recap?.rhythm ?? {};
  const codeStyle = recap?.codeStyle ?? {};
  const collaboration = recap?.collaboration ?? {};
  const bossFight = recap?.bossFight ?? null;

  const commits = Number(summary.totalCommits ?? 0);
  const activeDays = Number(summary.activeDays ?? 0);
  const reposCount = Number(summary.reposCount ?? 0);
  const additions = Number(summary.additions ?? 0);
  const deletions = Number(summary.deletions ?? 0);
  const deleteRatio =
    typeof summary.deleteRatio === "number"
      ? summary.deleteRatio
      : Number((deletions / Math.max(1, additions)).toFixed(2));
  const mrsMerged = Number(summary.mrsMerged ?? 0);
  const mrsAuthored = Number(summary.mrsAuthored ?? 0);
  const reviewsGiven = Number(summary.reviewsGiven ?? 0);
  const issuesResolved = Number(summary.issuesResolved ?? 0);
  const highIssues = Number(summary.highSeverityIssuesResolved ?? 0);

  const avgCommitLines = Number(codeStyle.avgCommitLines ?? 0);
  const lateNightCommits = Number(rhythm.lateNightCommits ?? 0);
  const lateNightRatio = commits > 0 ? lateNightCommits / commits : 0;
  const fridayPm = Number(rhythm.fridayAfternoonCommits ?? 0);
  const longestStreak = Number(rhythm.longestStreakDays ?? 0);
  const quietGap = Number(rhythm.quietestGapDays ?? 0);
  const busiestDayCommits = Number(rhythm.busiestDay?.commits ?? 0);
  const avgPerActiveDay = activeDays > 0 ? commits / activeDays : commits;
  const burstRatio = avgPerActiveDay > 0 ? busiestDayCommits / avgPerActiveDay : 0;

  const keywords = new Map(
    (codeStyle.commitKeywords ?? []).map((item) => [String(item.key), Number(item.count ?? 0)]),
  );
  const featCount = keywords.get("feat") ?? 0;
  const fixCount = keywords.get("fix") ?? 0;
  const refactorCount = (keywords.get("refactor") ?? 0) + (keywords.get("perf") ?? 0);
  const revertCount = keywords.get("revert") ?? 0;

  const featRatio = commits > 0 ? featCount / commits : 0;
  const fixRatio = commits > 0 ? fixCount / commits : 0;
  const refactorRatio = commits > 0 ? refactorCount / commits : 0;

  const partnersCount = Array.isArray(collaboration.topPartners) ? collaboration.topPartners.length : 0;
  const topPartner = collaboration.topPartners?.[0] ?? null;
  const topRepo = codeStyle.topRepos?.[0] ?? null;

  return {
    commits,
    activeDays,
    reposCount,
    additions,
    deletions,
    deleteRatio,
    mrsMerged,
    mrsAuthored,
    reviewsGiven,
    issuesResolved,
    highIssues,
    avgCommitLines,
    lateNightCommits,
    lateNightRatio,
    fridayPm,
    longestStreak,
    quietGap,
    busiestDayCommits,
    burstRatio,
    featCount,
    fixCount,
    refactorCount,
    revertCount,
    featRatio,
    fixRatio,
    refactorRatio,
    partnersCount,
    topPartner,
    topRepo,
    archetype: String(rhythm.archetype ?? ""),
    bossFight,
    bossDuration: Number(bossFight?.durationDays ?? 0),
    bossHasIssue: Boolean(bossFight?.hasIssueData),
  };
}

export const MARVEL_HEROES = [
  {
    id: "iron-man",
    name: "钢铁侠",
    alias: "托尼·斯塔克",
    codename: "IRON-MAN",
    roleTitle: "多仓架构发明家",
    rarity: "SSR",
    emblemId: "arc-reactor",
    palette: {
      primary: "#e11d48",
      secondary: "#f59e0b",
      surface: "#241118",
      glow: "rgba(245, 158, 11, 0.35)",
      accentText: "#fde68a",
    },
    quote: "别人以为你在加班，其实你在地下室手搓下一代战甲。",
    score(s) {
      let pts = 46;
      const reasons = [];
      const safeReasons = [];

      if (s.mrsMerged >= 25) {
        pts += Math.min(20, 10 + Math.log2(s.mrsMerged) * 1.8);
        reasons.push(`周期内合入 ${s.mrsMerged} 个 MR，持续高频迭代输出`);
        safeReasons.push(`周期内合入 ${s.mrsMerged} 个 MR，持续高频迭代输出`);
      } else if (s.commits >= 40) {
        pts += Math.min(12, Math.log2(s.commits) * 1.8);
      }

      if (s.reposCount >= 3) {
        pts += Math.min(14, s.reposCount * 2.5);
        reasons.push(`在 ${s.reposCount} 个代码仓同步推进，火力全开`);
        safeReasons.push(`在 ${s.reposCount} 个工程仓同步推进，火力全开`);
      }

      if (s.lateNightRatio >= 0.22 && s.lateNightCommits >= 3) {
        pts += Math.min(18, 8 + s.lateNightRatio * 24);
        reasons.push(`有 ${s.lateNightCommits} 次深夜提交，像在地下室打磨 Mark-85`);
        safeReasons.push(`夜间高能灵感提交 ${s.lateNightCommits} 次，像在地下室打磨 Mark-85`);
      }

      if (s.featRatio >= 0.28 && s.featCount >= 3) {
        pts += Math.min(14, s.featRatio * 28);
        reasons.push(`新特性提交占比 ${Math.round(s.featRatio * 100)}%，偏爱亲手造新武器`);
        safeReasons.push(`新特性提交占比 ${Math.round(s.featRatio * 100)}%，偏爱亲手造新武器`);
      }

      return { score: clamp(pts, 45, 98), reasons, safeReasons };
    },
  },
  {
    id: "doctor-strange",
    name: "奇异博士",
    alias: "史蒂芬·斯特兰奇",
    codename: "DR-STRANGE",
    roleTitle: "时间线排雷大师",
    rarity: "SSR",
    emblemId: "time-mandala",
    palette: {
      primary: "#10b981",
      secondary: "#6366f1",
      surface: "#151633",
      glow: "rgba(16, 185, 129, 0.35)",
      accentText: "#6ee7b7",
    },
    quote: "遍历了 14,000,605 条日志分支，终于找到唯一能修好它的那一种。",
    score(s) {
      let pts = 45;
      const reasons = [];
      const safeReasons = [];

      if (s.highIssues >= 1) {
        pts += Math.min(28, 12 + s.highIssues * 5);
        reasons.push(`亲手解决 ${s.issuesResolved} 张问题单（含 ${s.highIssues} 张高优/致命单）`);
        safeReasons.push(`亲手解决 ${s.issuesResolved} 张问题单（含 ${s.highIssues} 张高优/致命单）`);
      } else if (s.issuesResolved >= 3) {
        pts += Math.min(18, 6 + s.issuesResolved * 2);
        reasons.push(`全年闭环 ${s.issuesResolved} 张问题单，稳稳守住线上时间线`);
        safeReasons.push(`全年闭环 ${s.issuesResolved} 张问题单，稳稳守住线上时间线`);
      }

      if (s.fixRatio >= 0.32 && s.fixCount >= 3) {
        pts += Math.min(20, 6 + s.fixRatio * 26);
        reasons.push(`修复类提交占比 ${Math.round(s.fixRatio * 100)}%，专治各种疑难杂症`);
        safeReasons.push(`修复类提交占比 ${Math.round(s.fixRatio * 100)}%，专治各种疑难杂症`);
      }

      if (s.bossHasIssue && s.bossDuration >= 5) {
        pts += 12;
        reasons.push(`啃下历时 ${s.bossDuration} 天的终极硬骨头（${s.bossFight.key}）`);
        safeReasons.push(`啃下历时 ${s.bossDuration} 天的年度硬骨头战役`);
      } else if (s.bossHasIssue) {
        pts += 8;
      }

      return { score: clamp(pts, 45, 98), reasons, safeReasons };
    },
  },
  {
    id: "captain-america",
    name: "美国队长",
    alias: "史蒂夫·罗杰斯",
    codename: "CAPTAIN",
    roleTitle: "团队质量守门员",
    rarity: "SSR",
    emblemId: "star-shield",
    palette: {
      primary: "#2563eb",
      secondary: "#ef4444",
      surface: "#121b33",
      glow: "rgba(59, 130, 246, 0.38)",
      accentText: "#93c5fd",
    },
    quote: "I can review this all day——你默默扛住了整个团队的工程底线。",
    score(s) {
      let pts = 46;
      const reasons = [];
      const safeReasons = [];

      if (s.reviewsGiven >= 6) {
        pts += Math.min(28, 10 + Math.log2(s.reviewsGiven) * 5);
        reasons.push(`全年参与 ${s.reviewsGiven} 次代码评审，用高标准替团队挡枪`);
        safeReasons.push(`全年参与 ${s.reviewsGiven} 次代码评审，用高标准替团队挡枪`);
      }

      if (s.partnersCount >= 2) {
        pts += Math.min(12, s.partnersCount * 3);
        if (s.topPartner) {
          reasons.push(`与 ${s.topPartner.name} 等 ${s.partnersCount} 位搭子高频并肩作战`);
          safeReasons.push(`与 ${s.topPartner.safeName} 等 ${s.partnersCount} 位搭子高频并肩作战`);
        }
      }

      if (s.activeDays >= 25 || s.longestStreak >= 5) {
        pts += Math.min(12, Math.round(s.activeDays / 8) + Math.min(6, s.longestStreak));
        reasons.push(`全年活跃 ${s.activeDays} 天，节奏稳健、长期在线`);
        safeReasons.push(`全年活跃 ${s.activeDays} 天，节奏稳健、长期在线`);
      }

      if (s.archetype === "稳健日行者") pts += 5;

      return { score: clamp(pts, 45, 98), reasons, safeReasons };
    },
  },
  {
    id: "hulk",
    name: "浩克",
    alias: "布鲁斯·班纳",
    codename: "HULK",
    roleTitle: "屎山代码粉碎机",
    rarity: "SSR",
    emblemId: "smash-fist",
    palette: {
      primary: "#22c55e",
      secondary: "#a855f7",
      surface: "#122217",
      glow: "rgba(34, 197, 94, 0.35)",
      accentText: "#86efac",
    },
    quote: "HULK SMASH！删掉几千行历史包袱的快感，懂的都懂。",
    score(s) {
      let pts = 44;
      const reasons = [];
      const safeReasons = [];

      if (s.deletions > s.additions && s.deletions >= 150) {
        pts += 32;
        reasons.push(`删掉 ${s.deletions.toLocaleString()} 行超过了新增的 ${s.additions.toLocaleString()} 行，硬核清场`);
        safeReasons.push(`删掉 ${s.deletions.toLocaleString()} 行超过了新增的 ${s.additions.toLocaleString()} 行，硬核清场`);
      } else if (s.deleteRatio >= 0.75 && s.deletions >= 100) {
        pts += Math.min(22, Math.round(s.deleteRatio * 20));
        reasons.push(`代码删改比高达 ${s.deleteRatio}，敢对陈年旧债下狠手`);
        safeReasons.push(`代码删改比高达 ${s.deleteRatio}，敢对陈年旧债下狠手`);
      }

      if (s.refactorRatio >= 0.16 && s.refactorCount >= 2) {
        pts += Math.min(18, 6 + s.refactorRatio * 30);
        reasons.push(`重构与优化提交占比 ${Math.round(s.refactorRatio * 100)}%，专治技术债`);
        safeReasons.push(`重构与优化提交占比 ${Math.round(s.refactorRatio * 100)}%，专治技术债`);
      }

      if (s.avgCommitLines >= 200) pts += 6;

      return { score: clamp(pts, 44, 98), reasons, safeReasons };
    },
  },
  {
    id: "spider-man",
    name: "蜘蛛侠",
    alias: "彼得·帕克",
    codename: "SPIDER-MAN",
    roleTitle: "敏捷友好救火侠",
    rarity: "SR",
    emblemId: "web-mask",
    palette: {
      primary: "#dc2626",
      secondary: "#3b82f6",
      surface: "#23121c",
      glow: "rgba(220, 38, 38, 0.35)",
      accentText: "#fca5a5",
    },
    quote: "你的友好邻居工程师：哪里冒烟，蛛丝就第一时间甩到哪里。",
    score(s) {
      let pts = 45;
      const reasons = [];
      const safeReasons = [];

      if (s.avgCommitLines > 0 && s.avgCommitLines <= 65 && s.commits >= 12) {
        pts += 22;
        reasons.push(`平均每次提交仅改动 ${s.avgCommitLines} 行，小步快跑极其灵活`);
        safeReasons.push(`平均每次提交仅改动 ${s.avgCommitLines} 行，小步快跑极其灵活`);
      }

      if (s.commits >= 30 && s.fixCount >= 4 && s.featCount >= 4) {
        pts += 16;
        reasons.push(`累计 ${s.commits} 次提交，修 Bug 写需求两手都敏捷`);
        safeReasons.push(`累计 ${s.commits} 次提交，修 Bug 写需求两手都敏捷`);
      }

      if (s.fridayPm >= 2) {
        pts += Math.min(14, 6 + s.fridayPm * 2);
        reasons.push(`周五下午仍完成 ${s.fridayPm} 次快速救场提交`);
        safeReasons.push(`周五下午仍完成 ${s.fridayPm} 次快速救场提交`);
      }

      return { score: clamp(pts, 45, 97), reasons, safeReasons };
    },
  },
  {
    id: "black-widow",
    name: "黑寡妇",
    alias: "娜塔莎·罗曼诺夫",
    codename: "BLACK-WIDOW",
    roleTitle: "静默外科手术刀",
    rarity: "SR",
    emblemId: "crimson-hourglass",
    palette: {
      primary: "#f43f5e",
      secondary: "#94a3b8",
      surface: "#18131a",
      glow: "rgba(244, 63, 94, 0.34)",
      accentText: "#fda4af",
    },
    quote: "零多余动作，零周五手欠，静悄悄把隐患掐灭在合入之前。",
    score(s) {
      let pts = 45;
      const reasons = [];
      const safeReasons = [];

      if (s.fridayPm === 0 && s.commits >= 8) {
        pts += 22;
        reasons.push("周五 14:00 后 0 提交，纪律拉满守护周末和平");
        safeReasons.push("周五 14:00 后 0 提交，纪律拉满守护周末和平");
      }

      if (s.avgCommitLines > 0 && s.avgCommitLines <= 85 && s.commits >= 8) {
        pts += 16;
        reasons.push(`单次平均改动 ${s.avgCommitLines} 行，落刀克制干净`);
        safeReasons.push(`单次平均改动 ${s.avgCommitLines} 行，落刀克制干净`);
      }

      if (s.revertCount === 0 && s.commits >= 8) {
        pts += 10;
        reasons.push("全年 0 次回滚提交，出手稳准狠");
        safeReasons.push("全年 0 次回滚提交，出手稳准狠");
      }

      if (s.lateNightRatio < 0.15 && s.commits >= 8) pts += 5;

      return { score: clamp(pts, 45, 97), reasons, safeReasons };
    },
  },
  {
    id: "thor",
    name: "雷神",
    alias: "索尔·奥丁森",
    codename: "THOR",
    roleTitle: "雷霆爆发战神",
    rarity: "SSR",
    emblemId: "storm-hammer",
    palette: {
      primary: "#0ea5e9",
      secondary: "#cbd5e1",
      surface: "#0f1c2e",
      glow: "rgba(14, 165, 233, 0.36)",
      accentText: "#7dd3fc",
    },
    quote: "平时安静蓄力，一出手就是雷霆万钧的大版本交付。",
    score(s) {
      let pts = 44;
      const reasons = [];
      const safeReasons = [];

      if (s.busiestDayCommits >= 8 || (s.burstRatio >= 2.6 && s.busiestDayCommits >= 5)) {
        pts += Math.min(26, 12 + s.busiestDayCommits * 1.4);
        reasons.push(`单日最高轰出 ${s.busiestDayCommits} 次提交，关键战役爆发力惊人`);
        safeReasons.push(`单日最高轰出 ${s.busiestDayCommits} 次提交，关键战役爆发力惊人`);
      }

      if (s.quietGap >= 7) {
        pts += Math.min(16, 6 + Math.round(s.quietGap * 0.7));
        reasons.push(`最长留白蓄力 ${s.quietGap} 天，张弛有度蓄满大招`);
        safeReasons.push(`最长留白蓄力 ${s.quietGap} 天，张弛有度蓄满大招`);
      }

      if (s.avgCommitLines >= 220) {
        pts += 12;
        reasons.push(`平均单次提交 ${s.avgCommitLines} 行，大块推进气势十足`);
        safeReasons.push(`平均单次提交 ${s.avgCommitLines} 行，大块推进气势十足`);
      }

      return { score: clamp(pts, 44, 98), reasons, safeReasons };
    },
  },
  {
    id: "nick-fury",
    name: "尼克·弗瑞",
    alias: "神盾局幕后统筹",
    codename: "NICK-FURY",
    roleTitle: "跨仓宇宙统筹者",
    rarity: "SSR",
    emblemId: "tactical-radar",
    palette: {
      primary: "#fbbf24",
      secondary: "#64748b",
      surface: "#151a24",
      glow: "rgba(251, 191, 36, 0.32)",
      accentText: "#fde68a",
    },
    quote: "一个人串联起整片代码宇宙，关键节点总能看见你的身影。",
    score(s) {
      let pts = 44;
      const reasons = [];
      const safeReasons = [];

      if (s.reposCount >= 5) {
        pts += Math.min(30, 12 + (s.reposCount - 4) * 3.5);
        reasons.push(`横跨 ${s.reposCount} 个仓库统筹推进，全局视野拉满`);
        safeReasons.push(`横跨 ${s.reposCount} 个工程仓统筹推进，全局视野拉满`);
      }

      const activeTracks =
        (s.commits > 0 ? 1 : 0) +
        (s.mrsMerged > 0 ? 1 : 0) +
        (s.reviewsGiven > 0 ? 1 : 0) +
        (s.issuesResolved > 0 ? 1 : 0);
      if (activeTracks >= 3) {
        pts += activeTracks * 5;
        reasons.push("提交、MR、评审与问题单多线齐头并进，全局把控");
        safeReasons.push("提交、MR、评审与问题单多线齐头并进，全局把控");
      }

      if (s.partnersCount >= 3) {
        pts += 8;
        reasons.push(`联动 ${s.partnersCount} 位核心协作者，织起团队协同网`);
        safeReasons.push(`联动 ${s.partnersCount} 位核心协作者，织起团队协同网`);
      }

      return { score: clamp(pts, 44, 98), reasons, safeReasons };
    },
  },
];

function evalRule(signals, rule) {
  const rawVal = signals[rule.metric];
  const val = typeof rawVal === "number" ? rawVal : 0;
  const threshold = Number(rule.threshold ?? 0);
  switch (rule.op) {
    case ">=":
      return val >= threshold;
    case ">":
      return val > threshold;
    case "<=":
      return val <= threshold;
    case "<":
      return val < threshold;
    case "===":
    case "==":
      return val === threshold;
    default:
      return false;
  }
}

/**
 * Loads and validates a custom JSON persona pack (--persona-pack <file.json>).
 */
export async function loadPersonaPack(packPath) {
  const absPath = resolve(packPath);
  const parsed = JSON.parse(await readFile(absPath, "utf8"));
  if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.characters) || parsed.characters.length === 0) {
    throw new Error(`Invalid persona pack (${packPath}): expected { packId, characters: [...] }.`);
  }

  const castName = String(parsed.packId || "custom");
  const heroes = parsed.characters.map((entry, idx) => {
    if (!entry?.id || !entry?.name) {
      throw new Error(`Persona pack character[${idx}] must declare "id" and "name".`);
    }
    const rules = Array.isArray(entry.rules) ? entry.rules : [];
    const baseScore = Number(entry.baseScore ?? 45);
    return {
      id: String(entry.id),
      name: String(entry.name),
      alias: String(entry.alias ?? ""),
      codename: String(entry.codename ?? String(entry.id).toUpperCase()),
      roleTitle: String(entry.roleTitle ?? entry.name),
      rarity: String(entry.rarity ?? "SR"),
      emblemId: String(entry.emblemId ?? "custom-star"),
      palette: {
        primary: String(entry.palette?.primary ?? "#f59e0b"),
        secondary: String(entry.palette?.secondary ?? "#38bdf8"),
        surface: String(entry.palette?.surface ?? "#1b1528"),
        glow: String(entry.palette?.glow ?? "rgba(245, 158, 11, 0.32)"),
        accentText: String(entry.palette?.accentText ?? "#fde68a"),
      },
      quote: String(entry.quote ?? "代码不止逻辑，也有你的锋芒与温度。"),
      score(signals) {
        let pts = baseScore;
        const reasons = [];
        const safeReasons = [];
        for (const rule of rules) {
          if (evalRule(signals, rule)) {
            pts += Number(rule.weight ?? 10);
            if (rule.reason) reasons.push(String(rule.reason));
            if (rule.safeReason || rule.reason) safeReasons.push(String(rule.safeReason ?? rule.reason));
          }
        }
        return { score: clamp(pts, 40, 98), reasons, safeReasons };
      },
    };
  });

  return { castName, heroes };
}

const builtins = { marvel: MARVEL_HEROES, ...extraHeroes };
builtins.all = Object.values(builtins).flat();
export const CAST_NAMES = [...Object.keys(builtins), "leapmotor"];

function facets(scored, chosen, runner) {
  const used = new Set([chosen.hero.id, runner?.hero.id]);
  function pick(keys) {
    const item = scored.find(({ hero }) => !used.has(hero.id) && keys.includes(hero.traits?.[0]));
    used.add(item.hero.id);
    return { id: item.hero.id, name: item.hero.name, series: item.hero.series };
  }
  return {
    series: chosen.hero.series ?? "marvel",
    battle: pick(["high", "boss", "issues", "fix"]),
    teamwork: pick(["team", "review", "merge"]),
  };
}

/**
 * Matches an engineer recap against a hero cast (built-in or custom persona pack).
 * Supports explicit hero override via `forcedCharacterId`.
 */
export function matchCharacter(recap, { cast = "marvel", heroes = null, forcedCharacterId = null } = {}) {
  if (!heroes && cast === "leapmotor") return vehicleCharacter(recap, forcedCharacterId);
  const crossSeries = !heroes && cast === "all";
  if (!heroes && !CAST_NAMES.includes(cast)) throw new Error('Unsupported --cast "' + cast + '"');
  heroes ??= builtins[cast];
  const signals = extractSignals(recap);
  const scored = heroes.map((hero) => {
    const result = hero.score(signals);
    const defaultReason = `综合全年 ${signals.commits} 次提交、${signals.activeDays} 个活跃日与工程习惯匹配`;
    const reasons = result.reasons.length > 0 ? result.reasons.slice(0, 2) : [defaultReason];
    const safeReasons = result.safeReasons.length > 0 ? result.safeReasons.slice(0, 2) : [defaultReason];
    return {
      hero,
      matchScore: result.score,
      reasons,
      safeReasons,
    };
  });

  scored.sort((a, b) => b.matchScore - a.matchScore || a.hero.id.localeCompare(b.hero.id));

  let chosen = scored[0];
  if (forcedCharacterId) {
    const found = scored.find((item) => item.hero.id === forcedCharacterId);
    if (!found) {
      const validIds = heroes.map((h) => h.id).join(", ");
      throw new Error(`Unknown character ID "${forcedCharacterId}". Available: ${validIds}`);
    }
    chosen = found;
  }

  const runner = scored.find((item) => item.hero.id !== chosen.hero.id) ?? null;

  return {
    cast,
    ...(crossSeries ? facets(scored, chosen, runner) : {}),
    id: chosen.hero.id,
    name: chosen.hero.name,
    alias: chosen.hero.alias,
    codename: chosen.hero.codename,
    roleTitle: chosen.hero.roleTitle,
    rarity: chosen.hero.rarity,
    matchScore: chosen.matchScore,
    runnerUp: runner
      ? {
          id: runner.hero.id,
          name: runner.hero.name,
          matchScore: runner.matchScore,
        }
      : null,
    matchReasons: chosen.reasons,
    safeMatchReasons: chosen.safeReasons,
    quote: chosen.hero.quote,
    emblemId: chosen.hero.emblemId,
    palette: chosen.hero.palette,
    avatarDataUri: null,
  };
}

/**
 * Reads a local avatar image and converts it into a Base64 data URI for offline embedding.
 */
export async function loadAvatarDataUri(avatarPath) {
  const absPath = resolve(avatarPath);
  const ext = extname(absPath).toLowerCase();
  const mimeType = AVATAR_MIME_TYPES[ext];
  if (!mimeType) {
    throw new Error(
      `Unsupported avatar format "${ext || "(none)"}". Allowed: ${Object.keys(AVATAR_MIME_TYPES).join(", ")}.`,
    );
  }
  const info = await stat(absPath);
  if (!info.isFile()) {
    throw new Error(`Avatar path is not a regular file: ${avatarPath}`);
  }
  if (info.size > MAX_AVATAR_BYTES) {
    throw new Error(
      `Avatar file is too large (${Math.round(info.size / 1024)} KB). Maximum allowed is 512 KB.`,
    );
  }
  const buffer = await readFile(absPath);
  return {
    dataUri: `data:${mimeType};base64,${buffer.toString("base64")}`,
    mimeType,
    bytes: info.size,
  };
}

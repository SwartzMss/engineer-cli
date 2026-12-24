#!/usr/bin/env node
/**
 * render-card.mjs — Offline multi-theme card renderer for dev-wrapped.
 * Pure Node.js ESM (Node 18.19+), zero third-party dependencies.
 *
 * Outputs:
 * - Self-contained interactive HTML card (with 3 themes, hero portraits, safe toggle, offline SVG/PNG export)
 * - Standalone static SVG card (receipt / cyber / rpg)
 * - Plain-text terminal receipt (.txt)
 */

import { motorHtml, motorSvg } from "./lib/motor-card.mjs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  loadAvatarDataUri,
  loadPersonaPack,
  CAST_NAMES,
  matchCharacter,
} from "./lib/character.mjs";
import { getAllEmblemsMap, getEmblemInnerSvg } from "./lib/emblems.mjs";

const TEMPLATE_PATH = fileURLToPath(new URL("../assets/card-template.html", import.meta.url));
const VALID_THEMES = new Set(["receipt", "cyber", "rpg"]);

function printHelp() {
  console.log(`Usage: node render-card.mjs --recap <recap.json> [options]

Options:
  --recap <path>          Path to recap.json produced by aggregate-recap.mjs (required)
  --narrative <path>      Optional Agent-crafted narrative.json to personalize copy & hero
  --theme <name>          Initial/static theme: receipt | cyber | rpg (default: receipt)
  --cast leapmotor        Use the standalone car layout instead of --theme (e.g. --character d19)
  --cast <default|${CAST_NAMES.join("|")}> Enable/switch character portrait cast (works on older recap.json too)
  --persona-pack <path>   Custom JSON persona pack file (overrides --cast)
  --character <id>        Force a specific hero ID from the active cast
  --avatar <image>        Local avatar image (png/jpg/webp/svg, <= 512KB) embedded as Base64
  --safe                  Default to anonymized safe view in HTML / render safe SVG & receipt
  --strip-raw             Physically strip all raw repo/issue/colleague strings from output files
  --html-out <path>       Write self-contained offline interactive HTML card
  --svg-out <path>        Write standalone vector SVG card
  --receipt-out <path>    Write plain-text terminal receipt with final narrative
  --help                  Show this help message`);
}

function parseArgs(argv) {
  const options = {
    recap: null,
    narrative: null,
    theme: "receipt",
    cast: null,
    personaPack: null,
    character: null,
    avatar: null,
    safe: false,
    stripRaw: false,
    htmlOut: null,
    svgOut: null,
    receiptOut: null,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else if (arg === "--recap") {
      options.recap = argv[++i] ?? null;
    } else if (arg === "--narrative") {
      options.narrative = argv[++i] ?? null;
    } else if (arg === "--theme") {
      options.theme = (argv[++i] ?? "receipt").toLowerCase();
    } else if (arg === "--cast") {
      options.cast = (argv[++i] ?? "").toLowerCase();
    } else if (arg === "--persona-pack") {
      options.personaPack = argv[++i] ?? null;
    } else if (arg === "--character") {
      options.character = argv[++i] ?? null;
    } else if (arg === "--avatar") {
      options.avatar = argv[++i] ?? null;
    } else if (arg === "--safe") {
      options.safe = true;
    } else if (arg === "--strip-raw") {
      options.stripRaw = true;
      options.safe = true;
    } else if (arg === "--html-out") {
      options.htmlOut = argv[++i] ?? null;
    } else if (arg === "--svg-out") {
      options.svgOut = argv[++i] ?? null;
    } else if (arg === "--receipt-out") {
      options.receiptOut = argv[++i] ?? null;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return options;
}

function escXml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeJsonForHtmlScript(value) {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function wrapUnits(text, maxUnits) {
  const lines = [];
  let cur = "";
  let units = 0;
  for (const ch of String(text ?? "")) {
    if (ch === "\n") {
      lines.push(cur);
      cur = "";
      units = 0;
      continue;
    }
    const w = ch.charCodeAt(0) > 127 ? 1 : 0.56;
    if (units + w > maxUnits && cur.length > 0) {
      lines.push(cur);
      cur = ch;
      units = w;
    } else {
      cur += ch;
      units += w;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

function num(n) {
  return Number(n ?? 0).toLocaleString("en-US");
}

function facetsText(c) {
  if (!c?.battle || !c.teamwork) return "";
  return `隐藏：${c.runnerUp?.name ?? "—"} · 战斗：${c.battle.name} · 团队：${c.teamwork.name}`;
}

async function resolveCharacterOverlay(recap, narrative, options) {
  const forcedId = options.character || narrative?.characterId || null;
  let character = null;

  if (options.personaPack) {
    const pack = await loadPersonaPack(options.personaPack);
    character = matchCharacter(recap, {
      cast: pack.castName,
      heroes: pack.heroes,
      forcedCharacterId: forcedId,
    });
  } else if (options.cast === "default" && !forcedId) {
    character = null;
  } else if (CAST_NAMES.includes(options.cast) || forcedId) {
    character = matchCharacter(recap, {
      cast: CAST_NAMES.includes(options.cast) ? options.cast : "marvel",
      forcedCharacterId: forcedId,
    });
  } else if (recap.character) {
    character = structuredClone(recap.character);
  }

  if (character && narrative) {
    if (typeof narrative.characterQuote === "string" && narrative.characterQuote.trim()) {
      character.quote = narrative.characterQuote.trim();
    }
    if (Array.isArray(narrative.characterReasons) && narrative.characterReasons.length > 0) {
      character.matchReasons = narrative.characterReasons.map((r) => String(r)).slice(0, 2);
    }
    if (Array.isArray(narrative.safeCharacterReasons) && narrative.safeCharacterReasons.length > 0) {
      character.safeMatchReasons = narrative.safeCharacterReasons.map((r) => String(r)).slice(0, 2);
    }
  }

  const avatarSource = options.avatar || narrative?.characterAvatar || null;
  if (avatarSource) {
    const loaded = await loadAvatarDataUri(avatarSource);
    if (!character) {
      character = matchCharacter(recap, { cast: "marvel" });
    }
    character.avatarDataUri = loaded.dataUri;
  }

  return character;
}

function stripRawFields(recap, narrative) {
  const cleanRecap = structuredClone(recap);
  cleanRecap.meta.strictSafe = true;
  cleanRecap.meta.user.displayName = cleanRecap.meta.user.safeName;
  cleanRecap.codeStyle.topRepos = (cleanRecap.codeStyle.topRepos ?? []).map((r) => ({
    ...r,
    name: r.safeName,
  }));
  cleanRecap.collaboration.topPartners = (cleanRecap.collaboration.topPartners ?? []).map((p) => ({
    ...p,
    name: p.safeName,
  }));
  if (cleanRecap.rhythm.latestNightSpot) {
    cleanRecap.rhythm.latestNightSpot.repo = cleanRecap.rhythm.latestNightSpot.safeRepo;
    cleanRecap.rhythm.latestNightSpot.subject = cleanRecap.rhythm.latestNightSpot.safeSubject;
  }
  if (cleanRecap.commitSoul?.shortest) {
    cleanRecap.commitSoul.shortest.repo = cleanRecap.commitSoul.shortest.safeRepo;
    cleanRecap.commitSoul.shortest.subject = cleanRecap.commitSoul.shortest.safeSubject;
  }
  if (cleanRecap.commitSoul?.longest) {
    cleanRecap.commitSoul.longest.repo = cleanRecap.commitSoul.longest.safeRepo;
    cleanRecap.commitSoul.longest.subject = cleanRecap.commitSoul.longest.safeSubject;
  }
  if (cleanRecap.bossFight) {
    cleanRecap.bossFight.key = cleanRecap.bossFight.safeKey;
    cleanRecap.bossFight.project = cleanRecap.bossFight.safeProject;
    cleanRecap.bossFight.title = cleanRecap.bossFight.safeTitle;
    cleanRecap.bossFight.summary = cleanRecap.bossFight.safeSummary;
  }
  cleanRecap.persona.oneLiner = cleanRecap.persona.safeOneLiner || cleanRecap.persona.oneLiner;
  cleanRecap.persona.letter = cleanRecap.persona.safeLetter || cleanRecap.persona.letter;
  if (cleanRecap.character) {
    cleanRecap.character.matchReasons = [...(cleanRecap.character.safeMatchReasons ?? [])];
  }
  cleanRecap.achievements = (cleanRecap.achievements ?? []).map((a) => ({
    ...a,
    subtitle: a.safeSubtitle ?? a.subtitle,
    detail: a.safeDetail,
  }));
  cleanRecap.meta.sources = (cleanRecap.meta.sources ?? []).map((src) => ({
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
  cleanRecap.warnings = (cleanRecap.warnings ?? []).filter((w) => String(w).startsWith("未接入"));

  const cleanNarrative = narrative ? structuredClone(narrative) : {};
  if (cleanNarrative.safeOneLiner) cleanNarrative.oneLiner = cleanNarrative.safeOneLiner;
  else delete cleanNarrative.oneLiner;
  if (cleanNarrative.safeLetter) cleanNarrative.letter = cleanNarrative.safeLetter;
  else delete cleanNarrative.letter;
  if (cleanNarrative.safeCharacterReasons) {
    cleanNarrative.characterReasons = cleanNarrative.safeCharacterReasons;
  } else {
    delete cleanNarrative.characterReasons;
  }
  delete cleanNarrative.bossFightCaption;
  delete cleanNarrative.characterAvatar;

  return { cleanRecap, cleanNarrative };
}

function resolveView(recap, narrative, safe) {
  const useSafe = Boolean(safe || recap.meta.strictSafe);
  const n = narrative || {};
  const c = recap.character ?? null;
  const character = c
    ? {
        ...c,
        shownReasons: useSafe ? (c.safeMatchReasons ?? []) : (c.matchReasons ?? c.safeMatchReasons ?? []),
      }
    : null;

  return {
    recap,
    useSafe,
    userName: useSafe ? recap.meta.user.safeName : recap.meta.user.displayName,
    personaTitle: n.personaTitle || recap.persona.title,
    personaBadge: n.personaBadge || recap.persona.badge,
    oneLiner: useSafe
      ? (n.safeOneLiner || recap.persona.safeOneLiner || recap.persona.oneLiner)
      : (n.oneLiner || recap.persona.oneLiner),
    letter: useSafe
      ? (n.safeLetter || recap.persona.safeLetter || recap.persona.letter)
      : (n.letter || recap.persona.letter),
    closingWish: n.closingWish || recap.persona.closingWish,
    bossSummary: recap.bossFight
      ? (useSafe ? recap.bossFight.safeSummary : (n.bossFightCaption || recap.bossFight.summary))
      : null,
    topPartner: recap.collaboration.topPartners?.[0]
      ? {
          name: useSafe
            ? recap.collaboration.topPartners[0].safeName
            : recap.collaboration.topPartners[0].name,
          interactions: recap.collaboration.topPartners[0].interactions,
        }
      : null,
    character,
    achievements: (recap.achievements ?? []).map((a) => ({
      ...a,
      shownDetail: useSafe ? a.safeDetail : a.detail,
    })),
  };
}

function buildTerminalReceipt(recap, narrative, safe) {
  const v = resolveView(recap, narrative, safe);
  const s = recap.summary;
  const r = recap.rhythm;
  const width = 46;
  const hr = "=".repeat(width);
  const dash = "-".repeat(width);
  const row = (k, val) => {
    const left = `  ${k}`;
    const right = `${val}  `;
    const pad = Math.max(1, width - left.length - right.length);
    return `${left}${".".repeat(pad)}${right}`;
  };

  const lines = [
    hr,
    `  DEV WRAPPED RECEIPT  //  ${recap.meta.period.label}`,
    `  ENGINEER: ${v.userName}   (${recap.meta.period.since} ~ ${recap.meta.period.until})`,
    hr,
    `  PERSONA : [${v.personaTitle}]  ${v.personaBadge}`,
  ];
  if (v.character) {
    lines.push(
      `  HERO    : ${v.character.name}${v.character.alias ? ` (${v.character.alias})` : ""} · ${v.character.matchScore}%`,
    );
  }
  lines.push(`  RHYTHM  : ${r.archetype} (Peak ${r.peakHourRange})`, dash);
  lines.push(
    row("ACTIVE DAYS", `${s.activeDays} days`),
    row("COMMITS", `${s.totalCommits}`),
    row("LINES ADDED", `+${num(s.additions)}`),
    row("LINES DELETED", `-${num(s.deletions)}`),
    row("REPOSITORIES", `${s.reposCount}`),
  );
  if (s.mrsAuthored > 0 || s.reviewsGiven > 0) {
    lines.push(row("MRs MERGED", `${s.mrsMerged} / ${s.mrsAuthored}`));
    lines.push(row("REVIEWS GIVEN", `${s.reviewsGiven}`));
  }
  if (s.issuesResolved > 0) {
    lines.push(row("ISSUES RESOLVED", `${s.issuesResolved} (High: ${s.highSeverityIssuesResolved})`));
  }
  lines.push(row("LONGEST STREAK", `${r.longestStreakDays} days`));
  lines.push(row("FRIDAY PM PUSH", `${r.fridayAfternoonCommits}`));
  if (v.topPartner) {
    lines.push(row("TOP PARTNER", `${v.topPartner.name} (${v.topPartner.interactions})`));
  }
  lines.push(dash);
  if (v.character) {
    lines.push(`  HERO QUOTE: "${v.character.quote}"`);
    if (v.character.battle && v.character.teamwork) {
      lines.push(`  战斗人格：${v.character.battle.name} ｜ 团队人格：${v.character.teamwork.name}`);
    }
    if (v.character.runnerUp) {
      lines.push(`  RUNNER-UP : ${v.character.runnerUp.name} (${v.character.runnerUp.matchScore}%)`);
    }
    lines.push(dash);
  }
  if (v.bossSummary) {
    lines.push("  BOSS FIGHT:");
    lines.push(`  ${v.bossSummary}`);
    lines.push(dash);
  }
  lines.push(`  "${v.oneLiner}"`);
  lines.push(dash);
  lines.push(`  WISH: ${v.closingWish}`);
  lines.push(`  MODE: ${v.useSafe ? "SAFE / ANONYMIZED" : "PERSONAL (CONTAINS REPO NAMES)"}`);
  lines.push("  |||| ||| || |||| | ||| || |||| ||| ||||");
  lines.push(hr);
  return `${lines.join("\n")}\n`;
}

function renderPortraitSvg(character, x, y, size, variant, clipId) {
  if (!character) return "";
  const strokeColor = variant === "mono" ? "#1c1f23" : (character.palette?.primary || "#fbbf24");
  if (character.avatarDataUri) {
    const cx = x + size / 2;
    const cy = y + size / 2;
    const r = size / 2 - 2;
    return `<defs><clipPath id="${clipId}"><circle cx="${cx}" cy="${cy}" r="${r}" /></clipPath></defs>
  <image x="${x}" y="${y}" width="${size}" height="${size}" href="${escXml(character.avatarDataUri)}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${clipId})" />
  <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${escXml(strokeColor)}" stroke-width="2.5" />`;
  }
  return `<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="0 0 96 96">${getEmblemInnerSvg(character.emblemId, variant)}</svg>`;
}

function buildMonthlyChartSvg(monthlyCounts, startColor = "#38bdf8", endColor = "#34d399") {
  const items = (monthlyCounts ?? []).slice(-12);
  if (items.length === 0) return "";
  const maxVal = Math.max(1, ...items.map((m) => m.commits));
  const width = 660;
  const height = 108;
  const barW = Math.max(14, Math.floor((width - 20) / items.length) - 8);
  const parts = [];
  items.forEach((m, i) => {
    const h = Math.max(4, Math.round((m.commits / maxVal) * 68));
    const x = 14 + i * (barW + 8);
    const y = 78 - h;
    parts.push(
      `<rect x="${x}" y="${y}" width="${barW}" height="${h}" rx="4" fill="url(#cyberBarGrad)" />`,
      `<text x="${x + barW / 2}" y="96" text-anchor="middle" fill="#94a3b8" font-size="11" font-family="monospace">${escXml(m.month.slice(5))}</text>`,
      m.commits > 0
        ? `<text x="${x + barW / 2}" y="${y - 4}" text-anchor="middle" fill="#cbd5e1" font-size="10" font-family="monospace">${m.commits}</text>`
        : "",
    );
  });
  return `<svg x="50" y="268" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <defs>
      <linearGradient id="cyberBarGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${escXml(startColor)}" />
        <stop offset="100%" stop-color="${escXml(endColor)}" />
      </linearGradient>
    </defs>
    ${parts.join("")}
  </svg>`;
}

function buildRadarSvg(stats, strokeColor = "#fbbf24", fillColor = "rgba(245,158,11,0.28)", x = 64, y = 138) {
  const axes = [
    { key: "delivery", label: "交付力" },
    { key: "bugHunting", label: "排雷力" },
    { key: "refactoring", label: "重构力" },
    { key: "resilience", label: "抗压力" },
    { key: "teamwork", label: "协作力" },
  ];
  const cx = 115;
  const cy = 112;
  const radius = 74;
  const pointAt = (idx, ratio) => {
    const angle = -Math.PI / 2 + (idx * 2 * Math.PI) / axes.length;
    return [cx + Math.cos(angle) * radius * ratio, cy + Math.sin(angle) * radius * ratio];
  };
  const rings = [0.33, 0.66, 1].map((lvl) => {
    const pts = axes.map((_, i) => pointAt(i, lvl).map((v) => v.toFixed(1)).join(",")).join(" ");
    return `<polygon points="${pts}" fill="none" stroke="rgba(196,181,253,0.25)" stroke-width="1" />`;
  });
  const spokes = axes.map((_, i) => {
    const [px, py] = pointAt(i, 1);
    return `<line x1="${cx}" y1="${cy}" x2="${px.toFixed(1)}" y2="${py.toFixed(1)}" stroke="rgba(196,181,253,0.22)" stroke-width="1" />`;
  });
  const dataPts = axes.map((a, i) => pointAt(i, Math.max(0.1, (stats[a.key] ?? 50) / 100)));
  const poly = dataPts.map((p) => p.map((v) => v.toFixed(1)).join(",")).join(" ");
  const dots = dataPts.map(
    ([px, py]) => `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="3.5" fill="${escXml(strokeColor)}" />`,
  );
  const labels = axes.map((a, i) => {
    const [px, py] = pointAt(i, 1.24);
    return `<text x="${px.toFixed(1)}" y="${(py + 4).toFixed(1)}" text-anchor="middle" fill="#e9d5ff" font-size="11">${escXml(a.label)}</text>`;
  });

  return `<svg x="${x}" y="${y}" width="225" height="220" viewBox="0 0 230 225">
    ${rings.join("")}
    ${spokes.join("")}
    <polygon points="${poly}" fill="${escXml(fillColor)}" stroke="${escXml(strokeColor)}" stroke-width="2" />
    ${dots.join("")}
    ${labels.join("")}
  </svg>`;
}

function buildStaticSvg(recap, narrative, theme, safe) {
  const v = resolveView(recap, narrative, safe);
  const s = recap.summary;
  const r = recap.rhythm;
  const c = v.character;
  const fontSans = "'PingFang SC','Microsoft YaHei','Noto Sans SC',sans-serif";
  const fontMono = "'Cascadia Code','JetBrains Mono',Consolas,monospace";

  if (theme === "receipt") {
    const W = 540;
    const rows = [
      ["ACTIVE DAYS", `${s.activeDays} days`],
      ["COMMITS", `${num(s.totalCommits)}`],
      ["LINES ADDED", `+${num(s.additions)}`],
      ["LINES DELETED", `-${num(s.deletions)}`],
      ["REPOSITORIES", `${s.reposCount}`],
      ["LONGEST STREAK", `${r.longestStreakDays} days`],
      ["PEAK RHYTHM", `${r.archetype} (${r.peakHourRange})`],
      ["FRIDAY PM PUSH", `${r.fridayAfternoonCommits}`],
    ];
    if (s.mrsAuthored > 0 || s.reviewsGiven > 0) {
      rows.push(["MRs MERGED / REV", `${s.mrsMerged} / ${s.reviewsGiven}`]);
    }
    if (s.issuesResolved > 0) {
      rows.push(["ISSUES SOLVED", `${s.issuesResolved} (High: ${s.highSeverityIssuesResolved})`]);
    }
    if (v.topPartner) {
      rows.push(["TOP PARTNER", `${v.topPartner.name} (${v.topPartner.interactions})`]);
    }
    if (c) {
      rows.push(["HERO ARCHETYPE", `${c.name} (${c.matchScore}%)`]);
    }

    const oneLines = wrapUnits(v.oneLiner, c ? 24 : 28).slice(0, 3);
    const heroLines = c ? wrapUnits(c.quote, 26).slice(0, 2) : [];
    if (facetsText(c)) heroLines.push(facetsText(c));
    const bossLines = v.bossSummary ? wrapUnits(v.bossSummary, 30).slice(0, 4) : [];
    const letterLines = wrapUnits(v.letter, 30).slice(0, 8);

    let y = 26;
    const els = [];
    els.push(`<text x="${W / 2}" y="${(y += 18)}" text-anchor="middle" fill="#6b7280" font-size="11" font-family="${fontMono}" letter-spacing="3">DEV WRAPPED // ENGINEERING RECEIPT</text>`);
    els.push(`<text x="${W / 2}" y="${(y += 30)}" text-anchor="middle" fill="#111827" font-size="24" font-weight="800" font-family="${fontSans}">${escXml(recap.meta.period.label)}</text>`);
    els.push(`<text x="${W / 2}" y="${(y += 22)}" text-anchor="middle" fill="#4b5563" font-size="12" font-family="${fontMono}">${escXml(v.userName)} · ${escXml(recap.meta.period.since)} ~ ${escXml(recap.meta.period.until)}</text>`);
    els.push(`<line x1="32" y1="${(y += 16)}" x2="${W - 32}" y2="${y}" stroke="#1c1f23" stroke-width="2" />`);

    const boxY = y + 14;
    const boxH = Math.max(c ? 86 : 64, 44 + oneLines.length * 20);
    els.push(`<rect x="32" y="${boxY}" width="${W - 64}" height="${boxH}" rx="8" fill="#1c1f23" />`);
    els.push(`<text x="48" y="${boxY + 28}" fill="#fdfbf6" font-size="19" font-weight="800" font-family="${fontSans}">${escXml(v.personaTitle)}</text>`);
    els.push(`<text x="${c ? W - 108 : W - 48}" y="${boxY + 26}" text-anchor="end" fill="#cbd5e1" font-size="11" font-family="${fontMono}">${escXml(v.personaBadge)}</text>`);
    oneLines.forEach((ln, idx) => {
      els.push(`<text x="48" y="${boxY + 50 + idx * 20}" fill="#e5e7eb" font-size="13" font-family="${fontSans}">${escXml(ln)}</text>`);
    });
    if (c) {
      els.push(`<circle cx="${W - 68}" cy="${boxY + boxH / 2}" r="28" fill="#fdfbf6" />`);
      els.push(renderPortraitSvg(c, W - 94, Math.round(boxY + boxH / 2 - 26), 52, "mono", "rcp-avatar"));
    }
    y = boxY + boxH + 18;

    els.push(`<line x1="32" y1="${y}" x2="${W - 32}" y2="${y}" stroke="#9ca3af" stroke-dasharray="4 4" />`);
    for (const [k, val] of rows) {
      y += 24;
      els.push(`<text x="36" y="${y}" fill="#4b5563" font-size="13" font-family="${fontMono}">${escXml(k)}</text>`);
      els.push(`<text x="${W - 36}" y="${y}" text-anchor="end" fill="#111827" font-size="13" font-weight="700" font-family="${fontMono}">${escXml(val)}</text>`);
    }
    els.push(`<line x1="32" y1="${(y += 14)}" x2="${W - 32}" y2="${y}" stroke="#9ca3af" stroke-dasharray="4 4" />`);

    if (c) {
      const hy = y + 14;
      const hh = 34 + heroLines.length * 20;
      els.push(`<rect x="32" y="${hy}" width="${W - 64}" height="${hh}" rx="6" fill="#f5f1e6" stroke="#1c1f23" stroke-dasharray="4 3" />`);
      els.push(`<text x="46" y="${hy + 20}" fill="#1c1f23" font-size="11" font-weight="700" font-family="${fontMono}">HERO // ${escXml(c.name)} (${escXml(c.roleTitle)}) · ${c.matchScore}%</text>`);
      heroLines.forEach((ln, i) => {
        els.push(`<text x="46" y="${hy + 41 + i * 20}" fill="#1f2937" font-size="13" font-family="${fontSans}">${escXml(ln)}</text>`);
      });
      y = hy + hh;
    }

    if (bossLines.length > 0) {
      const by = y + 14;
      const bh = 30 + bossLines.length * 20;
      els.push(`<rect x="32" y="${by}" width="${W - 64}" height="${bh}" rx="6" fill="#f5f1e6" stroke="#d1d5db" />`);
      els.push(`<text x="46" y="${by + 20}" fill="#6b7280" font-size="11" font-weight="700" font-family="${fontMono}">BOSS FIGHT // 年度硬骨头</text>`);
      bossLines.forEach((ln, i) => {
        els.push(`<text x="46" y="${by + 40 + i * 20}" fill="#1f2937" font-size="13" font-family="${fontSans}">${escXml(ln)}</text>`);
      });
      y = by + bh;
    }

    const ly = y + 14;
    const lh = 30 + letterLines.length * 21;
    els.push(`<rect x="32" y="${ly}" width="${W - 64}" height="${lh}" rx="6" fill="#f5f1e6" stroke="#d1d5db" />`);
    els.push(`<text x="46" y="${ly + 20}" fill="#6b7280" font-size="11" font-weight="700" font-family="${fontMono}">NOTE TO SELF // 致这一年的你</text>`);
    letterLines.forEach((ln, i) => {
      els.push(`<text x="46" y="${ly + 41 + i * 21}" fill="#1f2937" font-size="13" font-family="${fontSans}">${escXml(ln)}</text>`);
    });
    y = ly + lh + 18;

    els.push(`<line x1="32" y1="${y}" x2="${W - 32}" y2="${y}" stroke="#1c1f23" stroke-width="2" />`);
    els.push(`<text x="${W / 2}" y="${(y += 26)}" text-anchor="middle" fill="#111827" font-size="13" font-weight="700" font-family="${fontSans}">${escXml(v.closingWish)}</text>`);
    els.push(`<text x="${W / 2}" y="${(y += 22)}" text-anchor="middle" fill="#6b7280" font-size="11" font-family="${fontMono}">${v.useSafe ? "SAFE SHARE EDITION" : "PERSONAL ARCHIVE EDITION"}</text>`);
    const H = y + 30;
    return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">\n  <rect width="${W}" height="${H}" rx="10" fill="#fdfbf6" stroke="#1c1f23" stroke-width="4" stroke-dasharray="10 6" />\n  ${els.join("\n  ")}\n</svg>\n`;
  }

  if (theme === "rpg") {
    const W = 760;
    const stats = recap.rpgStats;
    const pPrimary = c?.palette?.primary || "#f59e0b";
    const pSecondary = c?.palette?.secondary || "#f472b6";
    const pSurface = c?.palette?.surface || "#1b1528";
    const pGlow = c?.palette?.glow || "rgba(245,158,11,0.28)";
    const pAccentText = c?.palette?.accentText || "#fcd34d";

    const bars = [
      ["交付力 Delivery", stats.delivery],
      ["排雷力 Bug Hunting", stats.bugHunting],
      ["重构力 Refactoring", stats.refactoring],
      ["抗压力 Resilience", stats.resilience],
      ["协作力 Teamwork", stats.teamwork],
    ];
    const heroHeaderOffset = c ? 58 : 0;
    const letterLines = wrapUnits(v.letter, 44).slice(0, 6);
    const noteY = 528 + heroHeaderOffset;
    const H = noteY + letterLines.length * 22 + 54;

    const barEls = bars
      .map(([lbl, val], i) => {
        const by = 148 + heroHeaderOffset + i * 44;
        const fillW = Math.round((val / 100) * 320);
        return `<text x="370" y="${by}" fill="#f5f3ff" font-size="13" font-family="${fontSans}">${escXml(lbl)}</text>
    <text x="690" y="${by}" text-anchor="end" fill="${escXml(pAccentText)}" font-size="13" font-weight="700" font-family="${fontMono}">${val} / 100</text>
    <rect x="370" y="${by + 8}" width="320" height="8" rx="4" fill="rgba(255,255,255,0.12)" />
    <rect x="370" y="${by + 8}" width="${fillW}" height="8" rx="4" fill="url(#rpgBar)" />`;
      })
      .join("\n    ");

    const medals = v.achievements
      .slice(0, 4)
      .map((a, i) => {
        const col = i % 2;
        const row = Math.floor(i / 2);
        const mx = 36 + col * 352;
        const my = 382 + heroHeaderOffset + row * 68;
        const desc = wrapUnits(a.shownDetail, 24)[0] || "";
        return `<rect x="${mx}" y="${my}" width="336" height="58" rx="10" fill="rgba(15,10,26,0.72)" stroke="rgba(196,181,253,0.28)" />
    <text x="${mx + 14}" y="${my + 24}" fill="#fef3c7" font-size="14" font-weight="700" font-family="${fontSans}">${escXml(a.icon)} ${escXml(a.title)}</text>
    <text x="${mx + 322}" y="${my + 22}" text-anchor="end" fill="${escXml(pAccentText)}" font-size="11" font-family="${fontMono}">${escXml(a.rarity)}</text>
    <text x="${mx + 14}" y="${my + 45}" fill="#cbd5e1" font-size="12" font-family="${fontSans}">${escXml(desc)}</text>`;
      })
      .join("\n    ");

    const noteLines = letterLines
      .map((ln, i) => `<text x="52" y="${noteY + 26 + i * 22}" fill="#ede9fe" font-size="13" font-family="${fontSans}">${escXml(ln)}</text>`)
      .join("\n    ");

    const heroHeader = c
      ? `${renderPortraitSvg(c, 36, 26, 86, "color", "rpg-avatar")}
  <rect x="138" y="26" width="210" height="24" rx="6" fill="${escXml(pPrimary)}" />
  <text x="243" y="42" text-anchor="middle" fill="#ffffff" font-size="12" font-weight="800" font-family="${fontMono}">${escXml(c.rarity)} · ${escXml(c.codename)} ${c.matchScore}%</text>
  <text x="138" y="84" fill="#fef3c7" font-size="27" font-weight="800" font-family="${fontSans}">${escXml(v.userName)} · ${escXml(c.name)}</text>
  <text x="138" y="108" fill="${escXml(pAccentText)}" font-size="13" font-family="${fontSans}">${escXml(c.roleTitle)}${c.runnerUp && !c.battle ? ` ｜ 隐藏副人格：${escXml(c.runnerUp.name)} ${c.runnerUp.matchScore}%` : ""}</text>
  <rect x="36" y="124" width="${W - 72}" height="50" rx="10" fill="rgba(15,10,26,0.58)" stroke="${escXml(pPrimary)}" stroke-opacity="0.55" />
  <text x="52" y="146" fill="#f8fafc" font-size="13" font-weight="600" font-family="${fontSans}">“${escXml(wrapUnits(c.quote, 42)[0] || "")}”</text>
  <text x="52" y="165" fill="#cbd5e1" font-size="11.5" font-family="${fontSans}">${escXml(facetsText(c) || wrapUnits(c.shownReasons.join(" · "), 48)[0] || "")}</text>`
      : `<rect x="36" y="28" width="164" height="24" rx="6" fill="${escXml(pPrimary)}" />
  <text x="118" y="44" text-anchor="middle" fill="#1f1607" font-size="12" font-weight="800" font-family="${fontMono}">${escXml(v.personaBadge)}</text>
  <text x="36" y="88" fill="#fef3c7" font-size="28" font-weight="800" font-family="${fontSans}">${escXml(v.userName)} · ${escXml(v.personaTitle)}</text>
  <text x="36" y="114" fill="#c4b5fd" font-size="13" font-family="${fontSans}">${escXml(recap.meta.period.label)} ｜ ${escXml(wrapUnits(v.oneLiner, 36)[0] || "")}</text>`;

    return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="rpgBg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${escXml(pSurface)}" />
      <stop offset="100%" stop-color="#120e1c" />
    </linearGradient>
    <linearGradient id="rpgBar" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="${escXml(pPrimary)}" />
      <stop offset="100%" stop-color="${escXml(pSecondary)}" />
    </linearGradient>
  </defs>
  <rect width="${W}" height="${H}" rx="20" fill="url(#rpgBg)" stroke="${escXml(pPrimary)}" stroke-width="2" />
  ${heroHeader}
  <rect x="36" y="${132 + heroHeaderOffset}" width="290" height="232" rx="14" fill="rgba(15,10,26,0.68)" stroke="rgba(196,181,253,0.22)" />
  ${buildRadarSvg(stats, pPrimary, pGlow, 64, 138 + heroHeaderOffset)}
  ${barEls}
  ${medals}
  <rect x="36" y="${noteY - 4}" width="${W - 72}" height="${letterLines.length * 22 + 34}" rx="12" fill="rgba(255,255,255,0.05)" stroke="${escXml(pPrimary)}" stroke-opacity="0.35" />
  ${noteLines}
</svg>\n`;
  }

  // Cyber theme
  const W = 760;
  const pPrimary = c?.palette?.primary || "#38bdf8";
  const pSecondary = c?.palette?.secondary || "#34d399";
  const pAccentText = c?.palette?.accentText || "#6ee7b7";
  const letterLines = wrapUnits(v.letter, 44).slice(0, 6);
  const H = 560 + letterLines.length * 22;
  const statBoxes = [
    ["ACTIVE DAYS", String(s.activeDays), `连击 ${r.longestStreakDays} 天`],
    ["COMMITS", num(s.totalCommits), `${s.reposCount} 个仓库`],
    ["CODE CHURN", `+${num(s.additions)}`, `清理 -${num(s.deletions)}`],
    [
      s.issuesResolved > 0 ? "ISSUES SOLVED" : "MRs MERGED",
      String(s.issuesResolved > 0 ? s.issuesResolved : s.mrsMerged),
      s.issuesResolved > 0 ? `高优 ${s.highSeverityIssuesResolved} 张` : `评审 ${s.reviewsGiven} 次`,
    ],
  ];
  const statCards = statBoxes
    .map(([lbl, val, sub], i) => {
      const sx = 36 + i * 176;
      return `<rect x="${sx}" y="136" width="164" height="84" rx="12" fill="rgba(15,23,42,0.85)" stroke="rgba(148,163,184,0.22)" />
    <text x="${sx + 14}" y="158" fill="#94a3b8" font-size="11" font-family="${fontMono}">${escXml(lbl)}</text>
    <text x="${sx + 14}" y="188" fill="#f8fafc" font-size="22" font-weight="700" font-family="${fontMono}">${escXml(val)}</text>
    <text x="${sx + 14}" y="208" fill="${escXml(pAccentText)}" font-size="11" font-family="${fontSans}">${escXml(sub)}</text>`;
    })
    .join("\n  ");

  const noteY = 414;
  const noteEls = letterLines
    .map((ln, i) => `<text x="54" y="${noteY + 40 + i * 22}" fill="#e2e8f0" font-size="13" font-family="${fontSans}">${escXml(ln)}</text>`)
    .join("\n  ");

  const heroCorner = c
    ? `${renderPortraitSvg(c, W - 104, 42, 68, "color", "cyber-avatar")}
  <text x="${W - 116}" y="70" text-anchor="end" fill="${escXml(pAccentText)}" font-size="12" font-weight="700" font-family="${fontMono}">HERO://${escXml(c.codename)} · ${c.matchScore}%</text>
  <text x="${W - 116}" y="92" text-anchor="end" fill="#cbd5e1" font-size="12" font-family="${fontSans}">${escXml(c.name)} · ${escXml(c.roleTitle)}</text>`
    : `<text x="${W - 36}" y="84" text-anchor="end" fill="#6ee7b7" font-size="13" font-family="${fontMono}">${escXml(v.personaBadge)}</text>`;

  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="cyberBg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0b1220" />
      <stop offset="100%" stop-color="#111c33" />
    </linearGradient>
  </defs>
  <rect width="${W}" height="${H}" rx="18" fill="url(#cyberBg)" stroke="${escXml(pPrimary)}" stroke-opacity="0.55" stroke-width="2" />
  <text x="36" y="42" fill="${escXml(pAccentText)}" font-size="12" font-family="${fontMono}">$ dev-wrapped --user ${escXml(v.userName)} · ${escXml(recap.meta.period.label)}</text>
  <text x="36" y="88" fill="#f8fafc" font-size="30" font-weight="800" font-family="${fontSans}">${escXml(v.personaTitle)}</text>
  ${heroCorner}
  <text x="36" y="114" fill="#94a3b8" font-size="13" font-family="${fontSans}">${escXml(facetsText(c) || wrapUnits(c ? c.quote : v.oneLiner, 36)[0] || "")}</text>
  ${statCards}
  <rect x="36" y="236" width="688" height="156" rx="14" fill="rgba(15,23,42,0.72)" stroke="rgba(148,163,184,0.18)" />
  <text x="54" y="260" fill="${escXml(pAccentText)}" font-size="12" font-family="${fontMono}">MONTHLY PULSE // 月度活跃曲线</text>
  <text x="706" y="260" text-anchor="end" fill="#94a3b8" font-size="11" font-family="${fontMono}">PEAK ${escXml(r.peakHourRange)}</text>
  ${buildMonthlyChartSvg(r.monthlyCounts, pPrimary, pSecondary)}
  <rect x="36" y="${noteY}" width="688" height="${letterLines.length * 22 + 56}" rx="14" fill="rgba(15,23,42,0.72)" stroke="rgba(148,163,184,0.18)" />
  <text x="54" y="${noteY + 22}" fill="${escXml(pAccentText)}" font-size="12" font-family="${fontMono}">DISPATCH // 写给这一年的自己</text>
  ${noteEls}
  <text x="${W / 2}" y="${H - 22}" text-anchor="middle" fill="#94a3b8" font-size="12" font-family="${fontSans}">✨ ${escXml(v.closingWish)}</text>
</svg>\n`;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }
  if (!options.recap) {
    throw new Error("--recap <recap.json> is required. Run with --help for usage.");
  }
  if (!VALID_THEMES.has(options.theme)) {
    throw new Error(`Unsupported --theme "${options.theme}". Expected one of: receipt, cyber, rpg.`);
  }
  if (!options.personaPack && options.cast != null && options.cast !== "default" && !CAST_NAMES.includes(options.cast)) {
    throw new Error(`Unsupported --cast "${options.cast}". Expected default or ${CAST_NAMES.join(", ")}.`);
  }
  if (!options.htmlOut && !options.svgOut && !options.receiptOut) {
    throw new Error("Specify at least one output: --html-out, --svg-out, or --receipt-out.");
  }

  let recap = JSON.parse(await readFile(resolve(options.recap), "utf8"));
  let narrative = options.narrative
    ? JSON.parse(await readFile(resolve(options.narrative), "utf8"))
    : {};

  recap.character = await resolveCharacterOverlay(recap, narrative, options);

  const effectiveStrip = Boolean(options.stripRaw || recap?.meta?.strictSafe);
  if (effectiveStrip) {
    const stripped = stripRawFields(recap, narrative);
    recap = stripped.cleanRecap;
    narrative = stripped.cleanNarrative;
  }

  const motor = recap.character?.cast === "leapmotor" && !options.personaPack
    ? await motorSvg(recap, recap.character.id, { safe:Boolean(options.safe || effectiveStrip) }) : null;
  if (motor && options.htmlOut) {
    const path = resolve(options.htmlOut);
    await mkdir(dirname(path), {recursive:true});
    await writeFile(path, motorHtml([{model:recap.character.codename, svg:motor}]), "utf8");
  }
  const receiptSafe = buildTerminalReceipt(recap, narrative, true);
  const receiptPersonal = buildTerminalReceipt(recap, narrative, effectiveStrip);

  if (!motor && options.htmlOut) {
    const template = await readFile(TEMPLATE_PATH, "utf8");
    const embeddedPayload = {
      initialTheme: options.theme,
      defaultSafe: Boolean(options.safe || effectiveStrip),
      rawStripped: effectiveStrip,
      recap,
      narrative,
      emblems: getAllEmblemsMap(recap.character?.emblemId),
      receiptSafe,
      receiptPersonal,
    };
    const pageTitle = escXml(
      `Dev Wrapped · ${recap.character ? `${recap.character.name} · ` : ""}${recap.meta?.period?.label ?? "代码记忆"}`,
    );
    const html = template
      .replace("__PAGE_TITLE__", () => pageTitle)
      .replace("__WRAPPED_DATA_JSON__", () => safeJsonForHtmlScript(embeddedPayload));

    const htmlPath = resolve(options.htmlOut);
    await mkdir(dirname(htmlPath), { recursive: true });
    await writeFile(htmlPath, html, "utf8");
    console.error(`[render-card] Wrote interactive HTML card -> ${htmlPath}`);
  }

  if (options.svgOut) {
    const svg = motor || buildStaticSvg(recap, narrative, options.theme, Boolean(options.safe || effectiveStrip));
    const svgPath = resolve(options.svgOut);
    await mkdir(dirname(svgPath), { recursive: true });
    await writeFile(svgPath, svg, "utf8");
    console.error(`[render-card] Wrote static SVG (${motor ? "leapmotor" : options.theme}) -> ${svgPath}`);
  }

  if (options.receiptOut) {
    const receiptPath = resolve(options.receiptOut);
    await mkdir(dirname(receiptPath), { recursive: true });
    await writeFile(receiptPath, options.safe || effectiveStrip ? receiptSafe : receiptPersonal, "utf8");
    console.error(`[render-card] Wrote terminal receipt -> ${receiptPath}`);
  }
}

main().catch((error) => {
  console.error(`[render-card] Error: ${error.message}`);
  process.exit(1);
});

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, posix as posixPath, relative, resolve } from "node:path";
import {
  CODE_LANGS,
  CONCURRENCY_PATTERNS,
  ENTRYPOINT_PATTERNS,
  HEADER_SUFFIXES,
  IGNORE_DIRS,
  IGNORE_FILE_PATTERNS,
  LANG_BY_EXT,
  PERF_PATTERNS,
  SECURITY_PATTERNS,
} from "./constants.js";
import { isExistingFile, isRelativeTo, toPosix } from "./git-io.js";
import type { RepoMapHotspot, RepoMapResult, ReviewUnit } from "./types.js";

const RISK_PATTERNS: Record<string, readonly RegExp[]> = {
  security: SECURITY_PATTERNS,
  concurrency: CONCURRENCY_PATTERNS,
  perf: PERF_PATTERNS,
  entrypoint: ENTRYPOINT_PATTERNS,
};

const JS_IMPORT_RE =
  /(?:import\s+(?:[\s\S]*?\s+from\s+)?|export\s+[\s\S]*?\s+from\s+|require\s*\(\s*)["']([^"']+)["']/g;
const QUOTED_INCLUDE_RE = /^\s*#\s*include\s*"([^"\r\n]+)"/gm;
const NATIVE_MAIN_RE = /^\s*(?:int|auto)\s+main\s*\(/m;
const GO_IMPORT_SINGLE_RE = /^\s*import\s+(?:[.\w]+\s+)?"([^"]+)"\s*$/gm;
const GO_IMPORT_BLOCK_RE = /import\s*\(([\s\S]*?)\)/g;
const GO_IMPORT_PATH_RE = /"([^"]+)"/g;

const PY_TOP_SYMBOL_RE = /^(?:async\s+def|def|class)\s+([A-Za-z_]\w*)/gm;
const PY_IMPORT_RE = /^\s*import\s+([^\n#;]+)/gm;
const PY_FROM_IMPORT_RE =
  /^\s*from\s+(\.+[A-Za-z0-9_.]*|[A-Za-z_][A-Za-z0-9_.]*)\s+import\s+(?:\(([\s\S]*?)\)|([^\n#;]+))/gm;

const SYMBOL_PATTERNS: Record<string, readonly RegExp[]> = {
  javascript: [
    /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/gm,
    /^\s*(?:export\s+)?(?:default\s+)?class\s+([A-Za-z_$][\w$]*)/gm,
    /^\s*(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/gm,
  ],
  typescript: [
    /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/gm,
    /^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/gm,
    /^\s*(?:export\s+)?(?:interface|type)\s+([A-Za-z_$][\w$]*)/gm,
    /^\s*(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/gm,
  ],
  go: [
    /^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)\s*\(/gm,
    /^\s*type\s+([A-Za-z_]\w*)\s+(?:struct|interface)\b/gm,
  ],
  rust: [
    /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+([A-Za-z_]\w*)/gm,
    /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|trait)\s+([A-Za-z_]\w*)/gm,
  ],
  java: [
    /^\s*(?:public|private|protected)?\s*(?:static\s+)?(?:final\s+)?(?:abstract\s+)?(?:class|interface|enum|record)\s+([A-Za-z_]\w*)/gm,
  ],
  kotlin: [
    /^\s*(?:data\s+|sealed\s+|open\s+|abstract\s+)?(?:class|interface|object)\s+([A-Za-z_]\w*)/gm,
    /^\s*(?:suspend\s+)?fun\s+([A-Za-z_]\w*)/gm,
  ],
  c: [
    /^\s*(?:typedef\s+)?struct\s+([A-Za-z_]\w*)\b/gm,
    /^\s*(?:static\s+|inline\s+|extern\s+)*[A-Za-z_][\w\s*]+?\b([A-Za-z_]\w*)\s*\([^;{}]*\)\s*\{/gm,
  ],
  cpp: [
    /^\s*(?:class|struct|enum(?:\s+class)?|namespace)\s+([A-Za-z_]\w*)/gm,
    /^\s*(?:template\s*<[^>]*>\s*)?(?:static\s+|inline\s+|virtual\s+|constexpr\s+)*[A-Za-z_:][\w:\s*&<>]+?\b([A-Za-z_~]\w*)\s*\([^;{}]*\)\s*(?:const\s*)?(?:noexcept\s*)?(?:override\s*)?\{/gm,
  ],
};

const CONTROL_KEYWORDS = new Set(["if", "for", "while", "switch", "catch", "sizeof", "alignof"]);

const RULE_FILE_MAP: Record<string, string> = {
  logic: "references/rules-logic.md",
  security: "references/rules-security.md",
  concurrency: "references/rules-concurrency.md",
  architecture: "references/rules-architecture.md",
  perf: "references/rules-performance.md",
};

const CONTAINER_DIRS = new Set([
  "src",
  "lib",
  "app",
  "apps",
  "packages",
  "services",
  "internal",
  "cmd",
  "pkg",
]);

function globToRegExp(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp(`^${escaped}$`);
}

const IGNORE_FILE_REGEXES = IGNORE_FILE_PATTERNS.map(globToRegExp);

export function shouldIgnoreRelpath(relPosix: string): boolean {
  const parts = relPosix.split("/");
  if (parts.slice(0, -1).some((part) => IGNORE_DIRS.has(part))) return true;
  const name = parts.at(-1) ?? "";
  return IGNORE_FILE_REGEXES.some((re) => re.test(name));
}

export function matchesScope(rel: string, scopes: readonly string[]): boolean {
  if (scopes.length === 0) return true;
  const normRel = rel.replace(/^\/+|\/+$/g, "");
  for (const raw of scopes) {
    const s = toPosix(raw).replace(/^\/+|\/+$/g, "");
    if (s === "" || s === ".") return true;
    if (normRel === s || normRel.startsWith(`${s}/`)) return true;
  }
  return false;
}

export function listRepoFiles(
  repo: string,
  maxFiles: number,
  scopes: readonly string[] = [],
): string[] {
  const repoRoot = resolve(repo);
  const activeScopes = scopes.filter((s) => {
    const norm = toPosix(s).replace(/^\/+|\/+$/g, "");
    return norm !== "" && norm !== ".";
  });
  const files: string[] = [];

  if (existsSync(join(repoRoot, ".git"))) {
    const proc = spawnSync(
      "git",
      ["-C", repoRoot, "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
      { timeout: 20_000, maxBuffer: 32 * 1024 * 1024, windowsHide: true },
    );
    if (!proc.error && proc.status === 0 && proc.stdout) {
      const rawItems = proc.stdout.toString("utf8").split("\0");
      const seen = new Set<string>();
      for (const item of rawItems) {
        if (!item) continue;
        const rel = toPosix(item);
        if (seen.has(rel) || shouldIgnoreRelpath(rel)) continue;
        if (isExistingFile(join(repoRoot, rel))) {
          seen.add(rel);
          files.push(rel);
        }
      }
      files.sort((a, b) => {
        if (activeScopes.length > 0) {
          const aOut = matchesScope(a, activeScopes) ? 0 : 1;
          const bOut = matchesScope(b, activeScopes) ? 0 : 1;
          if (aOut !== bOut) return aOut - bOut;
        }
        return a < b ? -1 : a > b ? 1 : 0;
      });
      return files.slice(0, maxFiles);
    }
  }

  const seen = new Set<string>();
  const walkDir = (start: string): void => {
    if (!existsSync(start) || files.length >= maxFiles) return;
    let st;
    try {
      st = statSync(start);
    } catch {
      return;
    }
    if (st.isFile()) {
      const rel = toPosix(relative(repoRoot, start));
      if (!seen.has(rel) && !shouldIgnoreRelpath(rel)) {
        seen.add(rel);
        files.push(rel);
      }
      return;
    }
    const queue: string[] = [start];
    while (queue.length > 0 && files.length < maxFiles) {
      const current = queue.shift()!;
      let entries;
      try {
        entries = readdirSync(current, { withFileTypes: true });
      } catch {
        continue;
      }
      entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      const subdirs: string[] = [];
      for (const entry of entries) {
        if (entry.isDirectory()) {
          if (!IGNORE_DIRS.has(entry.name)) subdirs.push(join(current, entry.name));
        } else if (entry.isFile()) {
          const full = join(current, entry.name);
          const rel = toPosix(relative(repoRoot, full));
          if (seen.has(rel) || shouldIgnoreRelpath(rel)) continue;
          seen.add(rel);
          files.push(rel);
          if (files.length >= maxFiles) return;
        }
      }
      queue.unshift(...subdirs);
    }
  };

  if (activeScopes.length > 0) {
    for (const rawScope of activeScopes) {
      const norm = toPosix(rawScope).replace(/^\/+|\/+$/g, "");
      const candidate = resolve(repoRoot, norm);
      if (isRelativeTo(candidate, repoRoot)) {
        walkDir(candidate);
      }
      if (files.length >= maxFiles) return files.slice(0, maxFiles);
    }
  }
  walkDir(repoRoot);
  return files.slice(0, maxFiles);
}

export function getGitChurn(repo: string, limitCommits = 200): Map<string, number> {
  const counts = new Map<string, number>();
  const repoRoot = resolve(repo);
  if (!existsSync(join(repoRoot, ".git"))) return counts;
  const proc = spawnSync(
    "git",
    ["-C", repoRoot, "log", `-n${limitCommits}`, "--format=", "--name-only"],
    { encoding: "utf8", timeout: 20_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true },
  );
  if (proc.error || proc.status !== 0 || !proc.stdout) return counts;
  for (const rawLine of proc.stdout.split(/\r?\n/)) {
    const line = toPosix(rawLine.trim());
    if (line && !shouldIgnoreRelpath(line)) {
      counts.set(line, (counts.get(line) ?? 0) + 1);
    }
  }
  return counts;
}

export function parsePython(text: string): { symbols: string[]; rawImports: string[] } {
  const symbols: string[] = [];
  const rawImports: string[] = [];

  for (const match of text.matchAll(PY_TOP_SYMBOL_RE)) {
    const name = match[1];
    if (name && !symbols.includes(name)) symbols.push(name);
    if (symbols.length >= 40) break;
  }

  for (const match of text.matchAll(PY_IMPORT_RE)) {
    const clause = match[1] ?? "";
    for (const part of clause.split(",")) {
      const mod = part.trim().split(/\s+as\s+/)[0]?.trim();
      if (mod) rawImports.push(mod);
    }
  }

  for (const match of text.matchAll(PY_FROM_IMPORT_RE)) {
    const target = (match[1] ?? "").trim();
    const namesRaw = (match[2] ?? match[3] ?? "").trim();
    if (!target) continue;
    if (/^\.+$/.test(target)) {
      for (const part of namesRaw.split(",")) {
        const cleaned = part.replace(/#[^\n]*/g, "").trim().split(/\s+as\s+/)[0]?.trim();
        if (cleaned && cleaned !== "*") {
          rawImports.push(`${target}${cleaned}`);
        }
      }
    } else {
      rawImports.push(target);
    }
  }

  return { symbols, rawImports };
}

export function parseGeneric(
  lang: string,
  text: string,
): { symbols: string[]; rawImports: string[] } {
  const symbols: string[] = [];
  for (const pat of SYMBOL_PATTERNS[lang] ?? []) {
    for (const match of text.matchAll(pat)) {
      const name = match[1];
      if (!name || CONTROL_KEYWORDS.has(name)) continue;
      if (!symbols.includes(name)) symbols.push(name);
      if (symbols.length >= 40) break;
    }
  }

  const rawImports: string[] = [];
  if (lang === "javascript" || lang === "typescript") {
    for (const m of text.matchAll(JS_IMPORT_RE)) {
      if (m[1]) rawImports.push(m[1]);
    }
  } else if (lang === "go") {
    for (const m of text.matchAll(GO_IMPORT_SINGLE_RE)) {
      if (m[1]) rawImports.push(m[1]);
    }
    for (const block of text.matchAll(GO_IMPORT_BLOCK_RE)) {
      for (const m of (block[1] ?? "").matchAll(GO_IMPORT_PATH_RE)) {
        if (m[1]) rawImports.push(m[1]);
      }
    }
  } else if (lang === "c" || lang === "cpp") {
    for (const m of text.matchAll(QUOTED_INCLUDE_RE)) {
      if (m[1]) rawImports.push(m[1]);
    }
  }
  return { symbols, rawImports };
}

function buildPythonModuleIndex(files: readonly string[]): Map<string, string> {
  const index = new Map<string, string>();
  for (const rel of files) {
    if (!rel.endsWith(".py")) continue;
    const parts = rel.slice(0, -3).split("/");
    if (parts.at(-1) === "__init__") parts.pop();
    if (parts.length === 0) continue;
    index.set(parts.join("."), rel);
    if (parts[0] === "src" && parts.length > 1) {
      index.set(parts.slice(1).join("."), rel);
    }
  }
  return index;
}

function resolvePythonImport(
  importer: string,
  raw: string,
  allFiles: ReadonlySet<string>,
  moduleIndex: ReadonlyMap<string, string>,
): string | null {
  if (raw.startsWith(".")) {
    let dots = 0;
    while (dots < raw.length && raw[dots] === ".") dots += 1;
    const rest = raw.slice(dots);
    const baseParts = importer.split("/").slice(0, -1);
    const up = dots - 1;
    if (up > baseParts.length) return null;
    const targetParts = up > 0 ? baseParts.slice(0, baseParts.length - up) : [...baseParts];
    if (rest) targetParts.push(...rest.split("."));
    const prefix = targetParts.join("/");
    for (const cand of [`${prefix}.py`, `${prefix}/__init__.py`]) {
      if (allFiles.has(cand) && cand !== importer) return cand;
    }
    return null;
  }

  const direct = moduleIndex.get(raw);
  if (direct && direct !== importer) return direct;

  const parts = raw.split(".");
  for (let i = parts.length - 1; i > 0; i -= 1) {
    const sub = parts.slice(0, i).join(".");
    const hit = moduleIndex.get(sub);
    if (hit && hit !== importer) return hit;
  }
  return null;
}

function resolveJsImport(
  importer: string,
  raw: string,
  allFiles: ReadonlySet<string>,
): string | null {
  if (!raw.startsWith(".")) return null;
  const baseDir = posixPath.dirname(importer);
  const joined = posixPath.normalize(posixPath.join(baseDir, raw));
  const candidates = [joined];
  for (const ext of [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]) {
    candidates.push(`${joined}${ext}`);
    candidates.push(`${joined}/index${ext}`);
  }
  for (const cand of candidates) {
    if (allFiles.has(cand) && cand !== importer) return cand;
  }
  return null;
}

function resolveNativeInclude(
  importer: string,
  include: string,
  allFiles: ReadonlySet<string>,
  headerByName: ReadonlyMap<string, string[]>,
): string | null {
  const relDir = posixPath.dirname(importer);
  const candidates = [
    posixPath.normalize(posixPath.join(relDir, include)),
    posixPath.normalize(include),
    posixPath.normalize(posixPath.join("include", include)),
    posixPath.normalize(posixPath.join("inc", include)),
    posixPath.normalize(posixPath.join("src", include)),
  ];
  for (const cand of candidates) {
    if (allFiles.has(cand) && cand !== importer) return cand;
  }
  const matches = (headerByName.get(posixPath.basename(include)) ?? []).filter(
    (p) => p !== importer,
  );
  return matches.length === 1 ? matches[0]! : null;
}

export function findCycles(
  graph: ReadonlyMap<string, string[]>,
  maxCycles = 12,
): string[][] {
  const cycles: string[][] = [];
  const seenKeys = new Set<string>();
  const state = new Map<string, number>();
  const stack: string[] = [];

  const canonical = (cyc: string[]): string => {
    let minIdx = 0;
    for (let i = 1; i < cyc.length; i += 1) {
      if (cyc[i]! < cyc[minIdx]!) minIdx = i;
    }
    return [...cyc.slice(minIdx), ...cyc.slice(0, minIdx)].join("\0");
  };

  const dfs = (node: string): void => {
    if (cycles.length >= maxCycles) return;
    state.set(node, 1);
    stack.push(node);
    for (const nxt of graph.get(node) ?? []) {
      if (!graph.has(nxt)) continue;
      const st = state.get(nxt) ?? 0;
      if (st === 1) {
        const idx = stack.indexOf(nxt);
        const cyc = stack.slice(idx);
        if (cyc.length >= 2) {
          const key = canonical(cyc);
          if (!seenKeys.has(key)) {
            seenKeys.add(key);
            cycles.push([...cyc, cyc[0]!]);
            if (cycles.length >= maxCycles) break;
          }
        }
      } else if (st === 0) {
        dfs(nxt);
        if (cycles.length >= maxCycles) break;
      }
    }
    stack.pop();
    state.set(node, 2);
  };

  for (const node of [...graph.keys()].sort()) {
    if ((state.get(node) ?? 0) === 0) {
      dfs(node);
      if (cycles.length >= maxCycles) break;
    }
  }
  return cycles;
}

function unitKeyForFile(rel: string): string {
  const parts = rel.split("/");
  if (parts.length === 1) return ".";
  if (parts.length >= 3 && CONTAINER_DIRS.has(parts[0]!)) {
    return `${parts[0]}/${parts[1]}`;
  }
  return parts[0]!;
}

interface InternalFileInfo {
  path: string;
  lang: string;
  size_bytes: number;
  lines: number;
  churn: number;
  symbols: string[];
  imports: string[];
  risk_tags: string[];
  is_entrypoint: boolean;
  fan_in: number;
  fan_out: number;
  risk_score: number;
}

export function analyzeRepo(
  repo: string,
  options: {
    scopes?: readonly string[] | undefined;
    maxFiles?: number | undefined;
    maxFileBytes?: number | undefined;
  } = {},
): RepoMapResult {
  const repoRoot = resolve(repo);
  const scopes = [...(options.scopes ?? [])];
  const maxFiles = options.maxFiles ?? 3000;
  const maxFileBytes = options.maxFileBytes ?? 512_000;

  const listed = listRepoFiles(repoRoot, maxFiles + 1, scopes);
  const allFiles = listed.slice(0, maxFiles);
  const allFileSet = new Set(allFiles);
  const pyIndex = buildPythonModuleIndex(allFiles);
  const headerByName = new Map<string, string[]>();
  for (const rel of allFiles) {
    if (HEADER_SUFFIXES.has(posixPath.extname(rel))) {
      const base = posixPath.basename(rel);
      const list = headerByName.get(base) ?? [];
      list.push(rel);
      headerByName.set(base, list);
    }
  }
  const churn = getGitChurn(repoRoot);

  const fileInfos = new Map<string, InternalFileInfo>();
  const langCounts = new Map<string, number>();
  const depGraph = new Map<string, string[]>();
  const revGraph = new Map<string, string[]>();

  for (const rel of allFiles) {
    const full = join(repoRoot, rel);
    const ext = posixPath.extname(rel).toLowerCase();
    const lang = LANG_BY_EXT[ext] ?? "other";
    langCounts.set(lang, (langCounts.get(lang) ?? 0) + 1);

    let size: number;
    try {
      size = statSync(full).size;
    } catch {
      continue;
    }

    const info: InternalFileInfo = {
      path: rel,
      lang,
      size_bytes: size,
      lines: 0,
      churn: churn.get(rel) ?? 0,
      symbols: [],
      imports: [],
      risk_tags: [],
      is_entrypoint: false,
      fan_in: 0,
      fan_out: 0,
      risk_score: 0,
    };

    if (CODE_LANGS.has(lang) && size <= maxFileBytes) {
      let text = "";
      try {
        text = readFileSync(full, "utf8");
      } catch {
        text = "";
      }
      info.lines = text ? text.replace(/\r?\n$/, "").split(/\r?\n/).length : 0;

      const deps = new Set<string>();
      if (lang === "python") {
        const parsed = parsePython(text);
        info.symbols = parsed.symbols;
        for (const r of parsed.rawImports) {
          const resolved = resolvePythonImport(rel, r, allFileSet, pyIndex);
          if (resolved) deps.add(resolved);
        }
      } else {
        const parsed = parseGeneric(lang, text);
        info.symbols = parsed.symbols;
        if (lang === "javascript" || lang === "typescript") {
          for (const r of parsed.rawImports) {
            const resolved = resolveJsImport(rel, r, allFileSet);
            if (resolved) deps.add(resolved);
          }
        } else if (lang === "c" || lang === "cpp") {
          for (const include of parsed.rawImports) {
            const resolved = resolveNativeInclude(rel, include, allFileSet, headerByName);
            if (resolved) deps.add(resolved);
          }
        }
      }

      const sortedDeps = [...deps].sort();
      info.imports = sortedDeps;

      const tags: string[] = [];
      for (const [tag, patterns] of Object.entries(RISK_PATTERNS)) {
        if (patterns.some((re) => re.test(text))) tags.push(tag);
      }
      const epIdx = tags.indexOf("entrypoint");
      if (epIdx !== -1) {
        info.is_entrypoint = true;
        tags.splice(epIdx, 1);
      }
      if ((lang === "c" || lang === "cpp") && NATIVE_MAIN_RE.test(text)) {
        info.is_entrypoint = true;
      }
      info.risk_tags = tags;
      depGraph.set(rel, sortedDeps);
      for (const dep of sortedDeps) {
        const callers = revGraph.get(dep) ?? [];
        callers.push(rel);
        revGraph.set(dep, callers);
      }
    } else {
      depGraph.set(rel, []);
    }

    fileInfos.set(rel, info);
  }

  for (const [rel, info] of fileInfos) {
    const fanIn = new Set(revGraph.get(rel) ?? []).size;
    const fanOut = info.imports.length;
    info.fan_in = fanIn;
    info.fan_out = fanOut;
    let score = 0;
    score += Math.min(info.churn, 20) * 0.6;
    score += Math.min(fanIn, 15) * 0.9;
    score += info.risk_tags.length * 2.0;
    score += info.is_entrypoint ? 2.5 : 0.0;
    score += Math.min(info.lines / 400.0, 2.0);
    info.risk_score = Math.round(score * 100) / 100;
  }

  const cycles = findCycles(depGraph);
  const scopedFiles = allFiles.filter((r) => fileInfos.has(r) && matchesScope(r, scopes));
  const scopedCode = scopedFiles
    .map((r) => fileInfos.get(r)!)
    .filter((info) => CODE_LANGS.has(info.lang));

  const byRiskDesc = (a: InternalFileInfo, b: InternalFileInfo) =>
    a.risk_score !== b.risk_score
      ? b.risk_score - a.risk_score
      : a.path < b.path
        ? -1
        : a.path > b.path
          ? 1
          : 0;

  const entrypoints = scopedCode
    .filter((info) => info.is_entrypoint)
    .sort(byRiskDesc)
    .map((info) => info.path);

  const hotspots: RepoMapHotspot[] = scopedCode
    .slice()
    .sort(byRiskDesc)
    .slice(0, 20)
    .map((info) => ({
      path: info.path,
      lang: info.lang,
      lines: info.lines,
      churn: info.churn,
      fan_in: info.fan_in,
      fan_out: info.fan_out,
      risk_tags: info.risk_tags,
      is_entrypoint: info.is_entrypoint,
      risk_score: info.risk_score,
    }));

  const grouped = new Map<string, InternalFileInfo[]>();
  for (const info of scopedCode) {
    const key = unitKeyForFile(info.path);
    const arr = grouped.get(key) ?? [];
    arr.push(info);
    grouped.set(key, arr);
  }

  const sortedGroups = [...grouped.entries()].sort((a, b) => {
    const sumA = a[1].reduce((acc, i) => acc + i.risk_score, 0);
    const sumB = b[1].reduce((acc, i) => acc + i.risk_score, 0);
    if (sumA !== sumB) return sumB - sumA;
    return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
  });

  const reviewUnits: ReviewUnit[] = sortedGroups.map(([ukey, items], idx) => {
    const unitFiles = new Set(items.map((i) => i.path));
    const contextFiles = new Set<string>();
    const tags = new Set<string>(["logic"]);

    for (const item of items) {
      for (const tag of item.risk_tags) tags.add(tag);
      for (const dep of item.imports) {
        if (!unitFiles.has(dep)) contextFiles.add(dep);
      }
      for (const caller of revGraph.get(item.path) ?? []) {
        if (!unitFiles.has(caller)) contextFiles.add(caller);
      }
    }
    if (grouped.size > 1 || cycles.length > 0) tags.add("architecture");

    const entryFiles = items.slice().sort(byRiskDesc).slice(0, 8).map((i) => i.path);
    const totalScore = Math.round(items.reduce((acc, i) => acc + i.risk_score, 0) * 100) / 100;
    return {
      id: `unit-${idx + 1}`,
      name: ukey,
      file_count: items.length,
      total_lines: items.reduce((acc, i) => acc + i.lines, 0),
      risk_score: totalScore,
      files: [...unitFiles].sort(),
      entry_files: entryFiles,
      context_files: [...contextFiles].sort().slice(0, 15),
      suggested_rules: [...tags]
        .sort()
        .map((t) => RULE_FILE_MAP[t])
        .filter((r): r is string => r !== undefined),
    };
  });

  const modEdgeSet = new Set<string>();
  const moduleDependencies: Array<{ from: string; to: string }> = [];
  for (const [src, deps] of depGraph) {
    const srcInfo = fileInfos.get(src);
    if (!srcInfo || !CODE_LANGS.has(srcInfo.lang)) continue;
    const sm = unitKeyForFile(src);
    for (const dst of deps) {
      const dm = unitKeyForFile(dst);
      if (sm !== dm) {
        const key = `${sm}\0${dm}`;
        if (!modEdgeSet.has(key)) {
          modEdgeSet.add(key);
          moduleDependencies.push({ from: sm, to: dm });
        }
      }
    }
  }
  moduleDependencies.sort((a, b) =>
    a.from !== b.from ? (a.from < b.from ? -1 : 1) : a.to < b.to ? -1 : a.to > b.to ? 1 : 0,
  );

  const languages: Record<string, number> = {};
  for (const [lang, count] of [...langCounts.entries()].sort((a, b) => b[1] - a[1])) {
    languages[lang] = count;
  }

  let depEdgesCount = 0;
  for (const deps of depGraph.values()) depEdgesCount += deps.length;

  return {
    repo: toPosix(repoRoot),
    scopes: scopes.length > 0 ? scopes : ["."],
    stats: {
      total_files: allFiles.length,
      inventory_truncated: listed.length > maxFiles,
      scoped_code_files: scopedCode.length,
      languages,
      dependency_edges: depEdgesCount,
      dependency_cycles_count: cycles.length,
    },
    entrypoints: entrypoints.slice(0, 30),
    hotspots,
    dependency_cycles: cycles,
    module_dependencies: moduleDependencies,
    review_units: reviewUnits,
  };
}

export function repoMapToMarkdown(data: RepoMapResult): string {
  const { stats } = data;
  const langSummary =
    Object.entries(stats.languages)
      .map(([k, v]) => `${k} (${v})`)
      .join(", ") || "none";
  const lines: string[] = [
    "# Repository Map",
    "",
    `- **Repo**: \`${data.repo}\``,
    `- **Scope**: ${data.scopes.map((s) => `\`${s}\``).join(", ")}`,
    `- **Files**: ${stats.total_files} total / ${stats.scoped_code_files} scoped code files`,
    `- **Languages**: ${langSummary}`,
    `- **Dependency edges**: ${stats.dependency_edges} | **Cycles**: ${stats.dependency_cycles_count}`,
    "",
    "## Review Units (by Risk Score)",
    "",
    "| ID | Module | Files | Lines | Risk | Suggested Rules |",
    "| :--- | :--- | ---: | ---: | ---: | :--- |",
  ];
  for (const unit of data.review_units) {
    const rules = unit.suggested_rules
      .map((r) => posixPath.basename(r, posixPath.extname(r)))
      .join(", ");
    lines.push(
      `| ${unit.id} | \`${unit.name}\` | ${unit.file_count} | ${unit.total_lines} | ${unit.risk_score} | ${rules} |`,
    );
  }
  if (stats.inventory_truncated) {
    lines.push(
      "",
      "File inventory reached the scan limit. Increase `--max-files` to expand the map.",
    );
  }
  if (data.entrypoints.length > 0) {
    lines.push("", "## Entrypoints", "");
    for (const ep of data.entrypoints.slice(0, 15)) {
      lines.push(`- \`${ep}\``);
    }
  }
  if (data.dependency_cycles.length > 0) {
    lines.push("", "## Dependency Cycles", "");
    for (const cyc of data.dependency_cycles) {
      lines.push("- " + cyc.map((n) => `\`${n}\``).join(" -> "));
    }
  }
  if (data.hotspots.length > 0) {
    lines.push("", "## Top Hotspots", "");
    for (const h of data.hotspots.slice(0, 10)) {
      const tags = h.risk_tags.join(", ") || "-";
      lines.push(
        `- \`${h.path}\` (score=${h.risk_score}, churn=${h.churn}, fan_in=${h.fan_in}, tags=${tags})`,
      );
    }
  }
  return lines.join("\n") + "\n";
}

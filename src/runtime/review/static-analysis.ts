import { spawnSync } from "node:child_process";
import { accessSync, constants as fsConstants, existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, delimiter, isAbsolute, join, posix as posixPath, relative, resolve } from "node:path";
import { IGNORE_DIRS } from "./constants.js";
import { isExistingFile, isRelativeTo, toPosix } from "./git-io.js";
import type {
  DiffContext,
  FindingSeverity,
  StaticAnalysisResult,
  StaticIssue,
  StaticToolReport,
} from "./types.js";

const TSC_RE = /^(.+?)\((\d+),(\d+)\):\s+(error|warning)\s+(TS\d+):\s+(.+)$/;
const GO_VET_RE = /^(.+?\.go):(\d+)(?::\d+)?:\s+(.+)$/;
const MYPY_RE = /^(.+?):(\d+)(?::(\d+))?:\s+(error|warning|note):\s+(.+?)(?:\s+\[([^\]]+)\])?$/;
const CPPCHECK_RE =
  /^(.+?):(\d+):(\d+):\s+(error|warning|style|performance|portability|information):\s+([^:]+):\s+(.+)$/;

const ALLOWED_URI_BASES = new Set<string | null | undefined>([
  null,
  undefined,
  "",
  "%SRCROOT%",
  "SRCROOT",
  "PROJECT_DIR",
  "$CI_PROJECT_DIR",
  "REPO_ROOT",
  "GITHUB_WORKSPACE",
]);

const SARIF_LEVEL_MAP: Record<string, FindingSeverity> = {
  error: "high",
  warning: "medium",
  note: "low",
  none: "low",
};

const PY_EXTS = new Set([".py", ".pyi"]);
const JS_EXTS = new Set([".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs"]);
const CPP_EXTS = new Set([".c", ".cc", ".cpp", ".cxx", ".h", ".hh", ".hpp", ".hxx"]);
const JSON_TOOLS = new Set(["ruff", "bandit", "eslint", "semgrep"]);

export interface AnalyzerCommandResult {
  returncode: number;
  stdout: string;
  stderr: string;
}

export interface AnalyzerHooks {
  which?: ((binary: string) => string | null) | undefined;
  runCmd?: ((cmd: string[], cwd: string, timeoutSeconds: number) => AnalyzerCommandResult) | undefined;
}

export function relPosix(repo: string, rawPath: string): string {
  const repoRoot = resolve(repo);
  try {
    const full = isAbsolute(rawPath) ? resolve(rawPath) : resolve(repoRoot, rawPath);
    if (isRelativeTo(full, repoRoot)) {
      return toPosix(relative(repoRoot, full));
    }
  } catch {
    // Fallback to raw path normalization.
  }
  return toPosix(rawPath);
}

export function safeFileList(repo: string, files: readonly string[]): string[] {
  const repoRoot = resolve(repo);
  const cleaned: string[] = [];
  for (const raw of files) {
    if (raw.startsWith("-")) continue;
    const full = resolve(repoRoot, raw);
    if (isExistingFile(full) && isRelativeTo(full, repoRoot)) {
      cleaned.push(toPosix(relative(repoRoot, full)));
    }
  }
  return cleaned;
}

export function hasExt(
  repo: string,
  exts: ReadonlySet<string>,
  files: readonly string[],
): boolean {
  if (files.length > 0) {
    return files.some((f) => exts.has(posixPath.extname(f).toLowerCase()));
  }
  const stack: string[] = [resolve(repo)];
  while (stack.length > 0) {
    const current = stack.pop()!;
    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!IGNORE_DIRS.has(entry.name)) stack.push(join(current, entry.name));
      } else if (entry.isFile()) {
        if (exts.has(posixPath.extname(entry.name).toLowerCase())) return true;
      }
    }
  }
  return false;
}

export function findExecutable(binary: string): string | null {
  const pathEnv = process.env.PATH ?? "";
  if (!pathEnv) return null;
  const dirs = pathEnv.split(delimiter).filter(Boolean);
  const exts =
    process.platform === "win32"
      ? (process.env.PATHEXT ?? ".EXE;.CMD;.BAT;.COM")
          .split(";")
          .filter(Boolean)
          .map((e) => e.toLowerCase())
      : [""];

  const hasExplicitExt =
    process.platform === "win32" && exts.some((e) => binary.toLowerCase().endsWith(e));
  const candidates = hasExplicitExt ? [binary] : exts.map((ext) => `${binary}${ext}`);

  for (const dir of dirs) {
    for (const name of candidates) {
      const full = join(dir, name);
      if (!isExistingFile(full)) continue;
      if (process.platform === "win32") return full;
      try {
        accessSync(full, fsConstants.X_OK);
        return full;
      } catch {
        continue;
      }
    }
  }
  return null;
}

function defaultRunCmd(cmd: string[], cwd: string, timeoutSeconds: number): AnalyzerCommandResult {
  const [exe, ...args] = cmd;
  if (!exe) throw new Error("Empty command");
  const proc = spawnSync(exe, args, {
    cwd,
    encoding: "utf8",
    timeout: timeoutSeconds * 1000,
    maxBuffer: 32 * 1024 * 1024,
    windowsHide: true,
  });
  if (proc.error) throw proc.error;
  return {
    returncode: proc.status ?? 1,
    stdout: proc.stdout ?? "",
    stderr: proc.stderr ?? "",
  };
}

export function parseRuff(repo: string, stdout: string): StaticIssue[] {
  const data = JSON.parse(stdout || "[]") as Array<Record<string, unknown>>;
  return data.map((item) => {
    const loc = (item.location ?? {}) as Record<string, unknown>;
    const endLoc = (item.end_location ?? loc) as Record<string, unknown>;
    const row = Number(loc.row ?? 1) || 1;
    const endRow = Number(endLoc.row ?? row) || row;
    return {
      tool: "ruff",
      file: relPosix(repo, String(item.filename ?? "")),
      line: row,
      end_line: endRow,
      severity: "medium",
      rule_id: String(item.code || "ruff"),
      message: String(item.message ?? ""),
    };
  });
}

export function parseMypy(repo: string, output: string): StaticIssue[] {
  const issues: StaticIssue[] = [];
  for (const line of output.split(/\r?\n/)) {
    const m = MYPY_RE.exec(line.trim());
    if (!m) continue;
    const [, fileP, row, , level, msg, code] = m;
    if (level === "note" || !fileP || !row || !msg) continue;
    const lineNum = Number.parseInt(row, 10);
    issues.push({
      tool: "mypy",
      file: relPosix(repo, fileP),
      line: lineNum,
      end_line: lineNum,
      severity: level === "error" ? "high" : "medium",
      rule_id: code || "mypy",
      message: msg,
    });
  }
  return issues;
}

export function parseBandit(repo: string, stdout: string): StaticIssue[] {
  const data = JSON.parse(stdout || "{}") as { results?: Array<Record<string, unknown>> };
  const sevMap: Record<string, FindingSeverity> = {
    HIGH: "high",
    MEDIUM: "medium",
    LOW: "low",
  };
  return (data.results ?? []).map((item) => {
    const rawRange = Array.isArray(item.line_range) && item.line_range.length > 0
      ? item.line_range.map((n) => Number(n) || 1)
      : [Number(item.line_number ?? 1) || 1];
    return {
      tool: "bandit",
      file: relPosix(repo, String(item.filename ?? "")),
      line: Math.min(...rawRange),
      end_line: Math.max(...rawRange),
      severity: sevMap[String(item.issue_severity ?? "").toUpperCase()] ?? "medium",
      rule_id: String(item.test_id || "bandit"),
      message: String(item.issue_text ?? ""),
    };
  });
}

export function parseSemgrep(repo: string, stdout: string): StaticIssue[] {
  const data = JSON.parse(stdout || "{}") as { results?: Array<Record<string, unknown>> };
  const sevMap: Record<string, FindingSeverity> = {
    ERROR: "high",
    WARNING: "medium",
    INFO: "low",
  };
  return (data.results ?? []).map((item) => {
    const extra = (item.extra ?? {}) as Record<string, unknown>;
    const start = (item.start ?? {}) as Record<string, unknown>;
    const end = (item.end ?? start) as Record<string, unknown>;
    const line = Number(start.line ?? 1) || 1;
    const endLine = Number(end.line ?? line) || line;
    return {
      tool: "semgrep",
      file: relPosix(repo, String(item.path ?? "")),
      line,
      end_line: endLine,
      severity: sevMap[String(extra.severity ?? "").toUpperCase()] ?? "medium",
      rule_id: String(item.check_id || "semgrep"),
      message: String(extra.message ?? ""),
    };
  });
}

export function parseEslint(repo: string, stdout: string): StaticIssue[] {
  const data = JSON.parse(stdout || "[]") as Array<Record<string, unknown>>;
  const issues: StaticIssue[] = [];
  for (const entry of data) {
    const fpath = relPosix(repo, String(entry.filePath ?? ""));
    const messages = Array.isArray(entry.messages)
      ? (entry.messages as Array<Record<string, unknown>>)
      : [];
    for (const msg of messages) {
      const line = Number(msg.line ?? 1) || 1;
      issues.push({
        tool: "eslint",
        file: fpath,
        line,
        end_line: Number(msg.endLine ?? line) || line,
        severity: msg.severity === 2 ? "high" : "low",
        rule_id: String(msg.ruleId || "eslint"),
        message: String(msg.message ?? ""),
      });
    }
  }
  return issues;
}

export function parseTsc(repo: string, output: string): StaticIssue[] {
  const issues: StaticIssue[] = [];
  for (const line of output.split(/\r?\n/)) {
    const m = TSC_RE.exec(line.trim());
    if (!m) continue;
    const [, fpath, row, , level, code, msg] = m;
    if (!fpath || !row || !code || !msg) continue;
    const lineNum = Number.parseInt(row, 10);
    issues.push({
      tool: "tsc",
      file: relPosix(repo, fpath),
      line: lineNum,
      end_line: lineNum,
      severity: level === "error" ? "high" : "medium",
      rule_id: code,
      message: msg,
    });
  }
  return issues;
}

export function parseGoVet(repo: string, output: string): StaticIssue[] {
  const issues: StaticIssue[] = [];
  for (const line of output.split(/\r?\n/)) {
    const m = GO_VET_RE.exec(line.trim());
    if (!m) continue;
    const [, fpath, row, msg] = m;
    if (!fpath || !row || !msg) continue;
    const lineNum = Number.parseInt(row, 10);
    issues.push({
      tool: "go_vet",
      file: relPosix(repo, fpath),
      line: lineNum,
      end_line: lineNum,
      severity: "medium",
      rule_id: "go-vet",
      message: msg,
    });
  }
  return issues;
}

export function parseCargoCheck(repo: string, stdout: string): StaticIssue[] {
  const issues: StaticIssue[] = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith("{")) continue;
    let obj: Record<string, unknown>;
    try {
      obj = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (obj.reason !== "compiler-message") continue;
    const msg = (obj.message ?? {}) as Record<string, unknown>;
    const level = String(msg.level ?? "");
    if (level !== "error" && level !== "warning") continue;
    const spans = Array.isArray(msg.spans)
      ? (msg.spans as Array<Record<string, unknown>>).filter((s) => s.is_primary)
      : [];
    const primary = spans[0];
    if (!primary) continue;
    const codeObj = (msg.code ?? {}) as Record<string, unknown>;
    const start = Number(primary.line_start ?? 1) || 1;
    const end = Number(primary.line_end ?? start) || start;
    issues.push({
      tool: "cargo_check",
      file: relPosix(repo, String(primary.file_name ?? "")),
      line: start,
      end_line: end,
      severity: level === "error" ? "high" : "medium",
      rule_id: String(codeObj.code || "rustc"),
      message: String(msg.message ?? ""),
    });
  }
  return issues;
}

export function parseCppcheck(repo: string, output: string): StaticIssue[] {
  const sevMap: Record<string, FindingSeverity> = {
    error: "high",
    warning: "medium",
    performance: "medium",
    portability: "medium",
    style: "low",
    information: "low",
  };
  const issues: StaticIssue[] = [];
  for (const line of output.split(/\r?\n/)) {
    const m = CPPCHECK_RE.exec(line.trim());
    if (!m) continue;
    const [, fpath, row, , level, code, msg] = m;
    if (!fpath || !row || !level || !msg) continue;
    const lineNum = Number.parseInt(row, 10);
    issues.push({
      tool: "cppcheck",
      file: relPosix(repo, fpath),
      line: lineNum,
      end_line: lineNum,
      severity: sevMap[level] ?? "medium",
      rule_id: code || "cppcheck",
      message: msg,
    });
  }
  return issues;
}

export function findLocalSemgrepConfig(repo: string): string | null {
  for (const candidate of [
    ".semgrep.yml",
    ".semgrep.yaml",
    "semgrep.yml",
    "semgrep.yaml",
    ".semgrep",
  ]) {
    if (existsSync(join(repo, candidate))) return candidate;
  }
  return null;
}

export function annotateDiffOverlap(
  result: StaticAnalysisResult,
  diffContext?: DiffContext | null,
): StaticAnalysisResult {
  if (!diffContext) return result;
  const byNewPath = new Map(
    diffContext.files
      .filter((item) => item.new_path !== null)
      .map((item) => [item.new_path!, item]),
  );
  let inDiffCount = 0;
  for (const issue of result.issues) {
    const entry = byNewPath.get(issue.file);
    if (!entry) {
      issue.in_diff = false;
      continue;
    }
    const line = issue.line || 1;
    const endLine = issue.end_line || line;
    const overlaps = entry.new_ranges.some(([start, end]) => line <= end && start <= endLine);
    issue.in_diff = overlaps;
    if (overlaps) inDiffCount += 1;
  }
  result.diff_id = diffContext.diff_id;
  result.in_diff_count = inDiffCount;
  return result;
}

export function normalizeSarifPath(
  repo: string,
  uri: string,
  uriBaseId: string | null | undefined,
  stripPrefixes: readonly string[],
): string | null {
  if (!uri) return null;
  let scheme = "";
  let rawFile = uri;

  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(uri) && !/^[A-Za-z]:[\\/]/.test(uri)) {
    let parsed: URL;
    try {
      parsed = new URL(uri);
    } catch {
      return null;
    }
    scheme = parsed.protocol.replace(/:$/, "");
    if (scheme !== "file") return null;
    rawFile = decodeURIComponent(parsed.pathname);
    if (parsed.hostname) {
      rawFile = `//${parsed.hostname}${rawFile}`;
    }
  } else {
    try {
      rawFile = decodeURIComponent(uri);
    } catch {
      rawFile = uri;
    }
  }

  if (/^\/[A-Za-z]:\//.test(rawFile)) {
    rawFile = rawFile.slice(1);
  }
  let norm = toPosix(rawFile);

  let stripped = false;
  const prefixes = stripPrefixes
    .filter(Boolean)
    .map((p) => toPosix(p).replace(/\/+$/, ""));
  const repoPosix = toPosix(resolve(repo)).replace(/\/+$/, "");
  if (repoPosix && !prefixes.includes(repoPosix)) {
    prefixes.push(repoPosix);
  }
  prefixes.sort((a, b) => b.length - a.length);

  for (const prefix of prefixes) {
    if (norm === prefix) return null;
    if (norm.startsWith(`${prefix}/`)) {
      norm = norm.slice(prefix.length + 1);
      stripped = true;
      break;
    }
  }

  if (scheme === "file" && !stripped) return null;
  if (!stripped && !ALLOWED_URI_BASES.has(uriBaseId)) return null;

  let pathStr = posixPath.normalize(norm).replace(/^\.\//, "");
  while (pathStr.startsWith("./")) pathStr = pathStr.slice(2);
  if (
    !pathStr ||
    pathStr === "." ||
    pathStr === ".." ||
    pathStr.startsWith("/") ||
    pathStr.startsWith("../") ||
    pathStr.includes(":")
  ) {
    return null;
  }
  return pathStr;
}

export function importSarif(
  repo: string,
  reports: readonly string[],
  files: readonly string[] = [],
  options: {
    stripPrefixes?: readonly string[] | undefined;
    diffContext?: DiffContext | null | undefined;
  } = {},
): StaticAnalysisResult {
  const repoRoot = resolve(repo);
  const tools: StaticToolReport[] = [];
  const issues: StaticIssue[] = [];
  const diffContext = options.diffContext ?? null;
  const effectiveFiles =
    files.length > 0
      ? [...files]
      : diffContext
        ? diffContext.files.map((item) => item.new_path).filter((p): p is string => p !== null)
        : [];
  const paths = new Set(effectiveFiles);
  const prefixes = options.stripPrefixes ?? [];

  for (const reportPath of reports) {
    const raw = readFileSync(reportPath, "utf8").replace(/^\uFEFF/, "");
    const data = JSON.parse(raw) as Record<string, unknown>;
    if (data.version !== "2.1.0" || !Array.isArray(data.runs)) {
      throw new Error(`${basename(reportPath)}: expected a SARIF 2.1.0 report`);
    }
    for (const runRaw of data.runs as Array<Record<string, unknown>>) {
      const toolObj = (runRaw.tool ?? {}) as Record<string, unknown>;
      const driver = (toolObj.driver ?? {}) as Record<string, unknown>;
      const tool = String(driver.name ?? "");
      if (!tool) throw new Error(`${basename(reportPath)}: missing SARIF tool.driver.name`);
      const before = issues.length;
      let unmapped = 0;

      const results = Array.isArray(runRaw.results)
        ? (runRaw.results as Array<Record<string, unknown>>)
        : [];
      for (const res of results) {
        const locations = Array.isArray(res.locations)
          ? (res.locations as Array<Record<string, unknown>>)
          : [];
        const physical = (locations[0]?.physicalLocation ?? {}) as Record<string, unknown>;
        const artifact = (physical.artifactLocation ?? {}) as Record<string, unknown>;
        const uri = typeof artifact.uri === "string" ? artifact.uri : "";
        const uriBaseId = typeof artifact.uriBaseId === "string" ? artifact.uriBaseId : undefined;
        const pathStr = normalizeSarifPath(repoRoot, uri, uriBaseId, prefixes);
        const region = (physical.region ?? {}) as Record<string, unknown>;
        const line = region.startLine;

        if (
          pathStr === null ||
          typeof line !== "number" ||
          !Number.isInteger(line) ||
          line < 1
        ) {
          unmapped += 1;
          continue;
        }
        if (paths.size > 0 && !paths.has(pathStr)) continue;
        const endLine =
          typeof region.endLine === "number" &&
          Number.isInteger(region.endLine) &&
          region.endLine >= line
            ? region.endLine
            : line;
        const messageObj = (res.message ?? {}) as Record<string, unknown>;
        const level = String(res.level ?? "warning").toLowerCase();
        const ruleId = String(res.ruleId || tool);
        issues.push({
          tool,
          file: pathStr,
          line,
          end_line: endLine,
          rule_id: ruleId,
          severity: SARIF_LEVEL_MAP[level] ?? "medium",
          message: String(messageObj.text ?? messageObj.markdown ?? ""),
        });
      }

      tools.push({
        tool,
        status: "imported",
        artifact: basename(reportPath),
        issue_count: issues.length - before,
        unmapped_count: unmapped,
      });
    }
  }

  const result: StaticAnalysisResult = {
    repo: toPosix(repoRoot),
    files_filter: [...paths].sort(),
    tools,
    issues,
    total_issues: issues.length,
  };
  return annotateDiffOverlap(result, diffContext);
}

export function mergeStaticResults(
  repo: string,
  results: readonly StaticAnalysisResult[],
  diffContext?: DiffContext | null,
): StaticAnalysisResult {
  const tools: StaticToolReport[] = [];
  const issues: StaticIssue[] = [];
  const filesFilter = new Set<string>();
  for (const part of results) {
    tools.push(...part.tools);
    issues.push(...part.issues);
    for (const f of part.files_filter) filesFilter.add(f);
  }
  const merged: StaticAnalysisResult = {
    repo: toPosix(resolve(repo)),
    files_filter: [...filesFilter].sort(),
    tools,
    issues,
    total_issues: issues.length,
  };
  return annotateDiffOverlap(merged, diffContext);
}

export function runAnalyzers(
  repo: string,
  options: {
    files?: readonly string[] | undefined;
    timeoutSeconds?: number | undefined;
    semgrepConfig?: string | undefined;
    diffContext?: DiffContext | null | undefined;
    hooks?: AnalyzerHooks | undefined;
  } = {},
): StaticAnalysisResult {
  const repoRoot = resolve(repo);
  const files = options.files ?? [];
  const diffContext = options.diffContext ?? null;
  const timeoutSeconds = options.timeoutSeconds ?? 60;
  const whichFn = options.hooks?.which ?? findExecutable;
  const runCmdFn = options.hooks?.runCmd ?? defaultRunCmd;

  const scopedMode = files.length > 0 || diffContext !== null;
  const effectiveFiles =
    files.length > 0
      ? [...files]
      : diffContext
        ? diffContext.files.map((item) => item.new_path).filter((p): p is string => p !== null)
        : [];
  const targetFiles = safeFileList(repoRoot, effectiveFiles);
  const pyFiles = targetFiles.filter((f) => PY_EXTS.has(posixPath.extname(f).toLowerCase()));
  const jsFiles = targetFiles.filter((f) => JS_EXTS.has(posixPath.extname(f).toLowerCase()));
  const cppFiles = targetFiles.filter((f) => CPP_EXTS.has(posixPath.extname(f).toLowerCase()));

  let hasPy = false;
  let hasJs = false;
  let hasCpp = false;
  let hasGo = false;
  let hasRust = false;
  let hasTsconfig = false;
  let resolvedSemgrepCfg: string | null = null;

  if (!(scopedMode && targetFiles.length === 0)) {
    hasPy = hasExt(repoRoot, PY_EXTS, targetFiles);
    hasJs = hasExt(repoRoot, JS_EXTS, targetFiles);
    hasCpp = hasExt(repoRoot, CPP_EXTS, targetFiles);
    hasGo = isExistingFile(join(repoRoot, "go.mod")) || hasExt(repoRoot, new Set([".go"]), targetFiles);
    hasRust = isExistingFile(join(repoRoot, "Cargo.toml"));
    hasTsconfig = isExistingFile(join(repoRoot, "tsconfig.json"));
    resolvedSemgrepCfg = options.semgrepConfig ?? findLocalSemgrepConfig(repoRoot);
  }

  const eslintConfigs = [
    ".eslintrc",
    ".eslintrc.js",
    ".eslintrc.json",
    ".eslintrc.yml",
    "eslint.config.js",
    "eslint.config.mjs",
    "eslint.config.ts",
  ];

  interface AnalyzerSpec {
    name: string;
    binary: string;
    applicable: boolean;
    cmd: string[];
    parse: (proc: AnalyzerCommandResult) => StaticIssue[];
  }

  const specs: AnalyzerSpec[] = [
    {
      name: "ruff",
      binary: "ruff",
      applicable: hasPy,
      cmd: ["ruff", "check", "--output-format", "json", "--", ...(targetFiles.length > 0 ? pyFiles : ["."])],
      parse: (p) => parseRuff(repoRoot, p.stdout),
    },
    {
      name: "mypy",
      binary: "mypy",
      applicable: hasPy,
      cmd: ["mypy", "--no-error-summary", "--no-color-output", "--", ...(targetFiles.length > 0 ? pyFiles : ["."])],
      parse: (p) => parseMypy(repoRoot, `${p.stdout}\n${p.stderr}`),
    },
    {
      name: "bandit",
      binary: "bandit",
      applicable: hasPy,
      cmd: ["bandit", "-q", "-f", "json", "-r", "--", ...(targetFiles.length > 0 ? pyFiles : ["."])],
      parse: (p) => parseBandit(repoRoot, p.stdout),
    },
    {
      name: "eslint",
      binary: "eslint",
      applicable: hasJs && eslintConfigs.some((cfg) => isExistingFile(join(repoRoot, cfg))),
      cmd: ["eslint", "-f", "json", "--", ...(targetFiles.length > 0 ? jsFiles : ["."])],
      parse: (p) => parseEslint(repoRoot, p.stdout),
    },
    {
      name: "tsc",
      binary: "tsc",
      applicable: hasTsconfig,
      cmd: ["tsc", "--noEmit", "--pretty", "false"],
      parse: (p) => parseTsc(repoRoot, `${p.stdout}\n${p.stderr}`),
    },
    {
      name: "go_vet",
      binary: "go",
      applicable: hasGo,
      cmd: ["go", "vet", "./..."],
      parse: (p) => parseGoVet(repoRoot, `${p.stdout}\n${p.stderr}`),
    },
    {
      name: "cargo_check",
      binary: "cargo",
      applicable: hasRust,
      cmd: ["cargo", "check", "--message-format=json"],
      parse: (p) => parseCargoCheck(repoRoot, p.stdout),
    },
    {
      name: "cppcheck",
      binary: "cppcheck",
      applicable: hasCpp,
      cmd: [
        "cppcheck",
        "--enable=warning,performance,portability",
        "--template={file}:{line}:1: {severity}: {id}: {message}",
        "--quiet",
        "--",
        ...(targetFiles.length > 0 ? cppFiles : ["."]),
      ],
      parse: (p) => parseCppcheck(repoRoot, `${p.stdout}\n${p.stderr}`),
    },
    {
      name: "semgrep",
      binary: "semgrep",
      applicable: resolvedSemgrepCfg !== null,
      cmd: [
        "semgrep",
        "--config",
        resolvedSemgrepCfg ?? "",
        "--json",
        "--quiet",
        "--",
        ...(targetFiles.length > 0 ? targetFiles : ["."]),
      ],
      parse: (p) => parseSemgrep(repoRoot, p.stdout),
    },
  ];

  const toolReports: StaticToolReport[] = [];
  const allIssues: StaticIssue[] = [];
  const allowedSet = new Set(targetFiles);

  for (const spec of specs) {
    if (scopedMode && targetFiles.length === 0) {
      toolReports.push({ tool: spec.name, status: "skipped", reason: "no_matching_files", issue_count: 0 });
      continue;
    }
    if (!spec.applicable) {
      toolReports.push({ tool: spec.name, status: "skipped", reason: "not_applicable", issue_count: 0 });
      continue;
    }
    if (targetFiles.length > 0 && ["ruff", "mypy", "bandit"].includes(spec.name) && pyFiles.length === 0) {
      toolReports.push({ tool: spec.name, status: "skipped", reason: "no_matching_files", issue_count: 0 });
      continue;
    }
    if (targetFiles.length > 0 && spec.name === "eslint" && jsFiles.length === 0) {
      toolReports.push({ tool: spec.name, status: "skipped", reason: "no_matching_files", issue_count: 0 });
      continue;
    }
    if (targetFiles.length > 0 && spec.name === "cppcheck" && cppFiles.length === 0) {
      toolReports.push({ tool: spec.name, status: "skipped", reason: "no_matching_files", issue_count: 0 });
      continue;
    }

    const exe = whichFn(spec.binary);
    if (!exe) {
      toolReports.push({ tool: spec.name, status: "skipped", reason: "not_installed", issue_count: 0 });
      continue;
    }

    try {
      const proc = runCmdFn([exe, ...spec.cmd.slice(1)], repoRoot, timeoutSeconds);
      if (
        JSON_TOOLS.has(spec.name) &&
        proc.returncode !== 0 &&
        !proc.stdout.trim() &&
        proc.stderr.trim()
      ) {
        const firstLine = proc.stderr.trim().split(/\r?\n/)[0] ?? "analyzer failed";
        throw new Error(firstLine);
      }
      let parsed = spec.parse(proc);
      if (targetFiles.length > 0) {
        parsed = parsed.filter((issue) => allowedSet.has(issue.file));
      }
      allIssues.push(...parsed);
      toolReports.push({
        tool: spec.name,
        status: "ok",
        exit_code: proc.returncode,
        issue_count: parsed.length,
      });
    } catch (err) {
      const name = err instanceof Error ? err.name : "Error";
      const msg = err instanceof Error ? err.message : String(err);
      toolReports.push({
        tool: spec.name,
        status: "failed",
        reason: `${name}: ${msg}`,
        issue_count: 0,
      });
    }
  }

  const result: StaticAnalysisResult = {
    repo: toPosix(repoRoot),
    files_filter: targetFiles,
    tools: toolReports,
    issues: allIssues,
    total_issues: allIssues.length,
  };
  return annotateDiffOverlap(result, diffContext);
}

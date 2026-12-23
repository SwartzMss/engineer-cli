import { readFileSync } from "node:fs";
import { basename, dirname, posix as posixPath } from "node:path";
import {
  EXTRA_TARGET_FLAGS,
  NATIVE_SOURCE_SUFFIXES,
  PLATFORM_MARKERS,
  isBuildFile,
  isHeaderPath,
} from "./constants.js";
import { git, toPosix } from "./git-io.js";
import type {
  CompilationVariant,
  DiffContext,
  IncludeCandidateEntry,
  ProjectContext,
  ProjectSideContext,
} from "./types.js";

function stripMatchingQuotes(token: string): string {
  if (
    token.length >= 2 &&
    ((token.startsWith('"') && token.endsWith('"')) ||
      (token.startsWith("'") && token.endsWith("'")))
  ) {
    return token.slice(1, -1);
  }
  return token;
}

/**
 * Split a compile_commands `command` string without eating Windows backslashes.
 * Mirrors Python's `shlex.split(cmd, posix=False)` followed by outer-quote stripping.
 */
function splitCommandLine(command: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i]!;
    if (quote) {
      current += ch;
      if (ch === quote && command[i - 1] !== "\\") {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
    } else if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(stripMatchingQuotes(current));
        current = "";
      }
    } else {
      current += ch;
    }
  }
  if (current.length > 0) {
    tokens.push(stripMatchingQuotes(current));
  }
  return tokens;
}

function posixParents(rel: string): string[] {
  const parents: string[] = [];
  let cur = posixPath.dirname(rel);
  while (true) {
    parents.push(cur);
    if (cur === "." || cur === "/") break;
    const next = posixPath.dirname(cur);
    if (next === cur) break;
    cur = next;
  }
  return parents;
}

function isPosixRelativeTo(pathStr: string, dirStr: string): boolean {
  if (dirStr === "." || dirStr === "") return true;
  return pathStr === dirStr || pathStr.startsWith(`${dirStr}/`);
}

export function includeCandidates(repo: string, commit: string, header: string): string[] {
  const name = posixPath.basename(header);
  const escaped = name.replace(/([.[\]\\*+?{}()^$|])/g, "\\$1");
  const pattern =
    '^[[:space:]]*#[[:space:]]*include[[:space:]]*[<"]([^>"]*/)?' + escaped + '[>"]';
  let result: Buffer;
  try {
    result = git(repo, "grep", "-I", "-l", "-z", "-E", "-e", pattern, commit, "--");
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg) throw err;
    return [];
  }
  const paths = result
    .toString("utf8")
    .split("\0")
    .filter(Boolean)
    .map((entry) => {
      const colonIdx = entry.indexOf(":");
      return colonIdx === -1 ? entry : entry.slice(colonIdx + 1);
    });
  return [...new Set(paths)].sort();
}

export function collectTransitiveIncludes(
  repo: string,
  commit: string,
  initialHeaders: readonly string[],
  limit: number,
  maxDepth: number,
): {
  includes: Record<string, IncludeCandidateEntry>;
  transitive: Record<string, IncludeCandidateEntry>;
  relevant: Set<string>;
  truncated: boolean;
} {
  const includes: Record<string, IncludeCandidateEntry> = {};
  const transitive: Record<string, IncludeCandidateEntry> = {};
  const relevant = new Set<string>();
  let truncated = initialHeaders.length > limit;

  for (const header of initialHeaders.slice(0, limit)) {
    const direct = includeCandidates(repo, commit, header);
    includes[header] = { files: direct.slice(0, limit), count: direct.length };
    if (direct.length > limit) truncated = true;
    for (const d of direct) relevant.add(d);

    if (maxDepth <= 1) continue;
    const directSet = new Set(direct);
    const seenHeaders = new Set<string>([header]);
    let frontier = direct.filter((p) => isHeaderPath(p));
    const indirect = new Set<string>();
    let depth = 1;

    while (frontier.length > 0 && depth < maxDepth) {
      const nextFrontier: string[] = [];
      for (const hdr of frontier.slice(0, limit)) {
        if (seenHeaders.has(hdr)) continue;
        seenHeaders.add(hdr);
        const callers = includeCandidates(repo, commit, hdr);
        if (callers.length > limit) truncated = true;
        for (const caller of callers) {
          if (!directSet.has(caller)) indirect.add(caller);
          relevant.add(caller);
          if (isHeaderPath(caller) && !seenHeaders.has(caller)) {
            nextFrontier.push(caller);
          }
        }
      }
      frontier = nextFrontier;
      depth += 1;
    }

    if (indirect.size > 0) {
      const sortedIndirect = [...indirect].sort();
      transitive[header] = {
        files: sortedIndirect.slice(0, limit),
        count: sortedIndirect.length,
      };
      if (sortedIndirect.length > limit) truncated = true;
    }
  }

  return { includes, transitive, relevant, truncated };
}

const FLAG_PREFIXES: ReadonlyArray<readonly [string, keyof Omit<CompilationVariant, "file">]> = [
  ["-D", "defines"],
  ["-I", "include_paths"],
  ["-isystem", "include_paths"],
  ["--target", "target_flags"],
  ["-std=", "target_flags"],
  ["-march=", "target_flags"],
  ["-V", "target_flags"],
];

export function compilationVariants(
  raw: Buffer | string,
  sources: ReadonlySet<string>,
): CompilationVariant[] {
  const text = (Buffer.isBuffer(raw) ? raw.toString("utf8") : raw).replace(/^\uFEFF/, "");
  const entries = JSON.parse(text) as unknown;
  if (!Array.isArray(entries)) {
    throw new Error("expected a JSON compilation database array");
  }

  const variants: CompilationVariant[] = [];
  const seenKeys = new Set<string>();

  for (const entry of entries) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const obj = entry as Record<string, unknown>;
    if (typeof obj.file !== "string") continue;

    const rawFile = toPosix(obj.file);
    const rawDir = obj.directory;
    let file: string;
    if (
      typeof rawDir === "string" &&
      rawDir.trim() &&
      !rawFile.startsWith("/") &&
      !/^[A-Za-z]:\//.test(rawFile)
    ) {
      const normDir = toPosix(rawDir).replace(/\/+$/, "");
      file = posixPath.normalize(`${normDir}/${rawFile}`);
    } else {
      file = posixPath.normalize(rawFile);
    }
    if (file.startsWith("./")) file = file.slice(2);

    const matches = [...sources].filter(
      (pathStr) => file === pathStr || file.endsWith(`/${pathStr}`),
    );
    if (matches.length !== 1 || !matches[0]) continue;

    let argv: string[] | null = null;
    if (
      Array.isArray(obj.arguments) &&
      obj.arguments.every((item): item is string => typeof item === "string")
    ) {
      argv = obj.arguments;
    } else if (obj.arguments === undefined && typeof obj.command === "string") {
      argv = splitCommandLine(obj.command);
    }
    if (!argv) continue;

    const flags: Omit<CompilationVariant, "file"> = {
      defines: [],
      include_paths: [],
      target_flags: [],
    };
    let index = 0;
    while (index < argv.length) {
      const arg = argv[index]!;
      let matchedPrefix = false;
      let consumedNext = false;

      for (const [prefix, key] of FLAG_PREFIXES) {
        if (arg.startsWith(prefix)) {
          let value = stripMatchingQuotes(arg.slice(prefix.length).replace(/^=+/, ""));
          if (!value && index + 1 < argv.length) {
            value = stripMatchingQuotes(argv[index + 1]!);
            consumedNext = true;
          }
          if (value) {
            if (prefix === "-V") {
              flags[key].push(`-V${value}`);
            } else if (prefix === "-march=") {
              flags[key].push(`-march=${value}`);
            } else {
              flags[key].push(value);
            }
          }
          matchedPrefix = true;
          break;
        }
      }
      if (!matchedPrefix && EXTRA_TARGET_FLAGS.has(arg)) {
        flags.target_flags.push(arg);
      }
      index += consumedNext ? 2 : 1;
    }

    const variant: CompilationVariant = { file: matches[0], ...flags };
    const dedupKey = JSON.stringify(variant);
    if (!seenKeys.has(dedupKey)) {
      seenKeys.add(dedupKey);
      variants.push(variant);
    }
  }

  return variants;
}

export function sideContext(
  repo: string,
  commit: string,
  paths: ReadonlySet<string>,
  limit: number,
  includeDepth = 3,
  externalCompileCommands: readonly string[] = [],
): ProjectSideContext {
  const headers = [...paths].filter((p) => isHeaderPath(p)).sort();
  const { includes, transitive, relevant: incRelevant, truncated: incTruncated } =
    collectTransitiveIncludes(repo, commit, headers, limit, includeDepth);

  const relevant = new Set<string>([...paths, ...incRelevant]);
  const tree = git(repo, "ls-tree", "-r", "--name-only", "-z", commit)
    .toString("utf8")
    .split("\0")
    .filter(Boolean);

  const changedBuildDirs = new Set(
    [...paths].filter((p) => isBuildFile(p)).map((p) => posixPath.dirname(p)),
  );
  if (changedBuildDirs.size > 0) {
    const siblingSources = tree.filter(
      (p) =>
        NATIVE_SOURCE_SUFFIXES.has(posixPath.extname(p)) &&
        [...changedBuildDirs].some((bdir) => isPosixRelativeTo(p, bdir)),
    );
    for (const s of siblingSources.slice(0, limit)) relevant.add(s);
  }

  const parents = new Set<string>();
  for (const rel of relevant) {
    for (const parent of posixParents(rel)) parents.add(parent);
  }

  const configs = tree.filter((p) => isBuildFile(p));
  configs.sort((a, b) => {
    const aNotChanged = paths.has(a) ? 0 : 1;
    const bNotChanged = paths.has(b) ? 0 : 1;
    if (aNotChanged !== bNotChanged) return aNotChanged - bNotChanged;
    const aNotParent = parents.has(posixPath.dirname(a)) ? 0 : 1;
    const bNotParent = parents.has(posixPath.dirname(b)) ? 0 : 1;
    if (aNotParent !== bNotParent) return aNotParent - bNotParent;
    return a < b ? -1 : a > b ? 1 : 0;
  });

  const platforms: Record<string, string[]> = {};
  const databases: Record<string, CompilationVariant[]> = {};
  const limitations: string[] = [];

  if (incTruncated || configs.length > limit) {
    limitations.push("inventory_truncated");
  }

  const inspect = [...new Set([...configs.slice(0, limit), ...[...paths].sort()])];
  if (inspect.length > limit * 2) {
    limitations.push("content_scan_truncated");
  }

  for (const pathStr of inspect.slice(0, limit * 2)) {
    if (git(repo, "cat-file", "-t", `${commit}:${pathStr}`).toString("ascii").trim() !== "blob") {
      continue;
    }
    const size = Number.parseInt(
      git(repo, "cat-file", "-s", `${commit}:${pathStr}`).toString("ascii").trim(),
      10,
    );
    if (size > 2 * 1024 * 1024) {
      limitations.push(`file_too_large: ${pathStr}`);
      continue;
    }
    const content = git(repo, "show", `${commit}:${pathStr}`);
    const name = posixPath.basename(pathStr);
    if (name === "compile_commands.json") {
      try {
        const variants = compilationVariants(content, relevant);
        databases[pathStr] = variants.slice(0, limit);
        if (variants.length > limit) {
          limitations.push(`compilation_variants_truncated: ${pathStr}`);
        }
      } catch {
        limitations.push(`unreadable_compilation_database: ${pathStr}`);
      }
      continue;
    }

    const view = content.toString("utf8");
    for (const [platform, regex] of Object.entries(PLATFORM_MARKERS)) {
      if (
        regex.test(view) ||
        regex.test(pathStr) ||
        (platform === "android" && (name === "Android.bp" || name === "Android.mk"))
      ) {
        (platforms[platform] ??= []).push(pathStr);
      }
    }
  }

  const extNameCounts = new Map<string, number>();
  for (const extDb of externalCompileCommands) {
    const name = basename(extDb);
    extNameCounts.set(name, (extNameCounts.get(name) ?? 0) + 1);
  }

  for (const extDb of externalCompileCommands) {
    const baseName = basename(extDb);
    let label: string;
    if ((extNameCounts.get(baseName) ?? 0) === 1 && !(baseName in databases)) {
      label = baseName;
    } else {
      const parentName = basename(dirname(extDb));
      let candidate = parentName ? `${parentName}/${baseName}` : toPosix(extDb);
      if (candidate in databases) {
        candidate = toPosix(extDb);
      }
      label = candidate;
      let suffix = 2;
      while (label in databases) {
        label = `${candidate}#${suffix}`;
        suffix += 1;
      }
    }
    try {
      const variants = compilationVariants(readFileSync(extDb), relevant);
      databases[label] = variants.slice(0, limit);
      if (variants.length > limit) {
        limitations.push(`compilation_variants_truncated: ${label}`);
      }
    } catch {
      limitations.push(`unreadable_compilation_database: ${label}`);
    }
  }

  const result: ProjectSideContext = {
    build_files: configs.slice(0, limit),
    platform_hints: platforms,
    include_candidates: includes,
    compilation_variants: databases,
    limitations,
  };
  if (Object.keys(transitive).length > 0) {
    result.transitive_include_candidates = transitive;
  }
  return result;
}

export function collectProjectContext(
  repo: string,
  diff: DiffContext,
  options: {
    limit?: number | undefined;
    includeDepth?: number | undefined;
    externalCompileCommands?: readonly string[] | undefined;
  } = {},
): ProjectContext {
  const limit = options.limit ?? 30;
  const includeDepth = options.includeDepth ?? 3;
  const externalCompileCommands = options.externalCompileCommands ?? [];

  const oldPaths = new Set<string>();
  const newPaths = new Set<string>();
  for (const item of diff.files) {
    if (item.old_path && item.old_mode.startsWith("100")) {
      oldPaths.add(item.old_path);
    }
    if (item.new_path && item.new_mode.startsWith("100")) {
      newPaths.add(item.new_path);
    }
  }

  return {
    base: diff.base,
    head: diff.head,
    diff_id: diff.diff_id,
    old: sideContext(repo, diff.base, oldPaths, limit, includeDepth, []),
    new: sideContext(repo, diff.head, newPaths, limit, includeDepth, externalCompileCommands),
  };
}

import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, posix as posixPath, relative, resolve } from "node:path";
import { STANDARD_FILE_NAMES } from "./constants.js";

const MAX_GIT_BUFFER = 64 * 1024 * 1024;
const WALK_SKIP_DIRS = new Set([
  ".git",
  ".review",
  "node_modules",
  ".venv",
  "venv",
  "dist",
  "build",
]);

export function normalizeWs(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export function toPosix(filePath: string): string {
  return filePath.replace(/\\/g, "/");
}

export function isRelativeTo(childPath: string, parentPath: string): boolean {
  const rel = relative(parentPath, childPath);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

export function isRepoPath(value: string): boolean {
  if (!value || value.includes("\0") || value.includes("\\")) return false;
  if (posixPath.isAbsolute(value)) return false;
  const parts = value.split("/");
  if (parts.some((part) => part === "..")) return false;
  return posixPath.normalize(value) === value;
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return "[" + value.map((item) => canonicalJson(item)).join(",") + "]";
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return (
    "{" +
    keys
      .filter((key) => obj[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(obj[key])}`)
      .join(",") +
    "}"
  );
}

export function git(repo: string, ...args: string[]): Buffer {
  const result = spawnSync("git", ["--no-replace-objects", "-C", repo, ...args], {
    env: { ...process.env, GIT_NO_LAZY_FETCH: "1" },
    maxBuffer: MAX_GIT_BUFFER,
    windowsHide: true,
  });
  if (result.error) {
    throw new Error(`git invocation failed: ${result.error.message}`);
  }
  if (result.status !== 0) {
    const stderr = (result.stderr ?? Buffer.alloc(0)).toString("utf8").trim();
    throw new Error(stderr);
  }
  return result.stdout ?? Buffer.alloc(0);
}

export function resolveCommit(repo: string, ref: string): string {
  return git(repo, "rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`)
    .toString("ascii")
    .trim();
}

export function readJson<T = unknown>(filePath: string): T {
  const raw = readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
  return JSON.parse(raw) as T;
}

export function writeJson(filePath: string, data: unknown): void {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, JSON.stringify(data, null, 2) + "\n", "utf8");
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

function walkTreeFiles(repoRoot: string): string[] {
  const tree: string[] = [];
  const stack: string[] = [repoRoot];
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
        if (!WALK_SKIP_DIRS.has(entry.name)) {
          stack.push(join(current, entry.name));
        }
      } else if (entry.isFile()) {
        const full = join(current, entry.name);
        tree.push(toPosix(relative(repoRoot, full)));
      }
    }
  }
  return tree;
}

export function discoverBaseStandards(
  repo: string,
  baseCommit: string | null,
  changedPaths: readonly string[],
  limit = 20,
): string[] {
  const repoRoot = resolve(repo);
  let tree: string[];
  if (baseCommit) {
    tree = git(repoRoot, "ls-tree", "-r", "--name-only", "-z", baseCommit)
      .toString("utf8")
      .split("\0")
      .filter(Boolean);
  } else {
    tree = walkTreeFiles(repoRoot);
  }

  const ancestorDirs = new Set<string>(["."]);
  const normalizedScopes: string[] = [];
  for (const rawPath of changedPaths) {
    const norm = toPosix(rawPath).replace(/^\/+|\/+$/g, "");
    if (!norm || norm === ".") {
      if (baseCommit === null) normalizedScopes.push(".");
      continue;
    }
    for (const parent of posixParents(norm)) {
      ancestorDirs.add(parent);
    }
    if (baseCommit === null) {
      ancestorDirs.add(norm);
      normalizedScopes.push(norm);
    }
  }

  const matches = tree.filter((rel) => {
    if (!STANDARD_FILE_NAMES.has(posixPath.basename(rel))) return false;
    const parent = posixPath.dirname(rel);
    if (ancestorDirs.has(parent)) return true;
    if (baseCommit === null) {
      if (normalizedScopes.length === 0 || normalizedScopes.includes(".")) return true;
      return normalizedScopes.some((scope) => rel === scope || rel.startsWith(`${scope}/`));
    }
    return false;
  });

  matches.sort((a, b) => {
    const depthDiff = a.split("/").length - b.split("/").length;
    return depthDiff !== 0 ? depthDiff : a < b ? -1 : a > b ? 1 : 0;
  });
  return matches.slice(0, limit);
}

export function isExistingFile(filePath: string): boolean {
  try {
    return statSync(filePath).isFile();
  } catch {
    return false;
  }
}

export function isExistingDirectory(dirPath: string): boolean {
  try {
    return statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

import { createHash } from "node:crypto";
import { posix as posixPath } from "node:path";
import {
  CONCURRENCY_PATTERNS,
  ERROR_HANDLING_PATTERNS,
  HEADER_SUFFIXES,
  MAX_PATCH_BYTES,
  NATIVE_INTERFACE_SUFFIXES,
  PATH_CONCURRENCY_RE,
  PATH_SECURITY_RE,
  PATH_TBOX_RE,
  PREPROCESSOR_RE,
  SECURITY_PATTERNS,
  TBOX_PATTERNS,
  isBuildFile,
  isNativePath,
  isTestPath,
} from "./constants.js";
import { canonicalJson, git, resolveCommit } from "./git-io.js";
import type {
  DiffContext,
  DiffSkipReason,
  DiffTriage,
  ExtractPatchResult,
  FileDiffCore,
  FileDiffEntry,
  RiskLevel,
} from "./types.js";

const HUNK_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
const DIFF_HEADER_PREFIX = Buffer.from("diff --git ");
const BINARY_DIFFER_RE = /^Binary files .* differ$/m;

const DIFF_OPTIONS = [
  "--no-ext-diff",
  "--no-textconv",
  "--no-color",
  "--no-relative",
  "--ignore-submodules=none",
  "--find-renames=50%",
] as const;

const SHARED_HEADER_SUFFIXES = new Set([
  ...HEADER_SUFFIXES,
  ...NATIVE_INTERFACE_SUFFIXES,
]);

const DOC_SUFFIXES = new Set([".md", ".markdown", ".rst", ".txt", ".adoc"]);

const RULE_MAP: Record<string, string> = {
  security: "references/rules-security.md",
  concurrency: "references/rules-concurrency.md",
  error_handling: "references/rules-logic.md",
  native_platform: "references/platform-detection.md",
  shared_header: "references/embedded-c-cpp.md",
  tbox_state: "references/domain-tbox.md",
};

const SIGNAL_WEIGHTS: Record<string, number> = {
  security: 3.5,
  concurrency: 3.0,
  shared_header: 3.0,
  tbox_state: 3.0,
  native_platform: 1.5,
  error_handling: 1.5,
  deletion_or_rename: 1.5,
};

function findPatchOffsets(patch: Buffer): number[] {
  const offsets: number[] = [];
  let pos = 0;
  while (pos < patch.length) {
    const idx = patch.indexOf(DIFF_HEADER_PREFIX, pos);
    if (idx === -1) break;
    if (idx === 0 || patch[idx - 1] === 0x0a) {
      offsets.push(idx);
    }
    pos = idx + DIFF_HEADER_PREFIX.length;
  }
  offsets.push(patch.length);
  return offsets;
}

function splitNullSeparated(buf: Buffer): Buffer[] {
  const parts: Buffer[] = [];
  let start = 0;
  for (let i = 0; i < buf.length; i += 1) {
    if (buf[i] === 0) {
      parts.push(buf.subarray(start, i));
      start = i + 1;
    }
  }
  if (start < buf.length) {
    parts.push(buf.subarray(start));
  }
  return parts;
}

export function changedRanges(
  patch: Buffer | string,
): { oldRanges: Array<[number, number]>; newRanges: Array<[number, number]> } {
  const text = Buffer.isBuffer(patch) ? patch.toString("latin1") : patch;
  const oldRanges: Array<[number, number]> = [];
  const newRanges: Array<[number, number]> = [];
  let oldLine = 0;
  let newLine = 0;
  let oldRemaining = 0;
  let newRemaining = 0;

  for (const line of text.split("\n")) {
    const match = HUNK_RE.exec(line);
    if (match) {
      oldLine = Number.parseInt(match[1] ?? "1", 10);
      oldRemaining = Number.parseInt(match[2] ?? "1", 10);
      newLine = Number.parseInt(match[3] ?? "1", 10);
      newRemaining = Number.parseInt(match[4] ?? "1", 10);
      continue;
    }
    const prefix = line[0];
    if (prefix === "-" && oldRemaining > 0) {
      const last = oldRanges.at(-1);
      if (last && last[1] === oldLine - 1) {
        last[1] = oldLine;
      } else {
        oldRanges.push([oldLine, oldLine]);
      }
      oldLine += 1;
      oldRemaining -= 1;
    } else if (prefix === "+" && newRemaining > 0) {
      const last = newRanges.at(-1);
      if (last && last[1] === newLine - 1) {
        last[1] = newLine;
      } else {
        newRanges.push([newLine, newLine]);
      }
      newLine += 1;
      newRemaining -= 1;
    } else if (prefix === " " && oldRemaining > 0 && newRemaining > 0) {
      oldLine += 1;
      newLine += 1;
      oldRemaining -= 1;
      newRemaining -= 1;
    }
  }

  return { oldRanges, newRanges };
}

export function analyzeFileRisk(
  item: Pick<
    FileDiffCore,
    "status" | "old_path" | "new_path" | "old_mode" | "new_mode" | "additions" | "deletions"
  >,
  patchText: string,
): { is_test: boolean; risk_signals: string[]; risk_score: number } {
  const filePath = item.new_path ?? item.old_path ?? "";
  const ext = posixPath.extname(filePath);
  const testFile = isTestPath(filePath);
  const signals = new Set<string>();

  if (
    item.status === "D" ||
    item.status === "R" ||
    item.status === "T" ||
    (item.old_path && item.new_path && item.old_mode !== item.new_mode)
  ) {
    signals.add("deletion_or_rename");
  }

  const native = isNativePath(filePath);
  if (native) signals.add("native_platform");
  if (
    SHARED_HEADER_SUFFIXES.has(ext) ||
    isBuildFile(filePath) ||
    (native && PREPROCESSOR_RE.test(patchText))
  ) {
    signals.add("shared_header");
  }

  const isDoc = DOC_SUFFIXES.has(ext.toLowerCase());
  if (!isDoc) {
    const changedLines = patchText
      .split(/\r?\n/)
      .filter(
        (line) =>
          (line.startsWith("+") && !line.startsWith("+++ ")) ||
          (line.startsWith("-") && !line.startsWith("--- ")),
      )
      .map((line) => line.slice(1))
      .join("\n");

    if (PATH_SECURITY_RE.test(filePath) || SECURITY_PATTERNS.some((re) => re.test(changedLines))) {
      signals.add("security");
    }
    if (
      PATH_CONCURRENCY_RE.test(filePath) ||
      CONCURRENCY_PATTERNS.some((re) => re.test(changedLines))
    ) {
      signals.add("concurrency");
    }
    if (PATH_TBOX_RE.test(filePath) || TBOX_PATTERNS.some((re) => re.test(changedLines))) {
      signals.add("tbox_state");
    }
    if (ERROR_HANDLING_PATTERNS.some((re) => re.test(changedLines))) {
      signals.add("error_handling");
    }
  }

  const churn = item.additions + item.deletions;
  let score =
    [...signals].reduce((acc, sig) => acc + (SIGNAL_WEIGHTS[sig] ?? 1.0), 0) +
    Math.min(churn / 30.0, 3.0);
  if (testFile) score -= 2.5;

  return {
    is_test: testFile,
    risk_signals: [...signals].sort(),
    risk_score: Math.round(Math.max(score, 0.1) * 100) / 100,
  };
}

export function summarizeTriage(files: readonly FileDiffEntry[]): DiffTriage {
  const nonTest = files.filter((f) => !f.is_test);
  const triggers = new Set<string>();
  const rules = new Set<string>(["references/rules-logic.md"]);

  for (const f of nonTest) {
    const sigs = new Set(f.risk_signals);
    for (const sig of sigs) {
      const rule = RULE_MAP[sig];
      if (rule) rules.add(rule);
    }
    if (sigs.has("security")) triggers.add("security_boundary");
    if (sigs.has("concurrency")) triggers.add("concurrency_or_ipc");
    if (sigs.has("shared_header")) triggers.add("shared_header_or_build");
    if (sigs.has("tbox_state")) triggers.add("tbox_state_or_power");
  }

  const reviewable = nonTest.filter((f) => !f.skipped);
  const totalChurn = nonTest.reduce((acc, f) => acc + f.additions + f.deletions, 0);
  if (reviewable.length >= 4 && totalChurn >= 120) {
    triggers.add("multi_file_large_diff");
  }

  const maxScore = nonTest.reduce((acc, f) => Math.max(acc, f.risk_score), 0);
  const hasHighTrigger = [...triggers].some((t) => t !== "multi_file_large_diff");
  let riskLevel: RiskLevel;
  if (hasHighTrigger || maxScore >= 6.0 || totalChurn >= 300) {
    riskLevel = "high";
  } else if (maxScore >= 2.5 || nonTest.some((f) => f.risk_signals.includes("native_platform"))) {
    riskLevel = "medium";
  } else {
    riskLevel = "low";
  }

  const hasCodeTarget = nonTest.some((f) => f.skipped !== "binary" && f.skipped !== "submodule");
  const adversarialRecommended = triggers.size > 0 && hasCodeTarget;
  if (adversarialRecommended) {
    rules.add("references/adversarial-review.md");
  }

  const order = files
    .filter((f) => !f.skipped)
    .slice()
    .sort((a, b) => {
      if (a.risk_score !== b.risk_score) return b.risk_score - a.risk_score;
      const ap = a.new_path ?? a.old_path ?? "";
      const bp = b.new_path ?? b.old_path ?? "";
      return ap < bp ? -1 : ap > bp ? 1 : 0;
    })
    .map((f) => f.new_path ?? f.old_path ?? "");

  return {
    risk_level: riskLevel,
    adversarial_recommended: adversarialRecommended,
    adversarial_triggers: [...triggers].sort(),
    recommended_rules: [...rules].sort(),
    review_order: order,
  };
}

function resolveComparisonCommits(
  repo: string,
  base: string,
  head: string,
  exactBase: boolean,
): { target: string; baseCommit: string; headCommit: string } {
  const target = resolveCommit(repo, base);
  const headCommit = resolveCommit(repo, head);
  let baseCommit = target;
  if (!exactBase) {
    const bases = git(repo, "merge-base", "--all", target, headCommit)
      .toString("ascii")
      .split(/\r?\n/)
      .filter(Boolean);
    if (bases.length !== 1 || !bases[0]) {
      throw new Error(
        "Multiple merge bases. Supply the provider's diff base with --exact-base.",
      );
    }
    baseCommit = bases[0];
  }
  return { target, baseCommit, headCommit };
}

export function extractFilePatch(
  repo: string,
  base: string,
  head: string,
  filePath: string,
  options: {
    oldPath?: string | undefined;
    exactBase?: boolean | undefined;
    offset?: number | undefined;
    maxBytes?: number | undefined;
  } = {},
): ExtractPatchResult {
  const offset = options.offset ?? 0;
  const maxBytes = options.maxBytes ?? 65536;
  if (offset < 0 || maxBytes < 1) {
    throw new Error("--offset must be >= 0 and --max-bytes must be positive");
  }
  const { baseCommit, headCommit } = resolveComparisonCommits(
    repo,
    base,
    head,
    options.exactBase === true,
  );
  const pathspecs =
    options.oldPath && options.oldPath !== filePath
      ? [options.oldPath, filePath]
      : [filePath];
  const patchBytes = git(
    repo,
    "diff",
    "--patch",
    "--unified=0",
    "--submodule=short",
    "--output-indicator-new=+",
    "--output-indicator-old=-",
    "--output-indicator-context= ",
    ...DIFF_OPTIONS,
    baseCommit,
    headCommit,
    "--",
    ...pathspecs,
  );

  const totalBytes = patchBytes.length;
  let end = Math.min(offset + maxBytes, totalBytes);
  if (end < totalBytes && end > offset) {
    let aligned = end;
    while (aligned > offset && ((patchBytes[aligned] ?? 0) & 0xc0) === 0x80) {
      aligned -= 1;
    }
    if (aligned > offset) {
      end = aligned;
    }
  }
  const chunk = patchBytes.subarray(offset, end);
  const hasMore = offset + chunk.length < totalBytes;
  return {
    base: baseCommit,
    head: headCommit,
    path: filePath,
    offset,
    max_bytes: maxBytes,
    total_bytes: totalBytes,
    has_more: hasMore,
    next_offset: hasMore ? offset + chunk.length : null,
    patch: chunk.toString("utf8"),
  };
}

export function buildDiffContext(
  repo: string,
  base: string,
  head = "HEAD",
  options: { exactBase?: boolean | undefined } = {},
): DiffContext {
  const { target, baseCommit, headCommit } = resolveComparisonCommits(
    repo,
    base,
    head,
    options.exactBase === true,
  );

  const diffArgs = [...DIFF_OPTIONS, baseCommit, headCommit, "--"];
  const rawTokens = splitNullSeparated(git(repo, "diff", "--raw", "-z", ...diffArgs));
  const patch = git(
    repo,
    "diff",
    "--patch",
    "--unified=0",
    "--submodule=short",
    "--output-indicator-new=+",
    "--output-indicator-old=-",
    "--output-indicator-context= ",
    ...diffArgs,
  );
  const offsets = findPatchOffsets(patch);

  interface RawFileRecord {
    status: string;
    old_path: string | null;
    new_path: string | null;
    old_mode: string;
    new_mode: string;
  }

  const rawFiles: RawFileRecord[] = [];
  for (let i = 0; i < rawTokens.length; ) {
    const record = rawTokens[i++]!.toString("ascii");
    if (!record) continue;
    const fields = record.slice(1).split(/\s+/);
    const oldMode = fields[0] ?? "";
    const newMode = fields[1] ?? "";
    const code = fields[4] ?? "";
    const status = code[0] ?? "";
    const firstPath = (rawTokens[i++] ?? Buffer.alloc(0)).toString("utf8");
    const secondPath =
      status === "R" || status === "C"
        ? (rawTokens[i++] ?? Buffer.alloc(0)).toString("utf8")
        : firstPath;
    rawFiles.push({
      status,
      old_path: status === "A" ? null : firstPath,
      new_path: status === "D" ? null : secondPath,
      old_mode: oldMode,
      new_mode: newMode,
    });
  }

  const expectedPatches = rawFiles.reduce((acc, item) => acc + (item.status === "T" ? 2 : 1), 0);
  if (expectedPatches !== offsets.length - 1) {
    throw new Error("Git returned mismatched raw and patch file counts.");
  }

  const coreFiles: FileDiffCore[] = [];
  const files: FileDiffEntry[] = [];
  let patchIdx = 0;

  for (const rawItem of rawFiles) {
    const nextIdx = patchIdx + (rawItem.status === "T" ? 2 : 1);
    const filePatch = patch.subarray(offsets[patchIdx]!, offsets[nextIdx]!);
    patchIdx = nextIdx;

    const { oldRanges, newRanges } = changedRanges(filePatch);
    const deletions = oldRanges.reduce((acc, [s, e]) => acc + (e - s + 1), 0);
    const additions = newRanges.reduce((acc, [s, e]) => acc + (e - s + 1), 0);

    let skipped: DiffSkipReason | null = null;
    if (rawItem.old_mode === "160000" || rawItem.new_mode === "160000") {
      skipped = "submodule";
    } else if (BINARY_DIFFER_RE.test(filePatch.toString("latin1"))) {
      skipped = "binary";
    } else if (filePatch.length > MAX_PATCH_BYTES) {
      skipped = "patch_too_large";
    }

    const core: FileDiffCore = {
      status: rawItem.status,
      old_path: rawItem.old_path,
      new_path: rawItem.new_path,
      old_mode: rawItem.old_mode,
      new_mode: rawItem.new_mode,
      old_ranges: oldRanges,
      new_ranges: newRanges,
      deletions,
      additions,
      skipped,
      patch: skipped ? null : filePatch.toString("utf8"),
    };
    coreFiles.push(core);

    const sampleText =
      skipped === "submodule" || skipped === "binary"
        ? ""
        : filePatch.subarray(0, MAX_PATCH_BYTES).toString("utf8");
    const risk = analyzeFileRisk(core, sampleText);
    files.push({
      ...core,
      patch_bytes: filePatch.length,
      ...risk,
    });
  }

  const totalAdditions = coreFiles.reduce((acc, item) => acc + item.additions, 0);
  const totalDeletions = coreFiles.reduce((acc, item) => acc + item.deletions, 0);
  const comparison = {
    base: baseCommit,
    head: headCommit,
    files: coreFiles,
    additions: totalAdditions,
    deletions: totalDeletions,
  };
  const diffId = createHash("sha256").update(canonicalJson(comparison), "utf8").digest("hex");

  return {
    base: baseCommit,
    head: headCommit,
    files,
    additions: totalAdditions,
    deletions: totalDeletions,
    target,
    diff_id: diffId,
    triage: summarizeTriage(files),
  };
}

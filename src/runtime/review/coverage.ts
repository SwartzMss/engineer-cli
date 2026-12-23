import { resolve } from "node:path";
import { DIFF_ID_FIELDS, isNativePath } from "./constants.js";
import { git, isExistingFile, isRelativeTo, isRepoPath } from "./git-io.js";
import type {
  CoverageStatus,
  DiffContext,
  DiffCoverageSummary,
  DiffSkipReason,
  FindingSeverity,
  PlatformBuildStatus,
  PlatformCoverageRow,
  ReviewedStandard,
  ReviewVerdict,
  StaticAnalysisResult,
  UnaddressedStaticIssue,
  VerifiedFinding,
} from "./types.js";

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function summarizeDiffCoverage(
  context: DiffContext,
  candidates: Record<string, unknown>,
): DiffCoverageSummary {
  const identity = {
    base: context.base,
    head: context.head,
    diff_id: context.diff_id,
  };
  const suppliedDiff = candidates.diff;
  if (
    !isPlainObject(suppliedDiff) ||
    Object.keys(suppliedDiff).length !== DIFF_ID_FIELDS.length ||
    DIFF_ID_FIELDS.some((field) => suppliedDiff[field] !== identity[field])
  ) {
    throw new Error(
      "Candidates must match the diff context's base, head and diff_id. Review that diff before verifying.",
    );
  }

  const files = context.files;
  const paths = new Set(files.map((item) => item.new_path ?? item.old_path ?? ""));

  const reviewed = candidates.reviewed_files ?? [];
  if (
    !Array.isArray(reviewed) ||
    reviewed.some((p) => typeof p !== "string" || !paths.has(p))
  ) {
    throw new Error("reviewed_files must list changed paths (old paths for deletions).");
  }

  const reviewedLarge = candidates.reviewed_large_files ?? [];
  const largePatchPaths = new Set(
    files
      .filter((item) => item.skipped === "patch_too_large")
      .map((item) => item.new_path ?? item.old_path ?? ""),
  );
  if (
    !Array.isArray(reviewedLarge) ||
    reviewedLarge.some((p) => typeof p !== "string" || !largePatchPaths.has(p))
  ) {
    throw new Error("reviewed_large_files must only list files skipped with patch_too_large.");
  }
  const reviewedLargeSet = new Set(reviewedLarge as string[]);

  const skipped: Array<{ file: string; reason: DiffSkipReason }> = [];
  for (const item of files) {
    const filePath = item.new_path ?? item.old_path ?? "";
    if (item.skipped && !reviewedLargeSet.has(filePath)) {
      skipped.push({ file: filePath, reason: item.skipped });
    }
  }
  const skippedSet = new Set(skipped.map((s) => s.file));
  const eligible = [...paths].filter((p) => !skippedSet.has(p));
  const reviewedAllSet = new Set([...(reviewed as string[]), ...reviewedLargeSet]);
  const reviewedPaths = eligible.filter((p) => reviewedAllSet.has(p));
  const reviewedPathsSet = new Set(reviewedPaths);
  const unreviewed = eligible.filter((p) => !reviewedPathsSet.has(p)).sort();

  let status: CoverageStatus;
  if (files.length === 0) {
    status = "no_changes";
  } else if (skipped.length === 0 && unreviewed.length === 0) {
    status = "complete";
  } else if (reviewedPaths.length > 0) {
    status = "partial";
  } else {
    status = "unreviewed";
  }

  const renames = files
    .filter((item) => item.status === "R" && item.old_path !== null && item.new_path !== null)
    .map((item) => ({ old_path: item.old_path!, new_path: item.new_path! }));

  const summary: DiffCoverageSummary = {
    ...identity,
    target: context.target || context.base,
    file_count: files.length,
    additions: context.additions,
    deletions: context.deletions,
    skipped_files: skipped,
    unreviewed_files: unreviewed,
    coverage: {
      status,
      reviewed_count: reviewedPaths.length,
      skipped_count: skipped.length,
      unreviewed_count: unreviewed.length,
    },
  };
  if (renames.length > 0) {
    summary.renames = renames;
  }
  return summary;
}

export function verifyReviewedStandards(
  repo: string,
  standards: unknown,
  base: string | null,
): ReviewedStandard[] {
  if (!Array.isArray(standards)) {
    throw new Error("reviewed_standards must be a JSON array.");
  }
  const repoRoot = resolve(repo);
  const verified: ReviewedStandard[] = [];

  for (let index = 0; index < standards.length; index += 1) {
    const standard = standards[index];
    const file = isPlainObject(standard) ? standard.file : undefined;
    const applied = isPlainObject(standard) ? standard.applied : undefined;
    if (
      typeof file !== "string" ||
      !isRepoPath(file) ||
      typeof applied !== "string" ||
      !applied.trim()
    ) {
      throw new Error(
        `reviewed_standards[${index}] requires a repository path and a nonempty applied rule.`,
      );
    }

    let isFile = false;
    if (base) {
      try {
        isFile = git(repoRoot, "cat-file", "-t", `${base}:${file}`).toString("ascii").trim() === "blob";
      } catch {
        isFile = false;
      }
    } else {
      try {
        const resolvedPath = resolve(repoRoot, file);
        isFile = isRelativeTo(resolvedPath, repoRoot) && isExistingFile(resolvedPath);
      } catch {
        isFile = false;
      }
    }

    if (!isFile) {
      const source = base ? "diff base" : "working tree";
      throw new Error(
        `reviewed_standards[${index}] source file is unavailable in the ${source}: ${file}`,
      );
    }
    verified.push({ file, applied: applied.trim() });
  }
  return verified;
}

export function needsPlatformCoverage(context: DiffContext): boolean {
  return context.files.some(
    (item) =>
      (item.old_path !== null && isNativePath(item.old_path)) ||
      (item.new_path !== null && isNativePath(item.new_path)),
  );
}

export function verifyPlatformCoverage(raw: unknown, head: string): PlatformCoverageRow[] {
  if (!Array.isArray(raw)) {
    throw new Error("platform_coverage must be a JSON array.");
  }
  const coverage: PlatformCoverageRow[] = [];
  const targets = new Set<string>();

  for (let index = 0; index < raw.length; index += 1) {
    const label = `platform_coverage[${index}]`;
    const item = raw[index];
    if (!isPlainObject(item)) {
      throw new Error(`${label} must be an object.`);
    }
    const targetRaw = item.target;
    const notesRaw = item.notes;
    const sourceRaw = item.source_review;

    if (
      typeof targetRaw !== "string" ||
      !targetRaw.trim() ||
      typeof notesRaw !== "string" ||
      !notesRaw.trim()
    ) {
      throw new Error(`${label} requires a target and notes.`);
    }
    const target = targetRaw.trim();
    const folded = target.toLowerCase();
    if (targets.has(folded)) {
      throw new Error(`${label} repeats target ${target}.`);
    }
    targets.add(folded);

    if (sourceRaw !== "reviewed" && sourceRaw !== "pending") {
      throw new Error(`${label}.source_review must be reviewed or pending.`);
    }

    const build = item.build;
    if (
      !isPlainObject(build) ||
      (build.status !== "not_verified" && build.status !== "passed" && build.status !== "failed")
    ) {
      throw new Error(`${label}.build requires a valid status.`);
    }

    const buildResult: PlatformBuildStatus = { status: build.status };
    if ("required" in build && build.required !== undefined) {
      if (typeof build.required !== "boolean") {
        throw new Error(`${label}.build.required must be a boolean.`);
      }
      buildResult.required = build.required;
    }
    if (build.status !== "not_verified") {
      const evidence = build.evidence;
      if (build.commit !== head || typeof evidence !== "string" || !evidence.trim()) {
        throw new Error(`${label}.build requires the MR head commit and evidence.`);
      }
      buildResult.commit = head;
      buildResult.evidence = evidence.trim();
    }

    coverage.push({
      target,
      source_review: sourceRaw,
      notes: notesRaw.trim(),
      build: buildResult,
    });
  }
  return coverage;
}

export function verifyStaticDiffBinding(
  staticData: StaticAnalysisResult | null | undefined,
  diffContext: DiffContext | null | undefined,
): void {
  if (!staticData || !diffContext) return;
  if (staticData.diff_id !== undefined && staticData.diff_id !== diffContext.diff_id) {
    throw new Error(
      "Static analysis output does not match the diff context's diff_id. Re-import or re-run static analysis for this diff.",
    );
  }
}

export function findUnaddressedStaticInDiff(
  staticData: StaticAnalysisResult | null | undefined,
  diffContext: DiffContext | null | undefined,
  coveredItems: readonly VerifiedFinding[],
): UnaddressedStaticIssue[] {
  if (!staticData || !diffContext) return [];
  verifyStaticDiffBinding(staticData, diffContext);
  if (!Array.isArray(staticData.issues)) return [];

  const byNewPath = new Map(
    diffContext.files
      .filter((item) => item.new_path !== null)
      .map((item) => [item.new_path!, item]),
  );

  const coveredSpans: Array<[string, number, number]> = [];
  for (const f of coveredItems) {
    for (const ev of f.evidence) {
      if ((ev.side ?? "new") === "new") {
        coveredSpans.push([ev.file, ev.start_line, ev.end_line]);
      }
    }
  }

  const staticBound = staticData.diff_id === diffContext.diff_id;
  const unaddressed: UnaddressedStaticIssue[] = [];

  for (const issue of staticData.issues) {
    if (!issue || typeof issue !== "object") continue;
    const sev = String(issue.severity ?? "").toLowerCase();
    if (sev !== "critical" && sev !== "high" && sev !== "error") continue;

    const fpath = issue.file ?? "";
    const line = Number(issue.line || 1);
    const endLine = Number(issue.end_line || line);
    let inDiff = staticBound ? issue.in_diff : undefined;
    if (inDiff === undefined) {
      const entry = byNewPath.get(fpath);
      inDiff = Boolean(
        entry && entry.new_ranges.some(([start, end]) => line <= end && start <= endLine),
      );
    }
    if (!inDiff) continue;

    const isCovered = coveredSpans.some(
      ([cf, cs, ce]) => cf === fpath && line - 2 <= ce && cs - 2 <= endLine,
    );
    if (!isCovered) {
      unaddressed.push({
        tool: issue.tool || "static",
        file: fpath,
        line,
        end_line: endLine,
        severity: "high",
        rule_id: issue.rule_id || issue.tool || "static",
        message: issue.message || "",
      });
    }
  }

  return unaddressed;
}

export function computeDiffVerdict(
  counts: Record<FindingSeverity, number>,
  findings: readonly VerifiedFinding[],
  uncertain: readonly VerifiedFinding[],
  rejected: readonly unknown[],
  unaddressedStatic: readonly UnaddressedStaticIssue[],
  platformCoverage: readonly PlatformCoverageRow[],
  coverageStatus: CoverageStatus,
): ReviewVerdict {
  const platformPending = platformCoverage.some(
    (row) =>
      row.source_review === "pending" ||
      row.build.status === "failed" ||
      (row.build.required === true && row.build.status === "not_verified"),
  );
  if (counts.critical > 0 || counts.high > 0) {
    return "request_changes";
  }
  if (
    findings.length > 0 ||
    uncertain.length > 0 ||
    rejected.length > 0 ||
    unaddressedStatic.length > 0 ||
    platformPending ||
    coverageStatus === "partial" ||
    coverageStatus === "unreviewed"
  ) {
    return "comment";
  }
  return "approve";
}

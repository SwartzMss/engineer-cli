import { resolve } from "node:path";
import { VALID_ATTRIBUTIONS, VALID_DISPOSITIONS } from "./constants.js";
import {
  computeDiffVerdict,
  findUnaddressedStaticInDiff,
  needsPlatformCoverage,
  summarizeDiffCoverage,
  verifyPlatformCoverage,
  verifyReviewedStandards,
  verifyStaticDiffBinding,
} from "./coverage.js";
import { buildDiffContext } from "./diff-context.js";
import { DiffEvidence, dedupFindings, sortFindings, validateFinding } from "./evidence.js";
import { canonicalJson, resolveCommit, toPosix } from "./git-io.js";
import type {
  DiffContext,
  FindingAttribution,
  FindingDisposition,
  FindingSeverity,
  PlatformCoverageRow,
  RejectedFinding,
  StaticAnalysisResult,
  StaticSummary,
  VerifiedFinding,
  VerifiedPayload,
  VerifiedStats,
} from "./types.js";

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function verifyPinnedDiff(repo: string, supplied: unknown): DiffContext {
  if (!isPlainObject(supplied)) {
    throw new Error("Diff context must be a JSON object.");
  }
  const base = supplied.base;
  const head = supplied.head;
  const target = supplied.target;
  if (typeof base !== "string" || typeof head !== "string" || typeof target !== "string") {
    throw new Error("Diff context is missing base, head, or target commit.");
  }
  const pinned = buildDiffContext(repo, base, head, { exactBase: true });
  pinned.target = resolveCommit(repo, target);
  if (canonicalJson(pinned) !== canonicalJson(supplied)) {
    throw new Error(
      "Diff context does not match the pinned commits. Regenerate it before reviewing.",
    );
  }
  return pinned;
}

export function verifyPayload(
  repo: string,
  payload: unknown,
  options: {
    minConfidence?: number | undefined;
    staticData?: StaticAnalysisResult | null | undefined;
    diffContext?: DiffContext | null | undefined;
  } = {},
): VerifiedPayload {
  const repoRoot = resolve(repo);
  const minConfidence = options.minConfidence ?? 0.6;
  const staticData = options.staticData ?? null;
  const diffContext = options.diffContext ?? null;

  let rawFindings: unknown;
  let meta: Record<string, unknown>;
  if (Array.isArray(payload)) {
    rawFindings = payload;
    meta = {};
  } else if (isPlainObject(payload)) {
    rawFindings = payload.findings;
    meta = { ...payload };
    delete meta.findings;
  } else {
    throw new Error("Input JSON must be an object with 'findings' or a list of findings");
  }

  if (!Array.isArray(rawFindings)) {
    throw new Error("findings must be a JSON array");
  }

  const mode: "diff" | "full" = diffContext !== null ? "diff" : "full";
  if ((meta.mode ?? mode) !== mode) {
    throw new Error("Use --diff-context for diff mode, or omit it for full mode.");
  }

  const diffSummary = diffContext !== null ? summarizeDiffCoverage(diffContext, meta) : null;
  verifyStaticDiffBinding(staticData, diffContext);

  let platformCoverage: PlatformCoverageRow[] = [];
  if (diffContext !== null) {
    platformCoverage = verifyPlatformCoverage(meta.platform_coverage ?? [], diffContext.head);
    if (platformCoverage.length === 0 && needsPlatformCoverage(diffContext)) {
      platformCoverage = [
        {
          target: "未确定",
          source_review: "pending",
          notes: "变更涉及原生代码或构建配置，尚未记录受影响目标。",
          build: { status: "not_verified" },
        },
      ];
    }
  }

  const diff = diffContext !== null ? new DiffEvidence(repoRoot, diffContext) : null;
  const standards =
    "reviewed_standards" in meta
      ? verifyReviewedStandards(
          repoRoot,
          meta.reviewed_standards,
          diffContext !== null ? diffContext.base : null,
        )
      : null;

  const valid: VerifiedFinding[] = [];
  const uncertain: VerifiedFinding[] = [];
  const dismissed: VerifiedFinding[] = [];
  const rejected: RejectedFinding[] = [];
  let rejectedDismissals = 0;
  let preexisting = 0;

  for (const item of rawFindings) {
    if (!isPlainObject(item)) {
      rejected.push({ reason: "invalid_type", detail: "Finding must be a JSON object" });
      continue;
    }

    const attribution = item.attribution ?? "introduced";
    const disposition = item.disposition;
    const disp = disposition !== undefined && disposition !== null
      ? String(disposition).toLowerCase()
      : null;

    if (diff && attribution === "preexisting" && disp !== "dismissed") {
      preexisting += 1;
      continue;
    }

    if (disp !== null && !VALID_DISPOSITIONS.has(disp as FindingDisposition)) {
      rejected.push({
        title: String(item.title ?? ""),
        reason: "invalid_disposition",
        detail: `Unsupported disposition: ${String(disposition)}`,
      });
      continue;
    }

    if (disp === "dismissed") {
      const checked = validateFinding(repoRoot, item, minConfidence, diff, {
        requireDiffAnchor: false,
        requireDefense: true,
      });
      if (checked.finding) {
        checked.finding.disposition = "dismissed";
        dismissed.push(checked.finding);
      } else {
        rejectedDismissals += 1;
        rejected.push(checked.error);
      }
      continue;
    }

    if (disp === "uncertain" || attribution === "uncertain") {
      const checked = validateFinding(repoRoot, item, 0.0, diff, {
        requireDiffAnchor: Boolean(diff),
        requireDefense: false,
      });
      if (checked.finding) {
        checked.finding.attribution = "uncertain";
        checked.finding.disposition = "uncertain";
        uncertain.push(checked.finding);
      } else {
        rejected.push(checked.error);
      }
      continue;
    }

    if (diff && (typeof attribution !== "string" || !VALID_ATTRIBUTIONS.has(attribution as FindingAttribution))) {
      rejected.push({
        title: String(item.title ?? ""),
        reason: "invalid_attribution",
        detail: `Unsupported attribution: ${String(attribution)}`,
      });
      continue;
    }

    const checked = validateFinding(repoRoot, item, minConfidence, diff, {
      requireDiffAnchor: Boolean(diff),
      requireDefense: false,
    });
    if (checked.finding) {
      if (disp === "confirmed" || checked.finding.defense !== undefined) {
        checked.finding.disposition = "confirmed";
      }
      valid.push(checked.finding);
    } else {
      rejected.push(checked.error);
    }
  }

  const { deduped, duplicates: validDups } = dedupFindings(valid);
  sortFindings(deduped);
  const { deduped: uncertainDeduped, duplicates: uncertainDups } = dedupFindings(uncertain);
  sortFindings(uncertainDeduped);
  const duplicateCount = validDups + uncertainDups;
  sortFindings(dismissed);

  const counts: Record<FindingSeverity, number> = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
  };
  for (const f of deduped) {
    counts[f.severity] += 1;
  }

  let staticSummary: StaticSummary | null = null;
  if (staticData !== null) {
    staticSummary = {
      total_issues: Number(staticData.total_issues ?? 0),
      tools: staticData.tools ?? [],
    };
    if (staticData.in_diff_count !== undefined) {
      staticSummary.in_diff_count = Number(staticData.in_diff_count);
    }
  }

  const unaddressedStatic = findUnaddressedStaticInDiff(staticData, diffContext, [
    ...deduped,
    ...uncertainDeduped,
    ...dismissed,
  ]);

  const stats: VerifiedStats = {
    input_count: rawFindings.length,
    verified_count: deduped.length,
    uncertain_count: uncertainDeduped.length,
    dismissed_count: dismissed.length,
    rejected_count: rejected.length,
    duplicate_count: duplicateCount,
    by_severity: counts,
  };
  if (
    dismissed.length > 0 ||
    uncertainDeduped.length > 0 ||
    rejectedDismissals > 0 ||
    deduped.some((f) => f.disposition === "confirmed")
  ) {
    stats.adversarial = {
      confirmed_count: deduped.length,
      dismissed_count: dismissed.length,
      uncertain_count: uncertainDeduped.length,
      rejected_dismissals_count: rejectedDismissals,
    };
  }

  const scope = Array.isArray(meta.scope)
    ? (meta.scope as string[])
    : ["."];
  const reviewedUnits = Array.isArray(meta.reviewed_units)
    ? (meta.reviewed_units as Array<Record<string, unknown>>)
    : [];

  const result: VerifiedPayload = {
    repo: toPosix(repoRoot),
    mode,
    scope,
    summary: typeof meta.summary === "string" ? meta.summary : "",
    reviewed_units: reviewedUnits,
    stats,
    static_summary: staticSummary,
    findings: deduped,
    uncertain_findings: uncertainDeduped,
    dismissed,
    rejected,
  };

  if (unaddressedStatic.length > 0) {
    result.unaddressed_static_in_diff = unaddressedStatic;
  }
  if (standards !== null) {
    result.reviewed_standards = standards;
  }
  if (diffSummary !== null) {
    if (platformCoverage.length > 0) {
      result.platform_coverage = platformCoverage;
    }
    result.verdict = computeDiffVerdict(
      counts,
      deduped,
      uncertainDeduped,
      rejected,
      unaddressedStatic,
      platformCoverage,
      diffSummary.coverage.status,
    );
    result.stats.preexisting_count = preexisting;
    result.diff = diffSummary;
  }

  return result;
}

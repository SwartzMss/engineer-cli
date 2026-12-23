export type FindingSource = "agent" | "static" | "arch" | "red" | "adversarial";
export type FindingCategory = "logic" | "security" | "concurrency" | "perf" | "arch" | "spec" | "static";
export type FindingSeverity = "critical" | "high" | "medium" | "low";
export type FindingDisposition = "confirmed" | "dismissed" | "uncertain";
export type FindingAttribution = "introduced" | "preexisting" | "uncertain";
export type DiffSide = "old" | "new";
export type DiffAnchorKind = "line" | "path" | "mode";
export type DiffSkipReason = "submodule" | "binary" | "patch_too_large";
export type RiskLevel = "low" | "medium" | "high";
export type CoverageStatus = "complete" | "partial" | "unreviewed" | "no_changes";
export type ReviewVerdict = "approve" | "comment" | "request_changes";
export type ReportFormat = "markdown" | "sarif" | "gitlab-comments";

export interface DiffIdentity {
  base: string;
  head: string;
  diff_id: string;
}

export interface FileDiffCore {
  status: string;
  old_path: string | null;
  new_path: string | null;
  old_mode: string;
  new_mode: string;
  old_ranges: Array<[number, number]>;
  new_ranges: Array<[number, number]>;
  deletions: number;
  additions: number;
  skipped: DiffSkipReason | null;
  patch: string | null;
}

export interface FileDiffEntry extends FileDiffCore {
  patch_bytes: number;
  is_test: boolean;
  risk_signals: string[];
  risk_score: number;
}

export interface DiffTriage {
  risk_level: RiskLevel;
  adversarial_recommended: boolean;
  adversarial_triggers: string[];
  recommended_rules: string[];
  review_order: string[];
}

export interface DiffContext extends DiffIdentity {
  target: string;
  files: FileDiffEntry[];
  additions: number;
  deletions: number;
  triage: DiffTriage;
}

export interface ExtractPatchResult {
  base: string;
  head: string;
  path: string;
  offset: number;
  max_bytes: number;
  total_bytes: number;
  has_more: boolean;
  next_offset: number | null;
  patch: string;
}

export interface IncludeCandidateEntry {
  files: string[];
  count: number;
}

export interface CompilationVariant {
  file: string;
  defines: string[];
  include_paths: string[];
  target_flags: string[];
}

export interface ProjectSideContext {
  build_files: string[];
  platform_hints: Record<string, string[]>;
  include_candidates: Record<string, IncludeCandidateEntry>;
  transitive_include_candidates?: Record<string, IncludeCandidateEntry>;
  compilation_variants: Record<string, CompilationVariant[]>;
  limitations: string[];
}

export interface ProjectContext extends DiffIdentity {
  old: ProjectSideContext;
  new: ProjectSideContext;
}

export interface StaticIssue {
  tool: string;
  file: string;
  line: number;
  end_line: number;
  severity: FindingSeverity;
  rule_id: string;
  message: string;
  in_diff?: boolean;
}

export interface StaticToolReport {
  tool: string;
  status: "ok" | "imported" | "skipped" | "failed";
  reason?: string;
  exit_code?: number;
  artifact?: string;
  issue_count: number;
  unmapped_count?: number;
}

export interface StaticAnalysisResult {
  repo: string;
  files_filter: string[];
  tools: StaticToolReport[];
  issues: StaticIssue[];
  total_issues: number;
  diff_id?: string;
  in_diff_count?: number;
}

export interface VerifiedEvidence {
  file: string;
  start_line: number;
  end_line: number;
  symbol: string | null;
  snippet: string;
  side?: DiffSide;
  diff_anchor?: DiffAnchorKind | null;
  in_diff?: boolean;
}

export interface VerifiedDefense {
  reason: string;
  counter_evidence: VerifiedEvidence[];
  basis?: string;
}

export interface VerifiedFinding {
  source: FindingSource;
  category: FindingCategory;
  severity: FindingSeverity;
  confidence: number;
  rule_id: string | null;
  title: string;
  description: string;
  trigger_path: string;
  evidence: VerifiedEvidence[];
  suggestion: string;
  patch_hint: string | null;
  defense?: VerifiedDefense;
  open_question?: string;
  change_reason?: string;
  diff_scope?: "changed" | "related";
  disposition?: FindingDisposition;
  attribution?: FindingAttribution;
  fingerprint: string;
}

export interface RejectedFinding {
  title?: string;
  reason: string;
  detail: string;
}

export interface ReviewedStandard {
  file: string;
  applied: string;
}

export interface PlatformBuildStatus {
  status: "not_verified" | "passed" | "failed";
  required?: boolean;
  commit?: string;
  evidence?: string;
}

export interface PlatformCoverageRow {
  target: string;
  source_review: "reviewed" | "pending";
  notes: string;
  build: PlatformBuildStatus;
}

export interface RenameMapping {
  old_path: string;
  new_path: string;
}

export interface DiffCoverageSummary extends DiffIdentity {
  target: string;
  file_count: number;
  additions: number;
  deletions: number;
  skipped_files: Array<{ file: string; reason: DiffSkipReason }>;
  unreviewed_files: string[];
  coverage: {
    status: CoverageStatus;
    reviewed_count: number;
    skipped_count: number;
    unreviewed_count: number;
  };
  renames?: RenameMapping[];
}

export interface UnaddressedStaticIssue {
  tool: string;
  file: string;
  line: number;
  end_line: number;
  severity: "high";
  rule_id: string;
  message: string;
}

export interface AdversarialStats {
  confirmed_count: number;
  dismissed_count: number;
  uncertain_count: number;
  rejected_dismissals_count: number;
}

export interface VerifiedStats {
  input_count: number;
  verified_count: number;
  uncertain_count: number;
  dismissed_count: number;
  rejected_count: number;
  duplicate_count: number;
  by_severity: Record<FindingSeverity, number>;
  adversarial?: AdversarialStats;
  preexisting_count?: number;
}

export interface StaticSummary {
  total_issues: number;
  tools: StaticToolReport[];
  in_diff_count?: number;
}

export interface VerifiedPayload {
  repo: string;
  mode: "diff" | "full";
  scope: string[];
  summary: string;
  reviewed_units: Array<Record<string, unknown>>;
  stats: VerifiedStats;
  static_summary: StaticSummary | null;
  findings: VerifiedFinding[];
  uncertain_findings: VerifiedFinding[];
  dismissed: VerifiedFinding[];
  rejected: RejectedFinding[];
  unaddressed_static_in_diff?: UnaddressedStaticIssue[];
  reviewed_standards?: ReviewedStandard[];
  platform_coverage?: PlatformCoverageRow[];
  verdict?: ReviewVerdict;
  diff?: DiffCoverageSummary;
}

export interface RepoMapHotspot {
  path: string;
  lang: string;
  lines: number;
  churn: number;
  fan_in: number;
  fan_out: number;
  risk_tags: string[];
  is_entrypoint: boolean;
  risk_score: number;
}

export interface ReviewUnit {
  id: string;
  name: string;
  file_count: number;
  total_lines: number;
  risk_score: number;
  files: string[];
  entry_files: string[];
  context_files: string[];
  suggested_rules: string[];
}

export interface RepoMapResult {
  repo: string;
  scopes: string[];
  stats: {
    total_files: number;
    inventory_truncated: boolean;
    scoped_code_files: number;
    languages: Record<string, number>;
    dependency_edges: number;
    dependency_cycles_count: number;
  };
  entrypoints: string[];
  hotspots: RepoMapHotspot[];
  dependency_cycles: string[][];
  module_dependencies: Array<{ from: string; to: string }>;
  review_units: ReviewUnit[];
}

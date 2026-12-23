import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { needsPlatformCoverage } from "./coverage.js";
import { buildDiffContext } from "./diff-context.js";
import { discoverBaseStandards, isExistingFile, readJson, toPosix, writeJson } from "./git-io.js";
import { collectProjectContext } from "./project-context.js";
import { renderGitLabComments, renderMarkdown, renderSarif } from "./render.js";
import { analyzeRepo, repoMapToMarkdown } from "./repo-map.js";
import {
  importSarif,
  mergeStaticResults,
  runAnalyzers,
  type AnalyzerHooks,
} from "./static-analysis.js";
import type {
  DiffContext,
  DiffIdentity,
  DiffTriage,
  ProjectContext,
  RepoMapResult,
  ReportFormat,
  StaticAnalysisResult,
  VerifiedPayload,
} from "./types.js";
import { verifyPayload, verifyPinnedDiff } from "./verify.js";

const require = createRequire(import.meta.url);
const packageInfo = require("../../../package.json") as { version: string };

export const VALID_REPORT_FORMATS: readonly ReportFormat[] = [
  "markdown",
  "sarif",
  "gitlab-comments",
];

function unlinkIfExists(filePath: string): void {
  try {
    rmSync(filePath, { force: true });
  } catch {
    // Ignore missing files.
  }
}

function buildDiffTemplate(
  diff: DiffContext,
  proj: ProjectContext | null,
): Record<string, unknown> {
  const reviewable = diff.files
    .filter((item) => !item.skipped)
    .map((item) => item.new_path ?? item.old_path ?? "");
  const template: Record<string, unknown> = {
    mode: "diff",
    diff: {
      base: diff.base,
      head: diff.head,
      diff_id: diff.diff_id,
    },
    reviewed_files: reviewable,
    reviewed_standards: [],
    summary: "",
    findings: [],
  };

  if (needsPlatformCoverage(diff)) {
    const hints = new Set<string>();
    if (proj) {
      for (const key of Object.keys(proj.old.platform_hints)) hints.add(key);
      for (const key of Object.keys(proj.new.platform_hints)) hints.add(key);
    }
    const hintNote =
      hints.size > 0
        ? `检测到平台线索: ${[...hints].sort().join(", ")}；请结合构建配置替换为实际受影响目标。`
        : "变更涉及原生代码或构建配置，请填写实际受影响目标。";
    template.platform_coverage = [
      {
        target: "未确定",
        source_review: "pending",
        notes: hintNote,
        build: { status: "not_verified" },
      },
    ];
  }
  return template;
}

function renderDiffBrief(
  diff: DiffContext,
  standards: readonly string[],
  proj: ProjectContext | null,
  staticData: StaticAnalysisResult | null,
  outDirPosix: string,
): string {
  const triage = diff.triage;
  const lines: string[] = [
    "# Review Brief (diff)",
    "",
    `- **提交范围**: \`${diff.base.slice(0, 12)}\` → \`${diff.head.slice(0, 12)}\``,
    `- **diff_id**: \`${diff.diff_id}\``,
    `- **变更统计**: ${diff.files.length} 个文件，+${diff.additions} / -${diff.deletions}`,
    `- **风险等级**: \`${triage.risk_level}\` | **建议红蓝对抗**: \`${triage.adversarial_recommended}\``,
  ];
  if (triage.adversarial_triggers.length > 0) {
    lines.push(
      `- **对抗触发信号**: ${triage.adversarial_triggers.map((t) => `\`${t}\``).join(", ")}`,
    );
  }
  if (triage.recommended_rules.length > 0) {
    lines.push(
      `- **建议规则**: ${triage.recommended_rules.map((r) => `\`${r}\``).join(", ")}`,
    );
  }

  if (triage.review_order.length > 0) {
    lines.push("", "## 建议审查顺序", "");
    const byPath = new Map(diff.files.map((f) => [f.new_path ?? f.old_path ?? "", f]));
    for (const filePath of triage.review_order) {
      const item = byPath.get(filePath);
      const sigs = item?.risk_signals.join(", ") || "-";
      lines.push(
        `- \`${filePath}\` (status=\`${item?.status ?? "?"}\`, +${item?.additions ?? 0}/-${item?.deletions ?? 0}, score=${item?.risk_score ?? 0}, signals=${sigs})`,
      );
    }
  }

  const skipped = diff.files.filter((f) => f.skipped !== null);
  if (skipped.length > 0) {
    lines.push("", "## 跳过或超大文件", "");
    for (const item of skipped) {
      const filePath = item.new_path ?? item.old_path ?? "";
      lines.push(`- \`${filePath}\` (${item.skipped})`);
      if (item.skipped === "patch_too_large") {
        const oldArg =
          item.old_path && item.old_path !== filePath ? ` --old-path "${item.old_path}"` : "";
        lines.push(
          `  - 分片读取命令: \`engineer-cli --json review extract-patch --repo <REPO> --base ${diff.base} --head ${diff.head} --exact-base --path "${filePath}"${oldArg} --offset 0 --max-bytes 65536\``,
        );
      }
    }
  }

  lines.push("", "## 基准提交中的候选项目规范", "");
  if (standards.length > 0) {
    for (const st of standards) {
      lines.push(`- \`${st}\`（读取参考: \`git show ${diff.base.slice(0, 12)}:${st}\`）`);
    }
  } else {
    lines.push("- 未自动发现常见项目规范文件。");
  }

  if (proj) {
    lines.push("", "## 原生与构建上下文", "");
    for (const [sideLabel, side] of [
      ["旧侧 base", proj.old],
      ["新侧 head", proj.new],
    ] as const) {
      const hintEntries = Object.entries(side.platform_hints).sort(([a], [b]) => a.localeCompare(b));
      if (hintEntries.length > 0) {
        const desc = hintEntries.map(([k, v]) => `${k}: ${v.slice(0, 5).join(", ")}`).join("; ");
        lines.push(`- **${sideLabel} 平台线索**: ${desc}`);
      }
      if (side.transitive_include_candidates) {
        for (const [hdr, row] of Object.entries(side.transitive_include_candidates).sort(([a], [b]) =>
          a.localeCompare(b),
        )) {
          lines.push(
            `- **${sideLabel} 传递包含 \`${hdr}\`**: ${row.count} 个文件（如 ${row.files.slice(0, 5).join(", ")}）`,
          );
        }
      }
      const dbEntries = Object.entries(side.compilation_variants);
      if (dbEntries.length > 0) {
        lines.push(
          `- **${sideLabel} 编译变体**: ${dbEntries.map(([k, v]) => `${k}(${v.length})`).join(", ")}`,
        );
      }
    }
  }

  if (staticData) {
    const highInDiff = staticData.issues.filter(
      (i) =>
        i.in_diff === true &&
        ["critical", "high", "error"].includes(String(i.severity ?? "").toLowerCase()),
    );
    lines.push(
      "",
      "## 静态分析摘要",
      "",
      `- 总告警 ${staticData.total_issues} 条，变更行内 ${staticData.in_diff_count ?? 0} 条（高危 ${highInDiff.length} 条）。`,
    );
    for (const issue of highInDiff.slice(0, 10)) {
      lines.push(
        `- \`${issue.file}:${issue.line}\` [${issue.tool} / \`${issue.rule_id || "-"}\`] ${issue.message}`,
      );
    }
  }

  lines.push(
    "",
    "## 下一步",
    "",
    `1. 基于 \`${outDirPosix}/candidates.template.json\` 审查并写入 \`${outDirPosix}/candidates.json\`。`,
    `2. 运行 \`engineer-cli --json review finalize --repo <REPO> --dir "${outDirPosix}"\` 生成全部校验报告。`,
  );
  return lines.join("\n") + "\n";
}

function renderFullBrief(
  rmap: RepoMapResult,
  standards: readonly string[],
  staticData: StaticAnalysisResult | null,
  outDirPosix: string,
): string {
  const stats = rmap.stats;
  const lines: string[] = [
    "# Review Brief (full)",
    "",
    `- **范围**: ${rmap.scopes.map((s) => `\`${s}\``).join(", ")}`,
    `- **文件**: ${stats.total_files} 总计 / ${stats.scoped_code_files} 范围内源码文件`,
    `- **审查单元**: ${rmap.review_units.length} 个 | **依赖环**: ${stats.dependency_cycles_count} 个`,
  ];
  if (standards.length > 0) {
    lines.push("", "## 候选项目规范", "");
    for (const st of standards) lines.push(`- \`${st}\``);
  }
  if (staticData) {
    lines.push("", "## 静态分析摘要", "", `- 总告警 ${staticData.total_issues} 条`);
  }
  lines.push(
    "",
    "## 下一步",
    "",
    `1. 结合 \`${outDirPosix}/repo-map.md\` 与 \`${outDirPosix}/candidates.template.json\` 审查并写入 \`${outDirPosix}/candidates.json\`。`,
    `2. 运行 \`engineer-cli --json review finalize --repo <REPO> --dir "${outDirPosix}"\` 生成校验报告。`,
  );
  return lines.join("\n") + "\n";
}

export interface PrepareReviewOptions {
  mode?: "diff" | "full" | undefined;
  base?: string | undefined;
  head?: string | undefined;
  exactBase?: boolean | undefined;
  scopes?: readonly string[] | undefined;
  maxFiles?: number | undefined;
  maxFileBytes?: number | undefined;
  limit?: number | undefined;
  includeDepth?: number | undefined;
  compileCommands?: readonly string[] | undefined;
  sarifReports?: readonly string[] | undefined;
  stripPrefixes?: readonly string[] | undefined;
  runStaticAnalyzers?: boolean | undefined;
  semgrepConfig?: string | undefined;
  timeoutSeconds?: number | undefined;
  analyzerHooks?: AnalyzerHooks | undefined;
}

export interface PrepareDiffSummary {
  version: string;
  mode: "diff";
  out_dir: string;
  diff: DiffIdentity;
  triage: DiffTriage;
  standards_candidates: string[];
  native_detected: boolean;
  static_high_in_diff: number;
  artifacts: Record<string, string>;
}

export interface PrepareFullSummary {
  version: string;
  mode: "full";
  out_dir: string;
  stats: RepoMapResult["stats"];
  standards_candidates: string[];
  artifacts: Record<string, string>;
}

export function prepareReview(
  repo: string,
  outDir: string,
  options: PrepareReviewOptions = {},
): PrepareDiffSummary | PrepareFullSummary {
  const repoRoot = resolve(repo);
  const resolvedOut = resolve(outDir);
  const outDirPosix = toPosix(outDir);
  mkdirSync(resolvedOut, { recursive: true });
  const artifacts: Record<string, string> = {};
  const mode = options.mode ?? "diff";

  if (mode === "diff") {
    if (!options.base) {
      throw new Error("--base is required in diff mode");
    }
    const diff = buildDiffContext(repoRoot, options.base, options.head ?? "HEAD", {
      exactBase: options.exactBase,
    });
    const diffPath = join(resolvedOut, "diff.json");
    writeJson(diffPath, diff);
    artifacts.diff = toPosix(join(outDir, "diff.json"));
    unlinkIfExists(join(resolvedOut, "repo-map.json"));
    unlinkIfExists(join(resolvedOut, "repo-map.md"));

    const changedPaths = diff.files.flatMap((item) =>
      [item.old_path, item.new_path].filter((p): p is string => p !== null),
    );
    const standards = discoverBaseStandards(repoRoot, diff.base, changedPaths);

    const nativeDetected = needsPlatformCoverage(diff);
    const compileCommands = options.compileCommands ?? [];
    let proj: ProjectContext | null = null;
    const projPath = join(resolvedOut, "project-context.json");
    if (nativeDetected || compileCommands.length > 0) {
      proj = collectProjectContext(repoRoot, diff, {
        limit: options.limit,
        includeDepth: options.includeDepth,
        externalCompileCommands: compileCommands,
      });
      writeJson(projPath, proj);
      artifacts.project_context = toPosix(join(outDir, "project-context.json"));
    } else {
      unlinkIfExists(projPath);
    }

    const staticParts: StaticAnalysisResult[] = [];
    if (options.sarifReports && options.sarifReports.length > 0) {
      staticParts.push(
        importSarif(repoRoot, options.sarifReports, [], {
          stripPrefixes: options.stripPrefixes,
          diffContext: diff,
        }),
      );
    }
    if (options.runStaticAnalyzers) {
      staticParts.push(
        runAnalyzers(repoRoot, {
          files: [],
          timeoutSeconds: options.timeoutSeconds,
          semgrepConfig: options.semgrepConfig,
          diffContext: diff,
          hooks: options.analyzerHooks,
        }),
      );
    }
    let staticData: StaticAnalysisResult | null = null;
    const staticPath = join(resolvedOut, "static.json");
    if (staticParts.length === 1) {
      staticData = staticParts[0]!;
    } else if (staticParts.length > 1) {
      staticData = mergeStaticResults(repoRoot, staticParts, diff);
    }
    if (staticData !== null) {
      writeJson(staticPath, staticData);
      artifacts.static = toPosix(join(outDir, "static.json"));
    } else {
      unlinkIfExists(staticPath);
    }

    const template = buildDiffTemplate(diff, proj);
    writeJson(join(resolvedOut, "candidates.template.json"), template);
    artifacts.candidates_template = toPosix(join(outDir, "candidates.template.json"));

    const briefContent = renderDiffBrief(diff, standards, proj, staticData, outDirPosix);
    writeFileSync(join(resolvedOut, "review-brief.md"), briefContent, "utf8");
    artifacts.brief = toPosix(join(outDir, "review-brief.md"));

    const highStaticInDiff = (staticData?.issues ?? []).filter(
      (issue) =>
        issue.in_diff === true &&
        ["critical", "high", "error"].includes(String(issue.severity ?? "").toLowerCase()),
    ).length;

    return {
      version: packageInfo.version,
      mode: "diff",
      out_dir: outDirPosix,
      diff: { base: diff.base, head: diff.head, diff_id: diff.diff_id },
      triage: diff.triage,
      standards_candidates: standards,
      native_detected: nativeDetected,
      static_high_in_diff: highStaticInDiff,
      artifacts,
    };
  }

  // full mode
  unlinkIfExists(join(resolvedOut, "diff.json"));
  unlinkIfExists(join(resolvedOut, "project-context.json"));
  const scopes = options.scopes ?? [];
  const rmap = analyzeRepo(repoRoot, {
    scopes,
    maxFiles: options.maxFiles,
    maxFileBytes: options.maxFileBytes,
  });
  writeJson(join(resolvedOut, "repo-map.json"), rmap);
  writeFileSync(join(resolvedOut, "repo-map.md"), repoMapToMarkdown(rmap), "utf8");
  artifacts.repo_map_json = toPosix(join(outDir, "repo-map.json"));
  artifacts.repo_map_md = toPosix(join(outDir, "repo-map.md"));

  const standards = discoverBaseStandards(repoRoot, null, scopes);
  const staticPartsFull: StaticAnalysisResult[] = [];
  if (options.sarifReports && options.sarifReports.length > 0) {
    staticPartsFull.push(
      importSarif(repoRoot, options.sarifReports, [], { stripPrefixes: options.stripPrefixes }),
    );
  }
  if (options.runStaticAnalyzers) {
    staticPartsFull.push(
      runAnalyzers(repoRoot, {
        files: [],
        timeoutSeconds: options.timeoutSeconds,
        semgrepConfig: options.semgrepConfig,
        hooks: options.analyzerHooks,
      }),
    );
  }
  let staticData: StaticAnalysisResult | null = null;
  const staticPath = join(resolvedOut, "static.json");
  if (staticPartsFull.length === 1) {
    staticData = staticPartsFull[0]!;
  } else if (staticPartsFull.length > 1) {
    staticData = mergeStaticResults(repoRoot, staticPartsFull);
  }
  if (staticData !== null) {
    writeJson(staticPath, staticData);
    artifacts.static = toPosix(join(outDir, "static.json"));
  } else {
    unlinkIfExists(staticPath);
  }

  const template = {
    mode: "full",
    scope: scopes.length > 0 ? [...scopes] : ["."],
    reviewed_units: rmap.review_units.map((u) => ({
      id: u.id,
      name: u.name,
      files: u.files,
      module_summary: "",
    })),
    reviewed_standards: [],
    summary: "",
    findings: [],
  };
  writeJson(join(resolvedOut, "candidates.template.json"), template);
  artifacts.candidates_template = toPosix(join(outDir, "candidates.template.json"));

  writeFileSync(
    join(resolvedOut, "review-brief.md"),
    renderFullBrief(rmap, standards, staticData, outDirPosix),
    "utf8",
  );
  artifacts.brief = toPosix(join(outDir, "review-brief.md"));

  return {
    version: packageInfo.version,
    mode: "full",
    out_dir: outDirPosix,
    stats: rmap.stats,
    standards_candidates: standards,
    artifacts,
  };
}

export interface FinalizeReviewOptions {
  candidatesPath?: string | undefined;
  diffContextPath?: string | undefined;
  staticPath?: string | undefined;
  minConfidence?: number | undefined;
  formats?: readonly ReportFormat[] | undefined;
  startSha?: string | undefined;
}

export interface FinalizeReviewSummary {
  version: string;
  mode: "diff" | "full";
  stats: VerifiedPayload["stats"];
  unaddressed_static_count: number;
  artifacts: Record<string, string>;
  verdict?: VerifiedPayload["verdict"];
  coverage?: NonNullable<VerifiedPayload["diff"]>["coverage"];
  rejected_preview?: VerifiedPayload["rejected"];
}

export function finalizeReview(
  repo: string,
  outDir: string,
  options: FinalizeReviewOptions = {},
): FinalizeReviewSummary {
  const repoRoot = resolve(repo);
  const resolvedOut = resolve(outDir);
  mkdirSync(resolvedOut, { recursive: true });

  const inputPath = options.candidatesPath
    ? resolve(options.candidatesPath)
    : join(resolvedOut, "candidates.json");
  const payload = readJson<Record<string, unknown>>(inputPath);

  const explicitMode =
    payload && typeof payload === "object" && !Array.isArray(payload) ? payload.mode : undefined;
  let resolvedDiffPath = options.diffContextPath ? resolve(options.diffContextPath) : null;
  if (resolvedDiffPath === null && explicitMode !== "full") {
    const autoDiff = join(resolvedOut, "diff.json");
    if (isExistingFile(autoDiff)) resolvedDiffPath = autoDiff;
  }
  const context = resolvedDiffPath ? verifyPinnedDiff(repoRoot, readJson(resolvedDiffPath)) : null;

  let resolvedStaticPath = options.staticPath ? resolve(options.staticPath) : null;
  if (resolvedStaticPath === null) {
    const autoStatic = join(resolvedOut, "static.json");
    if (isExistingFile(autoStatic)) resolvedStaticPath = autoStatic;
  }
  const staticData = resolvedStaticPath ? readJson<StaticAnalysisResult>(resolvedStaticPath) : null;

  const verified = verifyPayload(repoRoot, payload, {
    minConfidence: options.minConfidence,
    staticData,
    diffContext: context,
  });

  writeJson(join(resolvedOut, "verified.json"), verified);
  const artifacts: Record<string, string> = {
    verified: toPosix(join(outDir, "verified.json")),
  };

  const selectedFormats = options.formats ?? VALID_REPORT_FORMATS;
  for (const fmt of selectedFormats) {
    let filename: string;
    let rendered: string;
    if (fmt === "markdown") {
      filename = "report.md";
      rendered = renderMarkdown(verified);
    } else if (fmt === "sarif") {
      filename = "report.sarif";
      rendered = renderSarif(verified);
    } else if (fmt === "gitlab-comments") {
      filename = "gitlab-comments.json";
      rendered = renderGitLabComments(verified, { startSha: options.startSha });
    } else {
      throw new Error(`Unsupported report format: ${String(fmt)}`);
    }
    writeFileSync(join(resolvedOut, filename), rendered, "utf8");
    artifacts[fmt] = toPosix(join(outDir, filename));
  }

  const summary: FinalizeReviewSummary = {
    version: packageInfo.version,
    mode: verified.mode,
    stats: verified.stats,
    unaddressed_static_count: verified.unaddressed_static_in_diff?.length ?? 0,
    artifacts,
  };
  if (verified.verdict !== undefined && verified.diff !== undefined) {
    summary.verdict = verified.verdict;
    summary.coverage = verified.diff.coverage;
  }
  if (verified.rejected.length > 0) {
    summary.rejected_preview = verified.rejected.slice(0, 10);
  }
  return summary;
}

import { createRequire } from "node:module";
import type {
  CoverageStatus,
  DiffCoverageSummary,
  FindingSeverity,
  VerifiedEvidence,
  VerifiedFinding,
  VerifiedPayload,
} from "./types.js";

const require = createRequire(import.meta.url);
const packageInfo = require("../../../package.json") as { version: string };

const SARIF_LEVEL: Record<FindingSeverity, string> = {
  critical: "error",
  high: "error",
  medium: "warning",
  low: "note",
};

const SEVERITY_BADGE: Record<FindingSeverity, string> = {
  critical: "CRITICAL",
  high: "HIGH",
  medium: "MEDIUM",
  low: "LOW",
};

const COVERAGE_LABEL: Record<CoverageStatus, string> = {
  complete: "全部覆盖",
  partial: "部分覆盖",
  unreviewed: "尚无文件完成审查",
  no_changes: "无变更",
};

const INCOMPLETE_COVERAGE = new Set<CoverageStatus>(["partial", "unreviewed"]);

export function fenceFor(text: string): string {
  let maxTicks = 0;
  for (const match of text.matchAll(/`+/g)) {
    if (match[0].length > maxTicks) maxTicks = match[0].length;
  }
  return "`".repeat(Math.max(3, maxTicks + 1));
}

function encodeUriPath(pathStr: string): string {
  return pathStr
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function coverageMessage(coverage: DiffCoverageSummary["coverage"], fileCount: number): string {
  return (
    `${COVERAGE_LABEL[coverage.status]}（已审查 ${coverage.reviewed_count}/${fileCount}，` +
    `跳过 ${coverage.skipped_count}，待审查 ${coverage.unreviewed_count}）`
  );
}

function renderEvidenceLines(
  evidence: readonly VerifiedEvidence[],
  label = "证据链",
  indent = "",
): string[] {
  const lines = [`${indent}- **${label}**`];
  for (const ev of evidence) {
    const sym = ev.symbol ? ` (\`${ev.symbol}\`)` : "";
    const sideLabel = ev.side === "old" ? "（旧侧）" : ev.side === "new" ? "（新侧）" : "";
    lines.push(`${indent}  - \`${ev.file}:${ev.start_line}-${ev.end_line}\`${sideLabel}${sym}`);
    const snippet = String(ev.snippet ?? "");
    const fence = fenceFor(snippet);
    lines.push(`${indent}    ${fence}text`);
    for (const line of snippet.split(/\r?\n/)) {
      lines.push(`${indent}    ${line}`);
    }
    lines.push(`${indent}    ${fence}`);
  }
  return lines;
}

function renderFindingItem(idx: number, f: VerifiedFinding, uncertain = false): string[] {
  const badge = SEVERITY_BADGE[f.severity] ?? "MEDIUM";
  const prefix = uncertain ? "[待确认] " : "";
  const rule = f.rule_id ? `\`${f.rule_id}\`` : "-";
  const lines: string[] = [
    `### ${idx}. [${badge}] ${prefix}${f.title}`,
    "",
    `- **类别**: \`${f.category}\` | **置信度**: \`${f.confidence.toFixed(2)}\` | **规则**: ${rule} | **指纹**: \`${f.fingerprint}\``,
    `- **根因**: ${f.description}`,
    `- **触发路径**: ${f.trigger_path}`,
  ];
  if (f.change_reason) {
    const location = f.diff_scope === "changed" ? "改动位置" : "受影响位置";
    lines.push(`- **改动归因**（${location}） ${f.change_reason}`);
  }
  if (f.open_question) {
    lines.push(`- **待确认焦点**: ${f.open_question}`);
  }
  lines.push(...renderEvidenceLines(f.evidence));
  if (f.defense) {
    lines.push(`- **反证 / 防御核查**: ${f.defense.reason}`);
    if (f.defense.counter_evidence.length > 0) {
      lines.push(...renderEvidenceLines(f.defense.counter_evidence, "反证依据"));
    }
  }
  lines.push(`- **修复建议**: ${f.suggestion}`);
  if (f.patch_hint) {
    const hint = String(f.patch_hint);
    const fence = fenceFor(hint);
    lines.push(`  ${fence}text`);
    for (const line of hint.split(/\r?\n/)) {
      lines.push(`  ${line}`);
    }
    lines.push(`  ${fence}`);
  }
  lines.push("");
  return lines;
}

export function renderMarkdown(data: VerifiedPayload): string {
  const stats = data.stats;
  const sev = stats.by_severity;
  const findings = data.findings ?? [];
  const uncertain = data.uncertain_findings ?? [];
  const dismissed = data.dismissed ?? [];
  const scope = (data.scope?.length ? data.scope : ["."]).map((s) => `\`${s}\``).join(", ");

  const filterParts = [
    `驳回 ${stats.rejected_count ?? 0}`,
    `去重 ${stats.duplicate_count ?? 0}`,
  ];
  if (stats.uncertain_count) {
    filterParts.push(`待确认 ${stats.uncertain_count}`);
  }
  if (stats.dismissed_count) {
    filterParts.push(`反证过滤 ${stats.dismissed_count}`);
  }

  const lines: string[] = [
    "# Code Review Report",
    "",
    "| 指标 | 数值 |",
    "| :--- | :--- |",
    `| 模式 | \`${data.mode}\` |`,
    `| 范围 | ${scope} |`,
    `| 已校验发现 | **${stats.verified_count ?? findings.length}** (Critical: ${sev.critical ?? 0}, High: ${sev.high ?? 0}, Medium: ${sev.medium ?? 0}, Low: ${sev.low ?? 0}) |`,
    `| 校验过滤 | ${filterParts.join(" / ")} |`,
  ];

  if (stats.adversarial) {
    const adv = stats.adversarial;
    lines.push(
      `| 对抗复核 | 确认 ${adv.confirmed_count} / 已证伪 ${adv.dismissed_count} / 待确认 ${adv.uncertain_count} / 驳回反证 ${adv.rejected_dismissals_count} |`,
    );
  }

  const diff = data.diff;
  const coverage = diff?.coverage;
  if (diff) {
    lines.push(
      `| 合入建议 | \`${data.verdict}\` |`,
      `| 比较提交 | \`${diff.base.slice(0, 12)}\` → \`${diff.head.slice(0, 12)}\` |`,
      `| 变更 | ${diff.file_count} 个文件，+${diff.additions} / -${diff.deletions}（可统计的文本行） |`,
    );
    if (coverage) {
      lines.push(`| 审查覆盖 | ${coverageMessage(coverage, diff.file_count)} |`);
    }
    if (diff.skipped_files.length > 0 || diff.unreviewed_files.length > 0) {
      lines.push("", "## 覆盖范围", "");
      for (const item of diff.skipped_files) {
        lines.push(`- 跳过 \`${item.file}\`（${item.reason}）`);
      }
      for (const file of diff.unreviewed_files) {
        lines.push(`- 未审查 \`${file}\``);
      }
    }
  }

  if (data.static_summary) {
    const tools = data.static_summary.tools ?? [];
    const okTools = tools
      .filter((t) => t.status === "ok")
      .map((t) => `${t.tool}(${t.issue_count})`);
    const imported = tools
      .filter((t) => t.status === "imported")
      .map((t) => `${t.tool}（${t.artifact}，${t.issue_count} 条，未定位 ${t.unmapped_count ?? 0} 条）`);
    const skipped = tools.filter((t) => t.status === "skipped").map((t) => t.tool);
    const failed = tools.filter((t) => t.status === "failed").map((t) => t.tool);
    const parts: string[] = [];
    if (okTools.length > 0) parts.push(`已跑: ${okTools.join(", ")}`);
    if (imported.length > 0) parts.push(`从产物导入 ${imported.join("，")}`);
    if (skipped.length > 0) parts.push(`跳过: ${skipped.join(", ")}`);
    if (failed.length > 0) parts.push(`失败: ${failed.join(", ")}`);
    lines.push("", "## 静态检查", "", parts.join("；") || "无");
  }

  const summary = (data.summary ?? "").trim();
  if (summary) {
    lines.push("", "## 摘要", "", summary);
  }

  if (data.reviewed_standards !== undefined) {
    lines.push("", "## 采用的项目规范", "");
    const source = diff ? `来源提交 \`${diff.base.slice(0, 12)}\`` : "来源为当前检出版本";
    if (data.reviewed_standards.length > 0) {
      lines.push(source, "");
      for (const st of data.reviewed_standards) {
        lines.push(`- \`${st.file}\` — ${st.applied}`);
      }
    } else {
      lines.push("未记录适用的项目规范。");
    }
  }

  if (data.platform_coverage && data.platform_coverage.length > 0) {
    lines.push("", "## 平台覆盖", "");
    const buildLabels = { not_verified: "未验证", passed: "通过", failed: "失败" } as const;
    for (const row of data.platform_coverage) {
      const sourceLabel = row.source_review === "reviewed" ? "已审查" : "待确认";
      let buildLabel: string = buildLabels[row.build.status];
      if (row.build.required) buildLabel += "（项目要求）";
      lines.push(`- **${row.target}** · 源码审查 ${sourceLabel} · 编译验证 ${buildLabel}`);
      lines.push(`  - ${row.notes}`);
      if (row.build.evidence && row.build.commit) {
        lines.push(`  - 编译依据 \`${row.build.commit.slice(0, 12)}\` · ${row.build.evidence}`);
      }
    }
  }

  lines.push("", "## 问题清单", "");
  if (findings.length === 0 && coverage?.status === "unreviewed") {
    lines.push("尚无完成审查的文件，当前没有已校验发现。");
  } else if (findings.length === 0 && coverage?.status === "partial") {
    lines.push("已审查范围内未发现达到置信度阈值的有效问题。");
  } else if (findings.length === 0) {
    lines.push("未发现达到置信度阈值的有效问题。");
  } else {
    findings.forEach((f, idx) => {
      lines.push(...renderFindingItem(idx + 1, f));
    });
  }

  if (uncertain.length > 0) {
    lines.push("", "## 待人工确认项", "");
    uncertain.forEach((f, idx) => {
      lines.push(...renderFindingItem(idx + 1, f, true));
    });
  }

  if (data.unaddressed_static_in_diff && data.unaddressed_static_in_diff.length > 0) {
    lines.push("", "## 未处理的变更内静态高危告警", "");
    for (const item of data.unaddressed_static_in_diff) {
      lines.push(
        `- \`${item.file}:${item.line}-${item.end_line}\` [${item.tool} / \`${item.rule_id}\`] ${item.message}`,
      );
    }
  }

  if (dismissed.length > 0) {
    lines.push(
      "",
      "<details>",
      `<summary>已证伪候选项（${dismissed.length} 条，已通过反证校验）</summary>`,
      "",
    );
    dismissed.forEach((item, idx) => {
      const ev0 = item.evidence[0];
      const loc = `\`${ev0?.file ?? "?"}:${ev0?.start_line ?? 0}\``;
      lines.push(`- **${idx + 1}. ${item.title}**（${loc}）`);
      lines.push(`  - 反证结论: ${item.defense?.reason ?? "-"}`);
      for (const cev of item.defense?.counter_evidence ?? []) {
        const sideLabel = cev.side === "old" ? "（旧侧）" : cev.side === "new" ? "（新侧）" : "";
        lines.push(`  - 反证代码: \`${cev.file}:${cev.start_line}-${cev.end_line}\`${sideLabel}`);
      }
    });
    lines.push("</details>");
  }

  if (data.reviewed_units && data.reviewed_units.length > 0) {
    lines.push("", "## 已审查单元", "");
    for (const u of data.reviewed_units) {
      const msum = typeof u.module_summary === "string" && u.module_summary ? ` — ${u.module_summary}` : "";
      const filesCount = Array.isArray(u.files) ? u.files.length : 0;
      const name = String(u.name ?? u.id ?? "unit");
      lines.push(`- \`${name}\` (${filesCount} files)${msum}`);
    }
  }

  if (data.rejected && data.rejected.length > 0) {
    lines.push("", "## 校验拦截项", "");
    for (const r of data.rejected.slice(0, 20)) {
      const title = r.title || "(untitled)";
      lines.push(`- \`${r.reason}\` — ${title}: ${r.detail}`);
    }
    if (data.rejected.length > 20) {
      lines.push(`- ... 以及其余 ${data.rejected.length - 20} 项`);
    }
  }

  return lines.join("\n").replace(/\s+$/, "") + "\n";
}

function sarifLocation(ev: VerifiedEvidence, diff?: DiffCoverageSummary): Record<string, unknown> {
  const side = ev.side;
  const location: Record<string, unknown> = {
    physicalLocation: {
      artifactLocation: {
        uri: encodeUriPath(ev.file),
        uriBaseId: side === "old" ? "%BASE%" : "%SRCROOT%",
      },
      region: {
        startLine: ev.start_line,
        endLine: ev.end_line,
        snippet: { text: ev.snippet ?? "" },
      },
    },
  };
  if (side && diff) {
    location.properties = {
      gitSide: side,
      gitCommit: side === "old" ? diff.base : diff.head,
    };
  }
  return location;
}

export function renderSarif(data: VerifiedPayload): string {
  const findings = data.findings ?? [];
  const diff = data.diff;
  const fpCounts = new Map<string, number>();
  for (const f of findings) {
    fpCounts.set(f.fingerprint, (fpCounts.get(f.fingerprint) ?? 0) + 1);
  }

  const rulesMap = new Map<string, Record<string, unknown>>();
  const results: Array<Record<string, unknown>> = [];

  for (const f of findings) {
    const ruleId = f.rule_id || `review/${f.category}`;
    if (!rulesMap.has(ruleId)) {
      rulesMap.set(ruleId, {
        id: ruleId,
        shortDescription: { text: f.title },
        defaultConfiguration: { level: SARIF_LEVEL[f.severity] ?? "warning" },
      });
    }
    const primary = f.evidence[0]!;
    const locations = [sarifLocation(primary, diff)];
    const relatedLocations = f.evidence.slice(1).map((ev, idx) => ({
      id: idx + 1,
      message: { text: `Related evidence in ${ev.file}:${ev.start_line}-${ev.end_line}` },
      ...sarifLocation(ev, diff),
    }));

    const msgText =
      `${f.title}\n\n` +
      `根因: ${f.description}\n` +
      `触发路径: ${f.trigger_path}\n` +
      `修复建议: ${f.suggestion}`;

    let sarifFp = f.fingerprint;
    if ((fpCounts.get(f.fingerprint) ?? 0) > 1) {
      const encoded = encodeUriPath(primary.file);
      const side = primary.side ?? "";
      sarifFp = `${f.fingerprint}:${side}:${encoded}:${primary.start_line}:${primary.end_line}`;
    }

    const properties: Record<string, unknown> = {
      severity: f.severity,
      category: f.category,
      confidence: f.confidence,
      source: f.source,
    };
    if (f.disposition) properties.disposition = f.disposition;
    if (f.defense) properties.defense = f.defense;
    if (f.diff_scope) {
      properties.diffScope = f.diff_scope;
      if (f.change_reason) properties.changeReason = f.change_reason;
    }

    const res: Record<string, unknown> = {
      ruleId,
      level: SARIF_LEVEL[f.severity] ?? "warning",
      message: { text: msgText },
      locations,
      partialFingerprints: { codeReviewFingerprint: sarifFp },
      properties,
    };
    if (relatedLocations.length > 0) {
      res.relatedLocations = relatedLocations;
    }
    results.push(res);
  }

  const run: Record<string, unknown> = {
    tool: {
      driver: {
        name: "engineer-cli-review",
        version: packageInfo.version,
        informationUri: "https://github.com/SwartzMss/engineer-cli",
        rules: [...rulesMap.values()],
      },
    },
    results,
  };

  const props: Record<string, unknown> = {};
  if (data.reviewed_standards !== undefined) props.reviewedStandards = data.reviewed_standards;
  if (data.platform_coverage !== undefined) props.platformCoverage = data.platform_coverage;
  if (data.static_summary) props.staticAnalysis = data.static_summary;
  if (data.uncertain_findings?.length) props.uncertainFindings = data.uncertain_findings;
  if (data.dismissed?.length) props.dismissedFindings = data.dismissed;
  if (data.unaddressed_static_in_diff?.length) {
    props.unaddressedStaticInDiff = data.unaddressed_static_in_diff;
  }
  if (data.stats.adversarial) props.adversarialSummary = data.stats.adversarial;

  if (diff) {
    props.verdict = data.verdict;
    props.diff = diff;
    if (INCOMPLETE_COVERAGE.has(diff.coverage.status)) {
      run.invocations = [
        {
          executionSuccessful: true,
          toolExecutionNotifications: [
            {
              level: "warning",
              message: { text: coverageMessage(diff.coverage, diff.file_count) },
            },
          ],
        },
      ];
    }
  }
  if (Object.keys(props).length > 0) {
    run.properties = props;
  }

  const sarif = {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [run],
  };
  return JSON.stringify(sarif, null, 2) + "\n";
}

export function renderGitLabComments(
  data: VerifiedPayload,
  options: { startSha?: string | undefined } = {},
): string {
  const diff = data.diff;
  const oldByNew = new Map<string, string>();
  const newByOld = new Map<string, string>();
  for (const r of diff?.renames ?? []) {
    oldByNew.set(r.new_path, r.old_path);
    newByOld.set(r.old_path, r.new_path);
  }

  const resolvePaths = (pathStr: string, side: string): [string, string] =>
    side === "old"
      ? [pathStr, newByOld.get(pathStr) ?? pathStr]
      : [oldByNew.get(pathStr) ?? pathStr, pathStr];

  const discussions: Array<Record<string, unknown>> = [];
  const items: Array<[VerifiedFinding, boolean]> = [
    ...(data.findings ?? []).map((f): [VerifiedFinding, boolean] => [f, false]),
    ...(data.uncertain_findings ?? []).map((f): [VerifiedFinding, boolean] => [f, true]),
  ];

  for (const [f, isUncertain] of items) {
    const primary = f.evidence[0];
    if (!primary) continue;
    const hasDiff = Boolean(diff?.base && diff.head);

    let anchor: VerifiedEvidence | null = null;
    let anchoredOnRelated = false;
    if (hasDiff) {
      if (primary.in_diff ?? true) {
        anchor = primary;
      } else {
        const hit = f.evidence.slice(1).find((ev) => ev.in_diff === true);
        if (hit) {
          anchor = hit;
          anchoredOnRelated = true;
        }
      }
    }

    const badge = SEVERITY_BADGE[f.severity] ?? "MEDIUM";
    const prefix = isUncertain ? "[待确认] " : "";
    const bodyLines: string[] = [
      `**[${badge}] ${prefix}${f.title}**`,
      "",
      `- **根因**: ${f.description}`,
      `- **触发路径**: ${f.trigger_path}`,
    ];
    if (anchoredOnRelated) {
      bodyLines.push(`- **受影响位置**: \`${primary.file}:${primary.start_line}-${primary.end_line}\``);
    }
    if (f.change_reason) bodyLines.push(`- **改动归因**: ${f.change_reason}`);
    if (f.open_question) bodyLines.push(`- **待确认焦点**: ${f.open_question}`);
    bodyLines.push(`- **修复建议**: ${f.suggestion}`);
    if (f.patch_hint) {
      const hint = String(f.patch_hint);
      const fence = fenceFor(hint);
      bodyLines.push("", `${fence}text`, hint, fence);
    }

    const payload: Record<string, unknown> = {
      body: bodyLines.join("\n"),
      severity: f.severity,
      disposition: f.disposition ?? (isUncertain ? "uncertain" : "confirmed"),
      fingerprint: f.fingerprint,
    };

    if (hasDiff && diff && anchor) {
      const side = anchor.side ?? "new";
      const [oldPath, newPath] = resolvePaths(anchor.file, side);
      const position: Record<string, unknown> = {
        position_type: "text",
        base_sha: diff.base,
        start_sha: options.startSha || diff.target || diff.base,
        head_sha: diff.head,
        old_path: oldPath,
        new_path: newPath,
      };
      if (side === "old") {
        position.old_line = anchor.start_line;
      } else {
        position.new_line = anchor.start_line;
      }
      payload.inline = true;
      payload.position = position;
      if (anchoredOnRelated) {
        payload.affected_file = primary.file;
        payload.affected_line = primary.start_line;
      }
    } else {
      if (hasDiff) payload.inline = false;
      payload.file = primary.file;
      payload.line = primary.start_line;
    }

    discussions.push(payload);
  }

  return (
    JSON.stringify(
      {
        verdict: data.verdict ?? null,
        summary_note: renderMarkdown(data),
        discussions,
      },
      null,
      2,
    ) + "\n"
  );
}

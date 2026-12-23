import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import {
  SEVERITY_RANK,
  VALID_CATEGORIES,
  VALID_SEVERITIES,
  VALID_SOURCES,
} from "./constants.js";
import { git, isRelativeTo, isRepoPath, normalizeWs, toPosix } from "./git-io.js";
import type {
  DiffContext,
  DiffSide,
  FileDiffEntry,
  FindingCategory,
  FindingSeverity,
  FindingSource,
  RejectedFinding,
  VerifiedDefense,
  VerifiedEvidence,
  VerifiedFinding,
} from "./types.js";

export function snippetMatches(
  actualSlice: string,
  snippet: string,
  strictLines: boolean,
): boolean {
  const actualLines = actualSlice.split("\n");
  let snippetLf = snippet.replace(/\r\n/g, "\n");
  if (snippetLf.endsWith("\n")) {
    snippetLf = snippetLf.slice(0, -1);
  }
  const snippetLines = snippetLf.split("\n");

  if (actualLines.length !== snippetLines.length) return false;
  if (!strictLines && actualLines.length === 1) {
    const normSnippet = normalizeWs(snippetLf);
    return normSnippet.length > 0 && normalizeWs(actualSlice).includes(normSnippet);
  }
  return actualLines.every((a, idx) => normalizeWs(a) === normalizeWs(snippetLines[idx]!));
}

export function computeFingerprint(finding: Pick<VerifiedFinding, "rule_id" | "category" | "evidence">): string {
  const keyRule = String(finding.rule_id || finding.category || "general").toLowerCase().trim();
  const files = [...new Set(finding.evidence.map((e) => toPosix(e.file)))].sort();
  const primary = finding.evidence[0];
  const symbol = normalizeWs(String(primary?.symbol ?? ""));
  const snippetNorm = normalizeWs(String(primary?.snippet ?? "")).slice(0, 160);
  const raw = [keyRule, files.join(","), symbol, snippetNorm].join("|");
  return createHash("sha256").update(raw, "utf8").digest("hex").slice(0, 16);
}

export class DiffEvidence {
  readonly repo: string;
  readonly commits: Record<DiffSide, string>;
  readonly files: Map<string, FileDiffEntry>;
  private readonly cache = new Map<string, string[]>();

  constructor(repo: string, context: DiffContext) {
    this.repo = repo;
    this.commits = { old: context.base, new: context.head };
    this.files = new Map();
    for (const item of context.files) {
      if (item.old_path !== null) {
        this.files.set(`old\0${item.old_path}`, item);
      }
      if (item.new_path !== null) {
        this.files.set(`new\0${item.new_path}`, item);
      }
    }
  }

  getFile(side: DiffSide, pathStr: string): FileDiffEntry | undefined {
    return this.files.get(`${side}\0${pathStr}`);
  }

  readLines(side: DiffSide, pathStr: string): string[] {
    const cacheKey = `${side}\0${pathStr}`;
    const cached = this.cache.get(cacheKey);
    if (cached) return cached;
    const content = git(this.repo, "cat-file", "blob", `${this.commits[side]}:${pathStr}`);
    if (content.length === 0) {
      this.cache.set(cacheKey, []);
      return [];
    }
    let text = content.toString("utf8").replace(/\r\n/g, "\n");
    if (text.endsWith("\n")) text = text.slice(0, -1);
    const lines = text.split("\n");
    if (this.cache.size >= 128) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(cacheKey, lines);
    return lines;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function verifyEvidenceList(
  repo: string,
  title: string,
  evidenceIn: unknown,
  diff: DiffEvidence | null,
  fieldName = "evidence",
): { verified: VerifiedEvidence[]; error: null } | { verified: null; error: RejectedFinding } {
  if (!Array.isArray(evidenceIn) || evidenceIn.length === 0) {
    return {
      verified: null,
      error: {
        title,
        reason: `missing_${fieldName}`,
        detail: `At least one ${fieldName} span is required`,
      },
    };
  }

  const repoRoot = resolve(repo);
  const verified: VerifiedEvidence[] = [];

  for (let idx = 0; idx < evidenceIn.length; idx += 1) {
    const ev = evidenceIn[idx];
    if (!isPlainObject(ev)) {
      return {
        verified: null,
        error: { title, reason: "invalid_evidence", detail: `${fieldName}[${idx}] must be an object` },
      };
    }

    const rawFile = ev.file;
    const snippet = ev.snippet;
    if (typeof rawFile !== "string" || !rawFile.trim()) {
      return {
        verified: null,
        error: { title, reason: "missing_evidence_file", detail: `${fieldName}[${idx}].file is empty` },
      };
    }
    if (typeof snippet !== "string" || !snippet.trim()) {
      return {
        verified: null,
        error: { title, reason: "missing_snippet", detail: `${fieldName}[${idx}].snippet is empty` },
      };
    }

    const sideRaw = ev.side ?? "new";
    let normRel: string;
    let fileLines: string[];

    if (diff) {
      if (sideRaw !== "old" && sideRaw !== "new") {
        return { verified: null, error: { title, reason: "invalid_side", detail: "Use old or new" } };
      }
      if (!isRepoPath(rawFile)) {
        return { verified: null, error: { title, reason: "invalid_path", detail: rawFile } };
      }
      normRel = rawFile;
      try {
        fileLines = diff.readLines(sideRaw, normRel);
      } catch {
        return {
          verified: null,
          error: { title, reason: "file_not_found", detail: `${sideRaw}:${normRel}` },
        };
      }
    } else {
      const candidatePath = resolve(repoRoot, toPosix(rawFile));
      if (!isRelativeTo(candidatePath, repoRoot)) {
        return { verified: null, error: { title, reason: "path_outside_repo", detail: rawFile } };
      }
      try {
        normRel = toPosix(relative(repoRoot, candidatePath));
        const rawText = readFileSync(candidatePath, "utf8");
        fileLines = rawText.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n");
        if (rawText === "") fileLines = [];
      } catch {
        return { verified: null, error: { title, reason: "file_not_found", detail: rawFile } };
      }
    }

    const startLine = ev.start_line;
    const endLine = ev.end_line;
    if (
      typeof startLine !== "number" ||
      typeof endLine !== "number" ||
      !Number.isInteger(startLine) ||
      !Number.isInteger(endLine)
    ) {
      return {
        verified: null,
        error: {
          title,
          reason: "invalid_line_numbers",
          detail: `${fieldName}[${idx}] requires integer start_line and end_line`,
        },
      };
    }

    const totalLines = fileLines.length;
    if (startLine < 1 || endLine < startLine || endLine > totalLines) {
      return {
        verified: null,
        error: {
          title,
          reason: "line_out_of_range",
          detail: `${normRel}:${startLine}-${endLine} outside file bounds (1..${totalLines})`,
        },
      };
    }

    const actualSlice = fileLines.slice(startLine - 1, endLine).join("\n");
    const strictLines = Boolean(diff) || endLine > startLine;
    if (!snippetMatches(actualSlice, snippet, strictLines)) {
      const winStart = Math.max(1, startLine - 15);
      const winEnd = Math.min(totalLines, endLine + 15);
      const nearbySlice = fileLines.slice(winStart - 1, winEnd).join("\n");
      const hint = normalizeWs(nearbySlice).includes(normalizeWs(snippet))
        ? ` (snippet found nearby in lines ${winStart}-${winEnd})`
        : "";
      return {
        verified: null,
        error: {
          title,
          reason: "snippet_mismatch",
          detail: `snippet not found in ${normRel}:${startLine}-${endLine}${hint}`,
        },
      };
    }

    const entry: VerifiedEvidence = {
      file: normRel,
      start_line: startLine,
      end_line: endLine,
      symbol: typeof ev.symbol === "string" && ev.symbol ? ev.symbol : null,
      snippet: diff ? actualSlice : snippet.replace(/\s+$/, ""),
    };

    if (diff) {
      const side = sideRaw as DiffSide;
      entry.side = side;
      const changedFile = diff.getFile(side, normRel);
      const ranges = changedFile ? (side === "old" ? changedFile.old_ranges : changedFile.new_ranges) : [];
      const inDiff = ranges.some(([start, end]) => startLine <= end && start <= endLine);
      const anchor = ev.change_kind ?? "line";

      if (anchor === "path" && changedFile?.status === "R") {
        entry.diff_anchor = "path";
      } else if (
        anchor === "mode" &&
        changedFile?.old_path &&
        changedFile.new_path &&
        changedFile.old_mode !== changedFile.new_mode
      ) {
        entry.diff_anchor = "mode";
      } else if (anchor === "line") {
        entry.diff_anchor = inDiff ? "line" : null;
      } else {
        return {
          verified: null,
          error: { title, reason: "invalid_change_kind", detail: normRel },
        };
      }
      entry.in_diff = inDiff;
    }

    verified.push(entry);
  }

  return { verified, error: null };
}

export function verifyDefense(
  repo: string,
  title: string,
  item: Record<string, unknown>,
  diff: DiffEvidence | null,
  required: boolean,
): { defense: VerifiedDefense | null; error: null } | { defense: null; error: RejectedFinding } {
  const rawDefense = item.defense;
  const rawCounter = item.counter_evidence;

  if (rawDefense === undefined && rawCounter === undefined) {
    if (required) {
      return {
        defense: null,
        error: {
          title,
          reason: "missing_counter_evidence",
          detail: "Dismissed finding requires defense.reason and verified counter_evidence.",
        },
      };
    }
    return { defense: null, error: null };
  }

  let defenseObj: Record<string, unknown>;
  if (rawDefense === undefined || rawDefense === null) {
    defenseObj = { counter_evidence: rawCounter };
  } else if (isPlainObject(rawDefense)) {
    defenseObj = { ...rawDefense };
    if (rawCounter !== undefined && !("counter_evidence" in defenseObj)) {
      defenseObj.counter_evidence = rawCounter;
    }
  } else {
    return {
      defense: null,
      error: { title, reason: "invalid_defense", detail: "defense must be a JSON object" },
    };
  }

  const reason = defenseObj.reason;
  if (typeof reason !== "string" || !reason.trim()) {
    return {
      defense: null,
      error: {
        title,
        reason: "missing_defense_reason",
        detail: "defense requires a non-empty reason explaining why the claim is mitigated or uncertain.",
      },
    };
  }

  const counterIn = defenseObj.counter_evidence;
  let verifiedCounter: VerifiedEvidence[] = [];
  if (required || counterIn !== undefined) {
    const checked = verifyEvidenceList(repo, title, counterIn, diff, "counter_evidence");
    if (checked.error) return { defense: null, error: checked.error };
    verifiedCounter = checked.verified;
  }

  const cleaned: VerifiedDefense = {
    reason: reason.trim(),
    counter_evidence: verifiedCounter,
  };
  if (typeof defenseObj.basis === "string" && defenseObj.basis.trim()) {
    cleaned.basis = defenseObj.basis.trim();
  }
  return { defense: cleaned, error: null };
}

export function validateFinding(
  repo: string,
  item: unknown,
  minConfidence: number,
  diff: DiffEvidence | null = null,
  options: { requireDiffAnchor?: boolean; requireDefense?: boolean } = {},
): { finding: VerifiedFinding; error: null } | { finding: null; error: RejectedFinding } {
  const requireDiffAnchor = options.requireDiffAnchor ?? true;
  const requireDefense = options.requireDefense ?? false;

  if (!isPlainObject(item)) {
    return {
      finding: null,
      error: { reason: "invalid_type", detail: "Finding must be a JSON object" },
    };
  }

  const requiredText = ["title", "description", "trigger_path", "suggestion"] as const;
  for (const field of requiredText) {
    const val = item[field];
    if (typeof val !== "string" || !val.trim()) {
      return {
        finding: null,
        error: {
          title: String(item.title ?? ""),
          reason: "missing_field",
          detail: `Missing or empty required field: ${field}`,
        },
      };
    }
  }

  const title = (item.title as string).trim();
  const source = String(item.source || "agent").toLowerCase() as FindingSource;
  if (!VALID_SOURCES.has(source)) {
    return {
      finding: null,
      error: { title, reason: "invalid_source", detail: `Unsupported source: ${source}` },
    };
  }

  const category = String(item.category || "logic").toLowerCase() as FindingCategory;
  if (!VALID_CATEGORIES.has(category)) {
    return {
      finding: null,
      error: { title, reason: "invalid_category", detail: `Unsupported category: ${category}` },
    };
  }

  const severity = String(item.severity || "").toLowerCase() as FindingSeverity;
  if (!VALID_SEVERITIES.has(severity)) {
    return {
      finding: null,
      error: { title, reason: "invalid_severity", detail: `Unsupported severity: ${severity}` },
    };
  }

  const rawConf = item.confidence ?? 0.0;
  const confidence = typeof rawConf === "boolean" ? Number.NaN : Number(rawConf);
  if (!Number.isFinite(confidence)) {
    return {
      finding: null,
      error: { title, reason: "invalid_confidence", detail: "confidence must be numeric" },
    };
  }
  if (confidence < 0.0 || confidence > 1.0) {
    return {
      finding: null,
      error: {
        title,
        reason: "invalid_confidence",
        detail: `confidence out of [0,1]: ${confidence}`,
      },
    };
  }
  if (confidence < minConfidence && !requireDefense) {
    return {
      finding: null,
      error: {
        title,
        reason: "below_min_confidence",
        detail: `confidence ${confidence.toFixed(2)} < min ${minConfidence.toFixed(2)}`,
      },
    };
  }

  const evChecked = verifyEvidenceList(repo, title, item.evidence, diff, "evidence");
  if (evChecked.error) return { finding: null, error: evChecked.error };
  const verifiedEvidence = evChecked.verified;

  const defChecked = verifyDefense(repo, title, item, diff, requireDefense);
  if (defChecked.error) return { finding: null, error: defChecked.error };

  const cleaned: VerifiedFinding = {
    source,
    category,
    severity,
    confidence: Math.round(confidence * 1000) / 1000,
    rule_id: typeof item.rule_id === "string" && item.rule_id ? item.rule_id : null,
    title,
    description: (item.description as string).trim(),
    trigger_path: (item.trigger_path as string).trim(),
    evidence: verifiedEvidence,
    suggestion: (item.suggestion as string).trim(),
    patch_hint: typeof item.patch_hint === "string" && item.patch_hint ? item.patch_hint : null,
    fingerprint: "",
  };

  if (defChecked.defense !== null) {
    cleaned.defense = defChecked.defense;
  }
  if (typeof item.open_question === "string" && item.open_question.trim()) {
    cleaned.open_question = item.open_question.trim();
  }

  if (diff) {
    const reason = item.change_reason;
    if (requireDiffAnchor) {
      if (typeof reason !== "string" || !reason.trim()) {
        return {
          finding: null,
          error: {
            title,
            reason: "missing_change_reason",
            detail: "Explain how the change introduced the issue.",
          },
        };
      }
      if (!verifiedEvidence.some((ev) => Boolean(ev.diff_anchor))) {
        return {
          finding: null,
          error: {
            title,
            reason: "missing_changed_evidence",
            detail:
              "Include verified evidence of the line, rename, or mode change that causes the issue.",
          },
        };
      }
    }
    if (typeof reason === "string" && reason.trim()) {
      cleaned.change_reason = reason.trim();
    }
    cleaned.diff_scope = verifiedEvidence[0]?.diff_anchor ? "changed" : "related";
  }

  cleaned.fingerprint = computeFingerprint(cleaned);
  return { finding: cleaned, error: null };
}

function scoreTuple(f: VerifiedFinding): [number, number, number] {
  return [SEVERITY_RANK[f.severity], -f.confidence, -f.evidence.length];
}

function compareTuples(a: [number, number, number], b: [number, number, number]): number {
  for (let i = 0; i < 3; i += 1) {
    if (a[i]! !== b[i]!) return a[i]! - b[i]!;
  }
  return 0;
}

export function dedupFindings(
  findings: readonly VerifiedFinding[],
): { deduped: VerifiedFinding[]; duplicates: number } {
  const bestByKey = new Map<string, VerifiedFinding>();
  let duplicates = 0;

  for (const f of findings) {
    const primary = f.evidence[0]!;
    const key = [
      f.fingerprint,
      primary.side ?? "",
      primary.file,
      primary.start_line,
      primary.end_line,
    ].join("\0");
    const prev = bestByKey.get(key);
    if (!prev) {
      bestByKey.set(key, f);
      continue;
    }
    duplicates += 1;
    if (compareTuples(scoreTuple(f), scoreTuple(prev)) < 0) {
      bestByKey.set(key, f);
    }
  }
  return { deduped: [...bestByKey.values()], duplicates };
}

export function sortFindings(findings: VerifiedFinding[]): void {
  findings.sort((a, b) => {
    const rankDiff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (rankDiff !== 0) return rankDiff;
    if (a.confidence !== b.confidence) return b.confidence - a.confidence;
    const pa = a.evidence[0]!;
    const pb = b.evidence[0]!;
    if (pa.file !== pb.file) return pa.file < pb.file ? -1 : 1;
    return pa.start_line - pb.start_line;
  });
}

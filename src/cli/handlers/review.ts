import { resolve } from "node:path";
import {
  VALID_REPORT_FORMATS,
  extractFilePatch,
  finalizeReview,
  isExistingDirectory,
  prepareReview,
  type ReportFormat,
} from "../../runtime/review/index.js";
import { CliError } from "../../utils/errors.js";

export interface ReviewPrepareCommandOptions {
  readonly repo?: string;
  readonly mode?: string;
  readonly base?: string;
  readonly head?: string;
  readonly exactBase?: boolean;
  readonly scope?: string[];
  readonly maxFiles?: string;
  readonly maxFileBytes?: string;
  readonly limit?: string;
  readonly includeDepth?: string;
  readonly compileCommands?: string[];
  readonly sarif?: string[];
  readonly stripPrefix?: string[];
  readonly runStatic?: boolean;
  readonly semgrepConfig?: string;
  readonly toolTimeout?: string;
  readonly outDir?: string;
}

export interface ReviewFinalizeCommandOptions {
  readonly repo?: string;
  readonly dir?: string;
  readonly input?: string;
  readonly diffContext?: string;
  readonly static?: string;
  readonly minConfidence?: string;
  readonly startSha?: string;
  readonly formats?: string;
}

export interface ReviewExtractPatchCommandOptions {
  readonly repo?: string;
  readonly base?: string;
  readonly head?: string;
  readonly exactBase?: boolean;
  readonly path?: string;
  readonly oldPath?: string;
  readonly offset?: string;
  readonly maxBytes?: string;
}

function invalidArg(message: string, hint: string): never {
  throw new CliError("REVIEW_INVALID_ARGUMENTS", message, {
    hint,
    exitCode: 2,
  });
}

function parsePositiveInt(raw: string | undefined, fallback: number, flag: string): number {
  if (raw === undefined) return fallback;
  if (!/^\d+$/.test(raw.trim())) {
    invalidArg(`${flag} must be a positive integer.`, `Pass a positive integer to ${flag}.`);
  }
  const value = Number.parseInt(raw.trim(), 10);
  if (!Number.isSafeInteger(value) || value < 1) {
    invalidArg(`${flag} must be a positive integer.`, `Pass an integer >= 1 to ${flag}.`);
  }
  return value;
}

function parseNonNegativeInt(raw: string | undefined, fallback: number, flag: string): number {
  if (raw === undefined) return fallback;
  if (!/^\d+$/.test(raw.trim())) {
    invalidArg(`${flag} must be a non-negative integer.`, `Pass an integer >= 0 to ${flag}.`);
  }
  const value = Number.parseInt(raw.trim(), 10);
  if (!Number.isSafeInteger(value) || value < 0) {
    invalidArg(`${flag} must be a non-negative integer.`, `Pass an integer >= 0 to ${flag}.`);
  }
  return value;
}

function parseMinConfidence(raw: string | undefined): number {
  if (raw === undefined) return 0.6;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    invalidArg(
      "--min-confidence must be between 0 and 1.",
      "Provide a numeric threshold in [0, 1], such as 0.6.",
    );
  }
  return value;
}

function parseFormats(raw: string | undefined): ReportFormat[] {
  if (raw === undefined) return [...VALID_REPORT_FORMATS];
  const parts = raw
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) {
    invalidArg(
      "--formats must not be empty.",
      `Choose from: ${VALID_REPORT_FORMATS.join(", ")}.`,
    );
  }
  const unique: ReportFormat[] = [];
  for (const item of parts) {
    if (!(VALID_REPORT_FORMATS as readonly string[]).includes(item)) {
      invalidArg(
        `Unsupported report format: ${item}.`,
        `Choose comma-separated values from: ${VALID_REPORT_FORMATS.join(", ")}.`,
      );
    }
    const fmt = item as ReportFormat;
    if (!unique.includes(fmt)) unique.push(fmt);
  }
  return unique;
}

function assertRepoDir(rawRepo: string | undefined): string {
  const repoPath = resolve(rawRepo ?? ".");
  if (!isExistingDirectory(repoPath)) {
    throw new CliError(
      "REVIEW_REPO_NOT_FOUND",
      `Repository directory not found: ${repoPath}`,
      {
        hint: "Pass an existing local Git repository directory with --repo.",
        exitCode: 2,
      },
    );
  }
  return repoPath;
}

function mapReviewError(error: unknown, defaultCode: string, hint: string): never {
  if (error instanceof CliError) throw error;
  const message = error instanceof Error ? error.message : String(error);
  const code =
    /diff_id|pinned commits|Candidates must match/i.test(message)
      ? "REVIEW_DIFF_MISMATCH"
      : defaultCode;
  throw new CliError(code, message, {
    hint,
    exitCode: 2,
  });
}

export async function handleReviewPrepare(options: ReviewPrepareCommandOptions) {
  const repo = assertRepoDir(options.repo);
  const mode = options.mode ?? "diff";
  if (mode !== "diff" && mode !== "full") {
    invalidArg(
      `Unsupported mode: ${mode}.`,
      'Use "--mode diff" (default) or "--mode full".',
    );
  }
  if (mode === "diff" && !options.base) {
    invalidArg(
      "--base is required in diff mode.",
      'Supply the MR diff base commit/ref with --base, or use "--mode full".',
    );
  }

  const maxFiles = parsePositiveInt(options.maxFiles, 3000, "--max-files");
  const maxFileBytes = parsePositiveInt(options.maxFileBytes, 512_000, "--max-file-bytes");
  const limit = parsePositiveInt(options.limit, 30, "--limit");
  const includeDepth = parsePositiveInt(options.includeDepth, 3, "--include-depth");
  const timeoutSeconds = parsePositiveInt(options.toolTimeout, 60, "--tool-timeout");
  const outDir = options.outDir ?? ".review";

  try {
    return prepareReview(repo, outDir, {
      mode,
      base: options.base,
      head: options.head ?? "HEAD",
      exactBase: options.exactBase === true,
      scopes: options.scope ?? [],
      maxFiles,
      maxFileBytes,
      limit,
      includeDepth,
      compileCommands: options.compileCommands ?? [],
      sarifReports: options.sarif ?? [],
      stripPrefixes: options.stripPrefix ?? [],
      runStaticAnalyzers: options.runStatic === true,
      semgrepConfig: options.semgrepConfig,
      timeoutSeconds,
    });
  } catch (error) {
    mapReviewError(
      error,
      "REVIEW_PREPARE_FAILED",
      "Verify --repo, --base/--head commits, and any --sarif or --compile-commands paths, then retry.",
    );
  }
}

export async function handleReviewFinalize(options: ReviewFinalizeCommandOptions) {
  const repo = assertRepoDir(options.repo);
  const minConfidence = parseMinConfidence(options.minConfidence);
  const formats = parseFormats(options.formats);
  const outDir = options.dir ?? ".review";

  try {
    return finalizeReview(repo, outDir, {
      candidatesPath: options.input,
      diffContextPath: options.diffContext,
      staticPath: options.static,
      minConfidence,
      formats,
      startSha: options.startSha,
    });
  } catch (error) {
    mapReviewError(
      error,
      "REVIEW_FINALIZE_FAILED",
      "Check candidates.json against diff.json and re-run review prepare if the MR commits changed.",
    );
  }
}

export async function handleReviewExtractPatch(options: ReviewExtractPatchCommandOptions) {
  const repo = assertRepoDir(options.repo);
  if (!options.base) {
    invalidArg("--base is required.", "Supply the comparison base commit/ref with --base.");
  }
  if (!options.path) {
    invalidArg("--path is required.", "Supply the target repository file path with --path.");
  }
  const offset = parseNonNegativeInt(options.offset, 0, "--offset");
  const maxBytes = parsePositiveInt(options.maxBytes, 65536, "--max-bytes");

  try {
    return extractFilePatch(repo, options.base, options.head ?? "HEAD", options.path, {
      oldPath: options.oldPath,
      exactBase: options.exactBase === true,
      offset,
      maxBytes,
    });
  } catch (error) {
    mapReviewError(
      error,
      "REVIEW_EXTRACT_PATCH_FAILED",
      "Verify --repo, --base/--head commits, and --path, then retry.",
    );
  }
}

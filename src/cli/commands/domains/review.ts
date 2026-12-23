import type { Command } from "commander";
import { attachCommandAction } from "../execute.js";
import { setCommandMetadata } from "../metadata.js";

function collectOption(value: string, previous: string[]): string[] {
  return [...previous, value];
}

export function registerDomain(program: Command): void {
  const review = program
    .command("review")
    .description("Prepare, verify, and render evidence-backed code reviews.");

  const prepare = review
    .command("prepare")
    .description(
      "Collect diff or repository map, native context, standards, static hints, and candidate template.",
    )
    .option("--repo <path>", "Target Git repository path.", ".")
    .option("--mode <mode>", "Review mode: diff or full.", "diff")
    .option("--base <ref>", "MR target ref or comparison base (required in diff mode).")
    .option("--head <ref>", "MR source ref or commit.", "HEAD")
    .option("--exact-base", "Use --base directly instead of merge base with --head.")
    .option(
      "--scope <path>",
      "Restrict full-mode map and standards discovery to relative path(s) (repeatable).",
      collectOption,
      [],
    )
    .option("--max-files <count>", "Maximum files to scan in full mode.", "3000")
    .option("--max-file-bytes <bytes>", "Maximum file size to parse in full mode.", "512000")
    .option("--limit <count>", "Inventory limit for native project context.", "30")
    .option("--include-depth <depth>", "Transitive header include depth.", "3")
    .option(
      "--compile-commands <path>",
      "External compile_commands.json artifact for MR head (repeatable).",
      collectOption,
      [],
    )
    .option(
      "--sarif <path>",
      "Existing SARIF 2.1.0 report to import (repeatable).",
      collectOption,
      [],
    )
    .option(
      "--strip-prefix <prefix>",
      "CI runner workspace prefix to strip from SARIF URIs (repeatable).",
      collectOption,
      [],
    )
    .option("--run-static", "Run installed local read-only static analyzers.")
    .option("--semgrep-config <path>", "Explicit local Semgrep config path.")
    .option("--tool-timeout <seconds>", "Per-analyzer timeout in seconds.", "60")
    .option("--out-dir <path>", "Review workspace output directory.", ".review");

  setCommandMetadata(prepare, {
    name: "review prepare",
    access: "local",
  });
  attachCommandAction(prepare, async () => {
    const handler = await import("../../handlers/review.js");
    return handler.handleReviewPrepare(prepare.opts());
  });

  const finalize = review
    .command("finalize")
    .description(
      "Verify candidates against pinned commits and render Markdown, SARIF, and GitLab comments.",
    )
    .option("--repo <path>", "Target Git repository path.", ".")
    .option("--dir <path>", "Review workspace directory.", ".review")
    .option("--input <path>", "Candidates JSON path (default: <dir>/candidates.json).")
    .option("--diff-context <path>", "Diff context JSON path (default: auto-detect <dir>/diff.json).")
    .option("--static <path>", "Static analysis JSON path (default: auto-detect <dir>/static.json).")
    .option("--min-confidence <threshold>", "Minimum confidence threshold in [0, 1].", "0.6")
    .option("--start-sha <sha>", "Optional GitLab diff_refs.start_sha override.")
    .option(
      "--formats <list>",
      "Comma-separated output formats (markdown,sarif,gitlab-comments).",
      "markdown,sarif,gitlab-comments",
    );

  setCommandMetadata(finalize, {
    name: "review finalize",
    access: "local",
  });
  attachCommandAction(finalize, async () => {
    const handler = await import("../../handlers/review.js");
    return handler.handleReviewFinalize(finalize.opts());
  });

  const extractPatch = review
    .command("extract-patch")
    .description("Extract a UTF-8 safe byte chunk of a single file patch (for patch_too_large files).")
    .option("--repo <path>", "Target Git repository path.", ".")
    .option("--base <ref>", "MR target ref or comparison base.")
    .option("--head <ref>", "MR source ref or commit.", "HEAD")
    .option("--exact-base", "Use --base directly instead of merge base with --head.")
    .option("--path <file>", "Target repository-relative file path.")
    .option("--old-path <file>", "Optional old path when the file was renamed.")
    .option("--offset <bytes>", "Byte offset into the patch.", "0")
    .option("--max-bytes <bytes>", "Maximum bytes to return.", "65536");

  setCommandMetadata(extractPatch, {
    name: "review extract-patch",
    access: "read",
  });
  attachCommandAction(extractPatch, async () => {
    const handler = await import("../../handlers/review.js");
    return handler.handleReviewExtractPatch(extractPatch.opts());
  });
}

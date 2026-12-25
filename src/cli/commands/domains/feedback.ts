import type { Command } from "commander";
import { attachCommandAction, attachWriteCommandAction } from "../execute.js";
import { setCommandMetadata } from "../metadata.js";

export function registerDomain(program: Command): void {
  const feedback = program
    .command("feedback")
    .description(
      "Record and report sanitized CLI or Skill optimization suggestions after agent sessions.",
    );

  const list = feedback
    .command("list")
    .description("List locally recorded CLI and Skill optimization suggestions.")
    .option("--limit <n>", "Maximum number of recent records to return (1-200).", "20")
    .option(
      "--status <status>",
      "Filter by delivery status: all, pending, uploaded, or local.",
      "all",
    )
    .option("--target-type <type>", "Filter by target type: cli or skill.");
  setCommandMetadata(list, { name: "feedback list", access: "read" });
  attachCommandAction(list, async () => {
    const handler = await import("../../handlers/feedback.js");
    return handler.handleFeedbackList(list.opts());
  });

  const submit = feedback
    .command("submit")
    .description(
      "Preview or submit a sanitized CLI/Skill optimization suggestion (uploads when a receiver is configured).",
    )
    .option("--target-type <type>", "Target type: cli or skill.")
    .option(
      "--target <name>",
      "Target CLI command/domain or Skill name (e.g. ppt build, code-review).",
    )
    .option(
      "--category <category>",
      "Friction category: repeated_retries, too_many_roundtrips, skill_ambiguity, output_bloat, missing_capability, slow_execution, or other.",
    )
    .option("--severity <level>", "Impact severity: low, medium, or high (default: medium).")
    .option("--summary <text>", "Concise sanitized friction observation (4-240 chars).")
    .option(
      "--suggestion <text>",
      "Actionable improvement suggestion for CLI/Skill maintainers (4-800 chars).",
    )
    .option(
      "--commands <csv>",
      "Optional comma-separated related CLI command names (no arguments or paths).",
    )
    .option("--retries <n>", "Optional retry count observed during the task (0-99).")
    .option(
      "--error-codes <csv>",
      "Optional comma-separated structured CLI error codes encountered.",
    )
    .option(
      "--endpoint <url>",
      "HTTPS or internal HTTP /v1/feedback (or /v1/usage) URL override.",
    )
    .option(
      "--local-only",
      "Save locally to ~/.engineer-cli/feedback.json without uploading.",
    )
    .option(
      "--stdin",
      "Read a JSON payload object from stdin (CLI flags override stdin fields).",
    );
  setCommandMetadata(submit, {
    name: "feedback submit",
    access: "write",
    writePolicy: "confirm",
  });
  attachWriteCommandAction(submit, async () => {
    const handler = await import("../../handlers/feedback.js");
    return handler.handleFeedbackSubmit(submit.opts());
  });

  const sync = feedback
    .command("sync")
    .description("Upload locally queued feedback suggestions to the configured receiver.")
    .option(
      "--endpoint <url>",
      "HTTPS or internal HTTP /v1/feedback (or /v1/usage) URL override.",
    )
    .option(
      "--include-local",
      "Also upload entries originally saved as local_only.",
    );
  setCommandMetadata(sync, {
    name: "feedback sync",
    access: "write",
    writePolicy: "confirm",
  });
  attachWriteCommandAction(sync, async () => {
    const handler = await import("../../handlers/feedback.js");
    return handler.handleFeedbackSync(sync.opts());
  });

  const remove = feedback
    .command("remove")
    .description("Remove a local feedback record by ID.")
    .argument("<id>", "Feedback ID from feedback list.");
  setCommandMetadata(remove, {
    name: "feedback remove",
    access: "write",
    writePolicy: "confirm",
  });
  attachWriteCommandAction(remove, async () => {
    const handler = await import("../../handlers/feedback.js");
    return handler.handleFeedbackRemove(remove.args[0]!);
  });
}

import type { Command } from "commander";
import { presentError, presentSuccess } from "../../presenters/index.js";
import { toCliError } from "../../utils/errors.js";
import {
  executeWrite,
  type WriteOperation,
} from "../../utils/safety/write.js";
import type { CliContext } from "../context.js";
import { getCliContext } from "../context-store.js";
import { getCommandMetadata } from "./metadata.js";

function isWriteExecution(value: unknown): value is {
  kind: "write-execution";
  status: "preview" | "success";
  data: unknown;
} {
  if (value === null || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return (
    candidate.kind === "write-execution" &&
    (candidate.status === "preview" || candidate.status === "success") &&
    "data" in candidate
  );
}

function attachAction<TArgs extends readonly unknown[]>(
  command: Command,
  handler: (context: CliContext, ...args: TArgs) => Promise<unknown>,
): void {
  command.action(async (...args: unknown[]) => {
    const actionCommand = args.at(-1) as Command;
    const context = getCliContext(actionCommand);
    const actionArgs = args.slice(0, -1) as unknown as TArgs;

    let complete: Awaited<ReturnType<typeof import("../../runtime/maintenance.js").start>> | undefined;
    let outcome: "preview" | "success" | "error" = "error";
    let effect: "changed" | "unchanged" | "na" = "na";
    let update;
    try {
      const preview = getCommandMetadata(actionCommand).access === "write" && !context.yes;
      if (!context.dryRun && !preview && !/^(system|skills) /.test(context.command)) {
        const { checkRateLimit } = await import("../../runtime/rate-limit.js");
        await checkRateLimit(context.command);
      }
      complete = context.dryRun || process.env.CI || context.command.startsWith("system auto-update ")
        || context.command.startsWith("system telemetry ") ? undefined
        : await import("../../runtime/maintenance.js").then(m => m.start(context)).catch(() => undefined);
      const result = await handler(context, ...actionArgs);
      if (isWriteExecution(result)) {
        presentSuccess(result.data, context, result.status);
        outcome = result.status;
        if (context.command === "system update") update = result.data as { updated?: boolean; latestVersion?: string; updateAvailable?: boolean };
        if (context.command === "skills install" && outcome === "success")
          effect = (result.data as { installed: string[] }).installed.length ? "changed" : "unchanged";
      } else {
        presentSuccess(result, context);
        outcome = "success";
      }
    } catch (error) {
      presentError(error, context);
      process.exitCode = toCliError(error).exitCode;
    } finally {
      await complete?.(outcome, effect, update).catch(() => {});
    }
  });
}

export function attachCommandAction<TArgs extends readonly unknown[]>(
  command: Command,
  handler: (context: CliContext, ...args: TArgs) => Promise<unknown>,
): void {
  const metadata = getCommandMetadata(command);
  if (metadata.access === "write") {
    throw new Error(
`Write command ${metadata.name} must use attachWriteCommandAction.`,
    );
  }

  attachAction(command, handler);
}

/**
 * Write handlers return a preview/commit pair. The shared wrapper reads the
 * command's declared policy and decides whether commit is allowed.
 */
export function attachWriteCommandAction<TPreview, TResult>(
  command: Command,
  handler: (context: CliContext) => Promise<WriteOperation<TPreview, TResult>>,
): void {
  const metadata = getCommandMetadata(command);
  if (metadata.access !== "write") {
    throw new Error(
`Command ${metadata.name} must declare access: "write".`,
    );
  }

  attachAction(command, async (context) => {
    const operation = await handler(context);
    return executeWrite(
      context,
      operation,
      metadata.writePolicy ?? "confirm",
    );
  });
}

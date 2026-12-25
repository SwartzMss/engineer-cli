import {
  listFeedback,
  removeFeedback,
  submitFeedback,
  syncFeedback,
  type SubmitFeedbackInput,
} from "../../runtime/feedback.js";
import { CliError } from "../../utils/errors.js";

export interface FeedbackSubmitCliOptions {
  readonly targetType?: string;
  readonly target?: string;
  readonly category?: string;
  readonly severity?: string;
  readonly summary?: string;
  readonly suggestion?: string;
  readonly commands?: string;
  readonly retries?: string;
  readonly errorCodes?: string;
  readonly endpoint?: string;
  readonly localOnly?: boolean;
  readonly stdin?: boolean;
}

function splitCsv(value?: string): string[] | undefined {
  if (!value) return undefined;
  const parts = value
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts : undefined;
}

function parseRetries(value: unknown): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const parsed = typeof value === "number" ? value : Number(String(value).trim());
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 99) {
    throw new CliError(
      "INVALID_ARGUMENTS",
      "--retries must be an integer between 0 and 99.",
      { exitCode: 2 },
    );
  }
  return parsed;
}

function asStringArray(value: unknown): string[] | undefined {
  if (Array.isArray(value)) {
    const items = value
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim())
      .filter(Boolean);
    return items.length > 0 ? items : undefined;
  }
  if (typeof value === "string") return splitCsv(value);
  return undefined;
}

async function readStdinJson(): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) {
    throw new CliError(
      "INVALID_ARGUMENTS",
      "Expected a JSON object on stdin when --stdin is specified.",
      { exitCode: 2 },
    );
  }
  try {
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("not an object");
    }
    return parsed as Record<string, unknown>;
  } catch {
    throw new CliError(
      "INVALID_ARGUMENTS",
      "Invalid JSON payload on stdin.",
      { exitCode: 2, hint: "Pass a single JSON object containing targetType, target, category, summary, and suggestion." },
    );
  }
}

export async function handleFeedbackList(options: {
  limit?: string;
  status?: string;
  targetType?: string;
}) {
  let limit: number | undefined;
  if (options.limit !== undefined) {
    const parsed = Number(options.limit);
    if (!Number.isInteger(parsed)) {
      throw new CliError("INVALID_ARGUMENTS", "--limit must be an integer.", {
        exitCode: 2,
      });
    }
    limit = parsed;
  }
  return listFeedback({
    ...(limit !== undefined ? { limit } : {}),
    ...(options.status ? { status: options.status } : {}),
    ...(options.targetType ? { targetType: options.targetType } : {}),
  });
}

export async function handleFeedbackSubmit(options: FeedbackSubmitCliOptions) {
  const fromStdin = options.stdin ? await readStdinJson() : {};
  const str = (cliVal: string | undefined, ...keys: string[]) => {
    if (cliVal !== undefined) return cliVal;
    for (const key of keys) {
      const value = fromStdin[key];
      if (typeof value === "string") return value;
    }
    return undefined;
  };

  const targetType = str(options.targetType, "targetType", "target_type");
  const target = str(options.target, "target");
  const category = str(options.category, "category");
  const severity = str(options.severity, "severity");
  const summary = str(options.summary, "summary");
  const suggestion = str(options.suggestion, "suggestion");
  const endpoint = str(options.endpoint, "endpoint");
  const commands = splitCsv(options.commands) ?? asStringArray(fromStdin.commands);
  const errorCodes =
    splitCsv(options.errorCodes) ??
    asStringArray(fromStdin.errorCodes ?? fromStdin.error_codes);
  const retries = parseRetries(
    options.retries !== undefined ? options.retries : fromStdin.retries,
  );
  const localOnly =
    options.localOnly === true ||
    fromStdin.localOnly === true ||
    fromStdin.local_only === true;

  const input: SubmitFeedbackInput = {
    ...(targetType !== undefined ? { targetType } : {}),
    ...(target !== undefined ? { target } : {}),
    ...(category !== undefined ? { category } : {}),
    ...(severity !== undefined ? { severity } : {}),
    ...(summary !== undefined ? { summary } : {}),
    ...(suggestion !== undefined ? { suggestion } : {}),
    ...(commands !== undefined ? { commands } : {}),
    ...(retries !== undefined ? { retries } : {}),
    ...(errorCodes !== undefined ? { errorCodes } : {}),
    ...(endpoint !== undefined ? { endpoint } : {}),
    ...(localOnly ? { localOnly: true } : {}),
  };

  return {
    preview: () => submitFeedback(input, false),
    commit: () => submitFeedback(input, true),
  };
}

export function handleFeedbackSync(options: {
  endpoint?: string;
  includeLocal?: boolean;
}) {
  const normalized = {
    ...(options.endpoint ? { endpoint: options.endpoint } : {}),
    ...(options.includeLocal ? { includeLocal: true } : {}),
  };
  return {
    preview: () => syncFeedback(normalized, false),
    commit: () => syncFeedback(normalized, true),
  };
}

export function handleFeedbackRemove(id: string) {
  return {
    preview: () => removeFeedback(id, false),
    commit: () => removeFeedback(id, true),
  };
}

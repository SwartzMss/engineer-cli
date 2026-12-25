import { randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { join } from "node:path";
import { feedbackUrl } from "../api/endpoint.js";
import {
  deliverFeedback,
  detectSensitiveContent,
  feedbackCategories,
  feedbackItem,
  feedbackSeverities,
  feedbackTargetTypes,
  type FeedbackCategory,
  type FeedbackItem,
  type FeedbackSeverity,
  type FeedbackTargetType,
} from "../api/feedback.js";
import { authorize } from "../api/usage.js";
import { CliError } from "../utils/errors.js";
import { day, directory, locked, read, replace } from "./local-state.js";
import {
  activeCredential,
  configuredEndpoint,
  markCredentialRejected,
} from "./telemetry.js";

const storePath = join(directory, "feedback.json");
const authPath = join(directory, "feedback-auth.json");
const maxStoredEntries = 200;
const version: string = createRequire(import.meta.url)(
  "../../package.json",
).version;

const platform: FeedbackItem["platform"] =
  process.platform === "win32" ||
  process.platform === "linux" ||
  process.platform === "darwin"
    ? process.platform
    : "other";

export type FeedbackDeliveryStatus =
  | "uploaded"
  | "local_only"
  | "pending_upload";

export interface StoredFeedback {
  id: string;
  day: string;
  createdAt: string;
  version: string;
  platform: FeedbackItem["platform"];
  targetType: FeedbackTargetType;
  target: string;
  category: FeedbackCategory;
  severity: FeedbackSeverity;
  summary: string;
  suggestion: string;
  commands?: string[];
  retries?: number;
  errorCodes?: string[];
  delivery: FeedbackDeliveryStatus;
  endpoint?: string;
  uploadedAt?: string;
}

export interface SubmitFeedbackInput {
  targetType?: string;
  target?: string;
  category?: string;
  severity?: string;
  summary?: string;
  suggestion?: string;
  commands?: string[];
  retries?: number;
  errorCodes?: string[];
  endpoint?: string;
  localOnly?: boolean;
}

interface StandaloneAuth {
  id: string;
  nonce?: string;
  token?: string;
  recovery?: string;
  expires?: number;
  installation?: number;
  state: "pending" | "registered" | "revoked" | "rejected";
}

function isoDay(ms = Date.now()) {
  return new Date(ms).toISOString().slice(0, 10);
}

function isStoredFeedback(value: unknown): value is StoredFeedback {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.id === "string" &&
    typeof row.day === "string" &&
    typeof row.createdAt === "string" &&
    typeof row.version === "string" &&
    typeof row.platform === "string" &&
    typeof row.targetType === "string" &&
    typeof row.target === "string" &&
    typeof row.category === "string" &&
    typeof row.severity === "string" &&
    typeof row.summary === "string" &&
    typeof row.suggestion === "string" &&
    (row.delivery === "uploaded" ||
      row.delivery === "local_only" ||
      row.delivery === "pending_upload")
  );
}

async function readStore(): Promise<StoredFeedback[]> {
  const bytes = await read(storePath);
  if (!bytes) return [];
  try {
    const parsed: unknown = JSON.parse(bytes.toString("utf8"));
    if (Array.isArray(parsed) && parsed.every(isStoredFeedback)) {
      return parsed;
    }
  } catch {
    // Report malformed JSON and invalid shape through the same contract.
  }
  throw new CliError(
    "FEEDBACK_INVALID_FILE",
    "Invalid local feedback store: " + storePath,
    {
      hint: "Repair or remove the malformed JSON file before retrying.",
    },
  );
}

async function writeStore(entries: StoredFeedback[]) {
  const trimmed = entries.slice(0, maxStoredEntries);
  await replace(storePath, JSON.stringify(trimmed, null, 2) + "\n");
}

async function readAuthMap(): Promise<Record<string, StandaloneAuth>> {
  const bytes = await read(authPath);
  if (!bytes) return {};
  try {
    const parsed: unknown = JSON.parse(bytes.toString("utf8"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, StandaloneAuth>;
    }
  } catch {
    // Treat unreadable standalone auth as empty; next registration recreates it.
  }
  return {};
}

async function authenticateStandalone(
  target: string,
  forceRecovery = false,
): Promise<{ environmentId: string; token: string } | undefined> {
  const origin = new URL(target).origin;
  const current = await locked(authPath, async () => {
    const map = await readAuthMap();
    const existing = map[origin];
    if (existing) return existing;
    const fresh: StandaloneAuth = {
      id: randomUUID(),
      nonce: randomBytes(32).toString("base64url"),
      state: "pending",
    };
    map[origin] = fresh;
    await replace(authPath, JSON.stringify(map, null, 2) + "\n");
    return fresh;
  });

  if (current.state === "revoked" || current.state === "rejected") return;
  if (
    !forceRecovery &&
    current.token &&
    current.recovery &&
    Number(current.expires ?? 0) > Date.now() + 14 * day
  ) {
    return { environmentId: current.id, token: current.token };
  }

  const recover = Boolean(
    current.recovery &&
    (forceRecovery ||
      !current.token ||
      Number(current.expires ?? 0) <= Date.now()),
  );
  const request = (recovering: boolean) =>
    authorize(
      target,
      current.id,
      current.nonce ?? randomBytes(32).toString("base64url"),
      recovering ? current.recovery : current.token,
      recovering,
    ).catch(() => "pending" as const);

  let result = await request(recover);
  if (!recover && result === "rejected" && current.recovery) {
    result = await request(true);
  }

  return locked(authPath, async () => {
    const map = await readAuthMap();
    const saved = map[origin];
    if (!saved || saved.id !== current.id) return;
    if (typeof result === "string") {
      if (result === "revoked" || result === "rejected") {
        map[origin] = { id: saved.id, state: result };
        await replace(authPath, JSON.stringify(map, null, 2) + "\n");
      }
      return;
    }
    const next: StandaloneAuth = {
      id: saved.id,
      token: result.token,
      expires: result.expires,
      installation: result.installation,
      state: "registered",
      ...(result.recovery ?? saved.recovery
        ? { recovery: result.recovery ?? saved.recovery }
        : {}),
    };
    map[origin] = next;
    await replace(authPath, JSON.stringify(map, null, 2) + "\n");
    return { environmentId: saved.id, token: result.token };
  });
}

async function resolveEndpoint(
  explicit?: string,
  required = false,
): Promise<string | null> {
  const envEndpoint =
    process.env.ENGINEER_CLI_FEEDBACK_ENDPOINT?.trim() ||
    process.env.ENGINEER_CLI_TELEMETRY_ENDPOINT?.trim() ||
    undefined;
  const savedTelemetry = await configuredEndpoint();
  const candidate = explicit ?? envEndpoint ?? savedTelemetry;

  if (explicit === undefined && !candidate) {
    if (required) {
      throw new CliError(
        "FEEDBACK_ENDPOINT_INVALID",
        "Missing feedback receiver endpoint.",
        {
          exitCode: 2,
          hint: "Pass --endpoint, set ENGINEER_CLI_FEEDBACK_ENDPOINT / ENGINEER_CLI_TELEMETRY_ENDPOINT, or enable telemetry first.",
        },
      );
    }
    return null;
  }

  try {
    const trusted = envEndpoint ?? savedTelemetry;
    return feedbackUrl(candidate ?? "", trusted);
  } catch {
    throw new CliError(
      "FEEDBACK_ENDPOINT_INVALID",
      "Invalid feedback receiver endpoint.",
      {
        exitCode: 2,
        hint: "Use an HTTPS or trusted internal HTTP address ending in /v1/feedback or /v1/usage.",
      },
    );
  }
}

function toWireItem(entry: StoredFeedback): FeedbackItem {
  return feedbackItem.parse({
    feedback_id: entry.id,
    day: entry.day,
    version: entry.version,
    platform: entry.platform,
    target_type: entry.targetType,
    target: entry.target,
    category: entry.category,
    severity: entry.severity,
    summary: entry.summary,
    suggestion: entry.suggestion,
    ...(entry.commands?.length ? { commands: entry.commands } : {}),
    ...(entry.retries !== undefined ? { retries: entry.retries } : {}),
    ...(entry.errorCodes?.length ? { error_codes: entry.errorCodes } : {}),
  });
}

async function sendBatch(
  endpoint: string,
  entries: StoredFeedback[],
): Promise<{ ok: boolean; error?: string }> {
  const origin = new URL(endpoint).origin;
  const telemetryAuth = await activeCredential(origin);
  const usingTelemetry = Boolean(telemetryAuth);
  const auth = telemetryAuth ?? (await authenticateStandalone(endpoint));
  if (!auth) {
    return { ok: false, error: "Could not register or authenticate with receiver." };
  }

  const sendWith = async (cred: { environmentId: string; token: string }) =>
    deliverFeedback(
      endpoint,
      {
        schema: 1,
        environment_id: cred.environmentId,
        items: entries.map(toWireItem),
      },
      cred.token,
    );

  let status = 0;
  try {
    status = await sendWith(auth);
    if (status === 401) {
      const recovered = usingTelemetry
        ? await activeCredential(origin, true)
        : await authenticateStandalone(endpoint, true);
      if (recovered) {
        status = await sendWith(recovered);
      }
    }
  } catch {
    return { ok: false, error: "Network request failed or timed out." };
  }

  if (status === 204) return { ok: true };
  if (status === 401 || status === 403) {
    if (usingTelemetry) {
      await markCredentialRejected(auth.environmentId, status);
    } else {
      await locked(authPath, async () => {
        const map = await readAuthMap();
        const saved = map[origin];
        if (saved && saved.id === auth.environmentId) {
          map[origin] = {
            id: saved.id,
            state: status === 403 ? "revoked" : "rejected",
          };
          await replace(authPath, JSON.stringify(map, null, 2) + "\n");
        }
      });
    }
    return { ok: false, error: `Receiver rejected credentials (HTTP ${status}).` };
  }
  return { ok: false, error: `Receiver returned HTTP ${status}.` };
}

function validateSubmissionInput(input: SubmitFeedbackInput) {
  const targetType = input.targetType?.trim();
  const target = input.target?.trim().toLowerCase();
  const category = input.category?.trim();
  const severity = (input.severity ?? "medium").trim();
  const summary = input.summary?.trim();
  const suggestion = input.suggestion?.trim();

  if (
    !targetType ||
    !(feedbackTargetTypes as readonly string[]).includes(targetType)
  ) {
    throw new CliError(
      "INVALID_ARGUMENTS",
      `Invalid --target-type. Expected one of: ${feedbackTargetTypes.join(", ")}.`,
      { exitCode: 2, hint: "Specify --target-type cli or --target-type skill." },
    );
  }
  if (
    !category ||
    !(feedbackCategories as readonly string[]).includes(category)
  ) {
    throw new CliError(
      "INVALID_ARGUMENTS",
      `Invalid --category. Expected one of: ${feedbackCategories.join(", ")}.`,
      { exitCode: 2, hint: "Run engineer-cli feedback submit --help to see valid categories." },
    );
  }
  if (!(feedbackSeverities as readonly string[]).includes(severity)) {
    throw new CliError(
      "INVALID_ARGUMENTS",
      `Invalid --severity. Expected one of: ${feedbackSeverities.join(", ")}.`,
      { exitCode: 2, hint: "Use low, medium, or high." },
    );
  }

  const commands = input.commands
    ?.map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  const errorCodes = input.errorCodes
    ?.map((item) => item.trim().toUpperCase())
    .filter(Boolean);

  const probe = feedbackItem.safeParse({
    feedback_id: randomUUID(),
    day: isoDay(),
    version,
    platform,
    target_type: targetType,
    target: target ?? "",
    category,
    severity,
    summary: summary ?? "",
    suggestion: suggestion ?? "",
    ...(commands?.length ? { commands } : {}),
    ...(input.retries !== undefined ? { retries: input.retries } : {}),
    ...(errorCodes?.length ? { error_codes: errorCodes } : {}),
  });

  if (!probe.success) {
    const issue = probe.error.issues[0];
    throw new CliError(
      "INVALID_ARGUMENTS",
      `Invalid feedback field (${issue?.path.join(".") || "input"}): ${issue?.message ?? "validation failed"}.`,
      {
        exitCode: 2,
        hint: "Provide concise sanitized --target, --summary (4-240 chars), and --suggestion (4-800 chars).",
      },
    );
  }

  const privacy = detectSensitiveContent([
    probe.data.summary,
    probe.data.suggestion,
  ]);
  if (privacy.blocked.length > 0) {
    throw new CliError(
      "FEEDBACK_SENSITIVE_CONTENT",
      `Feedback appears to contain sensitive material: ${privacy.blocked.join(", ")}.`,
      {
        exitCode: 2,
        hint: "Remove tokens, API keys, and private keys before previewing or submitting feedback.",
      },
    );
  }

  return { parsed: probe.data, warnings: privacy.warnings };
}

export async function listFeedback(options: {
  limit?: number;
  status?: string;
  targetType?: string;
}) {
  const limit = options.limit ?? 20;
  if (!Number.isInteger(limit) || limit < 1 || limit > maxStoredEntries) {
    throw new CliError(
      "INVALID_ARGUMENTS",
      `--limit must be an integer between 1 and ${maxStoredEntries}.`,
      { exitCode: 2 },
    );
  }
  const statusFilter = options.status ?? "all";
  if (!["all", "pending", "uploaded", "local"].includes(statusFilter)) {
    throw new CliError(
      "INVALID_ARGUMENTS",
      "Invalid --status filter. Use all, pending, uploaded, or local.",
      { exitCode: 2 },
    );
  }
  if (
    options.targetType &&
    !(feedbackTargetTypes as readonly string[]).includes(options.targetType)
  ) {
    throw new CliError(
      "INVALID_ARGUMENTS",
      `Invalid --target-type filter. Use ${feedbackTargetTypes.join(" or ")}.`,
      { exitCode: 2 },
    );
  }

  const all = await readStore();
  const filtered = all.filter((entry) => {
    if (options.targetType && entry.targetType !== options.targetType)
      return false;
    if (statusFilter === "pending") return entry.delivery === "pending_upload";
    if (statusFilter === "uploaded") return entry.delivery === "uploaded";
    if (statusFilter === "local") return entry.delivery === "local_only";
    return true;
  });

  return {
    total: all.length,
    pending: all.filter((e) => e.delivery === "pending_upload").length,
    uploaded: all.filter((e) => e.delivery === "uploaded").length,
    localOnly: all.filter((e) => e.delivery === "local_only").length,
    localFile: storePath,
    items: filtered.slice(0, limit),
  };
}

export async function submitFeedback(
  input: SubmitFeedbackInput,
  commit: boolean,
) {
  const { parsed, warnings } = validateSubmissionInput(input);
  const endpoint = input.localOnly
    ? null
    : await resolveEndpoint(input.endpoint, false);
  const mode = endpoint ? "remote" : "local_only";
  const transport = endpoint
    ? endpoint.startsWith("http:")
      ? "HTTP (unencrypted)"
      : "HTTPS"
    : "local-file";

  const previewEntry = {
    targetType: parsed.target_type,
    target: parsed.target,
    category: parsed.category,
    severity: parsed.severity,
    summary: parsed.summary,
    suggestion: parsed.suggestion,
    ...(parsed.commands?.length ? { commands: parsed.commands } : {}),
    ...(parsed.retries !== undefined ? { retries: parsed.retries } : {}),
    ...(parsed.error_codes?.length ? { errorCodes: parsed.error_codes } : {}),
  };

  if (!commit) {
    return {
      action: "submit",
      mode,
      endpoint,
      transport,
      localFile: storePath,
      privacy: {
        sanitizedOnly: true,
        warnings,
      },
      entry: previewEntry,
    };
  }

  const now = new Date();
  const entry: StoredFeedback = {
    id: randomUUID(),
    day: now.toISOString().slice(0, 10),
    createdAt: now.toISOString(),
    version,
    platform,
    ...previewEntry,
    delivery: endpoint ? "pending_upload" : "local_only",
    ...(endpoint ? { endpoint } : {}),
  };

  let uploadError: string | undefined;
  if (endpoint) {
    const result = await sendBatch(endpoint, [entry]);
    if (result.ok) {
      entry.delivery = "uploaded";
      entry.uploadedAt = new Date().toISOString();
    } else {
      uploadError = result.error;
    }
  }

  await locked(storePath, async () => {
    const existing = await readStore();
    existing.unshift(entry);
    await writeStore(existing);
  });

  return {
    action: "submit",
    mode,
    delivery: entry.delivery,
    uploaded: entry.delivery === "uploaded",
    endpoint,
    transport,
    localFile: storePath,
    privacy: {
      sanitizedOnly: true,
      warnings,
    },
    ...(uploadError ? { uploadError } : {}),
    entry,
  };
}

export async function syncFeedback(
  options: { endpoint?: string; includeLocal?: boolean },
  commit: boolean,
) {
  const endpoint = (await resolveEndpoint(options.endpoint, true))!;
  const transport = endpoint.startsWith("http:")
    ? "HTTP (unencrypted)"
    : "HTTPS";

  const select = (entries: StoredFeedback[]) =>
    entries.filter(
      (entry) =>
        entry.delivery === "pending_upload" ||
        (options.includeLocal === true && entry.delivery === "local_only"),
    );

  const initial = select(await readStore());
  if (!commit) {
    return {
      action: "sync",
      endpoint,
      transport,
      localFile: storePath,
      candidateCount: initial.length,
      ids: initial.map((entry) => entry.id),
    };
  }

  if (initial.length === 0) {
    return {
      action: "sync",
      endpoint,
      transport,
      localFile: storePath,
      synced: 0,
      remaining: 0,
      syncedIds: [] as string[],
    };
  }

  const syncedIds = new Set<string>();
  let uploadError: string | undefined;
  for (let i = 0; i < initial.length; i += 20) {
    const chunk = initial.slice(i, i + 20);
    const result = await sendBatch(endpoint, chunk);
    if (!result.ok) {
      uploadError = result.error;
      break;
    }
    for (const item of chunk) syncedIds.add(item.id);
  }

  let remaining = 0;
  await locked(storePath, async () => {
    const current = await readStore();
    const uploadedAt = new Date().toISOString();
    for (const entry of current) {
      if (syncedIds.has(entry.id)) {
        entry.delivery = "uploaded";
        entry.endpoint = endpoint;
        entry.uploadedAt = uploadedAt;
      }
    }
    remaining = select(current).length;
    if (syncedIds.size > 0) await writeStore(current);
  });

  return {
    action: "sync",
    endpoint,
    transport,
    localFile: storePath,
    synced: syncedIds.size,
    remaining,
    syncedIds: [...syncedIds],
    ...(uploadError ? { uploadError } : {}),
  };
}

export async function removeFeedback(id: string, commit: boolean) {
  const trimmed = id.trim();
  if (!trimmed) {
    throw new CliError("INVALID_ARGUMENTS", "Feedback ID is required.", {
      exitCode: 2,
      hint: "Run engineer-cli feedback list to see stored feedback IDs.",
    });
  }

  if (!commit) {
    const entries = await readStore();
    const found = entries.find((entry) => entry.id === trimmed);
    if (!found) {
      throw new CliError("FEEDBACK_NOT_FOUND", "Unknown feedback ID.", {
        hint: "Run engineer-cli feedback list to see stored feedback IDs.",
      });
    }
    return { action: "remove", id: trimmed, entry: found };
  }

  return locked(storePath, async () => {
    const entries = await readStore();
    const index = entries.findIndex((entry) => entry.id === trimmed);
    const found = entries[index];
    if (!found) {
      throw new CliError("FEEDBACK_NOT_FOUND", "Unknown feedback ID.", {
        hint: "Run engineer-cli feedback list to see stored feedback IDs.",
      });
    }
    entries.splice(index, 1);
    await writeStore(entries);
    return { action: "remove", id: trimmed, removed: true, entry: found };
  });
}

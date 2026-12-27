import { existsSync } from "node:fs";

import { createRequire } from "node:module";
import { join } from "node:path";
import { CliError } from "../utils/errors.js";
import { day, directory, locked, read, replace } from "./local-state.js";
import { prepareUpdate } from "./update.js";
import type { Sample } from "./telemetry.js";

const path = join(directory, "auto-update.json");
const version: string = createRequire(import.meta.url)("../../package.json").version;
export interface Settings {
  mode: "check" | "install" | "off";
  registry?: string;
  checked?: number;
  latest?: string;
  outcome?: "checking" | "available" | "current" | "installed" | "failed";
}

export function normalizeRegistry(raw?: string): string | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new CliError("UPDATE_INVALID_REGISTRY", "Invalid npm registry URL.", {
      hint: "Provide a valid http:// or https:// registry URL, or pass an empty string to use npm's default registry.",
    });
  }
  if ((parsed.protocol !== "https:" && parsed.protocol !== "http:") || parsed.username || parsed.password) {
    throw new CliError("UPDATE_INVALID_REGISTRY", "Registry URL must be http:// or https:// without embedded credentials.", {
      hint: "Configure authentication in ~/.npmrc instead of embedding credentials in the registry URL.",
    });
  }
  return parsed.toString().replace(/\/+$/, "");
}

export async function settings(): Promise<Settings> {
  const bytes = await read(path);
  if (!bytes) return { mode: "check" };
  const data = JSON.parse(bytes.toString());
  if (!["check", "install", "off"].includes(data?.mode))
    throw new CliError("AUTO_UPDATE_INVALID", "Invalid automatic update settings.");
  if (data.registry !== undefined && typeof data.registry !== "string")
    throw new CliError("AUTO_UPDATE_INVALID", "Invalid automatic update registry setting.");
  return data;
}

export async function configure(mode: Settings["mode"], commit: boolean, registry?: string) {
  const current: Settings = await settings().catch((): Settings => ({ mode: "check" }));
  const nextRegistry = registry === undefined ? current.registry : normalizeRegistry(registry);
  const next: Settings = nextRegistry ? { mode, registry: nextRegistry } : { mode };
  if (commit) await locked(path, () => replace(path, JSON.stringify(next)));
  return { mode, ...(nextRegistry ? { registry: nextRegistry } : {}), intervalHours: 24 };
}

async function reserve(manual: boolean) {
  if (!manual) {
    const state = await settings();
    if (state.mode === "off" || Date.now() - (state.checked ?? 0) < day) return;
  }
  return locked(path, async () => {
    const state = await settings();
    const checked = Date.now();
    if (!manual && (state.mode === "off" || checked - (state.checked ?? 0) < day)) return;
    await replace(path, JSON.stringify({ ...state, checked, outcome: "checking" }));
    return checked;
  });
}

async function finish(checked: number, outcome: Settings["outcome"], latest?: string) {
  await locked(path, async () => {
    const state = await settings();
    if (state.checked === checked) await replace(path, JSON.stringify({ ...state, outcome, latest }));
  });
}

export async function automaticUpdate(timeout: number) {
  const checked = await reserve(false);
  if (!checked) return false;
  try {
    const current = await settings();
    const update = await prepareUpdate(Math.min(timeout, 5000), current.registry);
    const state = await settings();
    const install = state.checked === checked && state.mode === "install" && update.plan.updateAvailable;
    const updated = install && (await update.install()).updated;
    await finish(checked, updated ? "installed" : update.plan.updateAvailable ? "available" : "current",
      update.plan.latestVersion).catch(() => {});
    return updated;
  } catch {
    await finish(checked, "failed");
    return false;
  }
}

type UpdateResult = { updated?: boolean; latestVersion?: string; updateAvailable?: boolean };

export async function start(context: { command: string; yes: boolean; timeoutMs: number }) {
  const manual = context.command === "system update";
  const collect = process.env.DO_NOT_TRACK !== "1" && process.env.ENGINEER_CLI_TELEMETRY !== "0"
    && existsSync(join(directory, "telemetry.sqlite"));
  if (!globalPackage && !collect) return;
  const checked = manual ? await reserve(true).catch(() => undefined) : undefined;
  // Load before npm can replace the current installation, even for manual updates.
  const stats = collect ? await import("./telemetry.js").catch(() => undefined) : undefined;
  if (manual && stats) await stats.preload().catch(() => {});
  return async (result: Sample["result"], effect: Sample["effect"], update?: UpdateResult) => {
    let upgraded = update?.updated === true;
    if (manual) {
      if (checked) await finish(checked, result === "error" ? "failed" : upgraded ? "installed"
        : update?.updateAvailable ? "available" : "current", update?.latestVersion).catch(() => {});
      if (!context.yes) return;
    } else {
      const due = await stats?.record({ name: context.command, result, effect, version }).catch(() => false);
      if (globalPackage) upgraded = await automaticUpdate(context.timeoutMs).catch(() => false);
      if (!due && !upgraded) return;
    }
    await stats?.flush(upgraded).catch(() => {});
  };
}

// Only npm package copies are candidates. prepareUpdate also verifies the active global prefix.
const globalPackage = import.meta.url.endsWith("/node_modules/@swartzmss/engineer-cli/dist/runtime/maintenance.js");

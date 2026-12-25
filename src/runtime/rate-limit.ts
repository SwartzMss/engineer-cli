import { join } from "node:path";
import { z } from "zod";
import { CliError } from "../utils/errors.js";
import { directory, locked, read, replace } from "./local-state.js";

const configPath = join(directory, "rate-limit.json");
const statePath = join(directory, "rate-limit-state.json");
const limit = z.number().int().positive();
const config = z.strictObject({
  enabled: z.boolean().default(true),
  windowSeconds: z.number().int().min(1).max(86400).default(60),
  limit: limit.default(10),
  domains: z.record(z.string().regex(/^[a-z][a-z0-9-]*$/), limit).default({}),
  commands: z.record(z.string().regex(/^[a-z][a-z0-9-]*( [a-z][a-z0-9-]*)+$/), limit).default({}),
});
const history = z.record(z.string(), z.array(z.number().int().nonnegative()));
type Settings = z.output<typeof config>;
type History = z.output<typeof history>;

// Keep one timestamp per accepted invocation. A shared domain limit can
// therefore be enabled without maintaining a duplicate domain counter.
export function reserve(command: string, settings: Settings, previous: History, now: number): History {
  const domain = command.split(" ")[0]!;
  const windowMs = settings.windowSeconds * 1000;
  const entries = new Map<string, number[]>();
  const shared: number[] = [];
  const domainLimit = settings.domains[domain];
  for (const [key, times] of Object.entries(previous)) {
    const recent = times.filter(t => t > now - windowMs && t <= now);
    if (!recent.length) continue;
    entries.set(key, recent);
    if (domainLimit && key.startsWith(domain + " ")) {
      for (const time of recent) shared.push(time);
    }
  }

  const own = entries.get(command) ?? [];
  const checks = [{ key: command, times: own, max: settings.commands[command] ?? settings.limit }];
  if (domainLimit) checks.push({ key: domain, times: shared, max: domainLimit });

  let blocked: { key: string; max: number; wait: number } | undefined;
  for (const { key, times, max } of checks) {
    if (times.length < max) continue;
    // If a limit was lowered, several entries may need to expire.
    times.sort((a, b) => a - b);
    const wait = times[times.length - max]! + windowMs - now;
    if (!blocked || wait > blocked.wait) blocked = { key, max, wait };
  }
  if (blocked) {
    const retryAfterSeconds = Math.ceil(blocked.wait / 1000);
    throw new CliError("RATE_LIMIT_EXCEEDED", "调用频率过高（" + blocked.key + "）。", {
      retryable: true,
      hint: "请至少等待 " + retryAfterSeconds + " 秒后再试。",
      details: { scope: blocked.key, limit: blocked.max, windowSeconds: settings.windowSeconds,
        remaining: 0, retryAfterSeconds },
    });
  }
  own.push(now);
  entries.set(command, own);
  return Object.fromEntries(entries);
}

export async function checkRateLimit(command: string): Promise<void> {
  const raw = await read(configPath);
  if (!raw && process.env.CI) return;
  let settings: Settings;
  try {
    settings = config.parse(raw ? JSON.parse(raw.toString("utf8").replace(/^\uFEFF/, "")) : {});
  } catch {
    throw new CliError("RATE_LIMIT_CONFIG_INVALID", "限流配置无效。", {
      exitCode: 2, hint: "检查 " + configPath + " 的 JSON 格式、字段和正整数限制。",
    });
  }
  if (!settings.enabled) return;
  await locked(statePath, async () => {
    const bytes = await read(statePath);
    let previous: History;
    try {
      previous = bytes ? history.parse(JSON.parse(bytes.toString("utf8"))) : {};
    } catch {
      // Disposable local counters, never the user's configuration.
      previous = {};
    }
    const next = reserve(command, settings, previous, Date.now());
    await replace(statePath, JSON.stringify(next));
  });
}

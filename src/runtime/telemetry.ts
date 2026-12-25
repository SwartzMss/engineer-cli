import { randomBytes, randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import init, { type Database } from "sql.js";
import {
  authorize,
  command,
  count,
  deliver,
  maxBytes,
  type Usage,
} from "../api/usage.js";
import { receiverUrl } from "../api/endpoint.js";
import { CliError } from "../utils/errors.js";
import { day, directory, locked, read, replace } from "./local-state.js";

const path = join(directory, "telemetry.sqlite");
const platform =
  process.platform === "win32" ||
  process.platform === "linux" ||
  process.platform === "darwin"
    ? process.platform
    : "other";
const date = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export async function preload() {
  await init();
}
const blocked = () =>
  !!process.env.CI ||
  process.env.DO_NOT_TRACK === "1" ||
  process.env.ENGINEER_CLI_TELEMETRY === "0";

// Set this once the deployment address is known. Existing opt-ins stay pinned.
const defaultEndpoint: string | undefined = undefined;
function endpoint(value?: string) {
  const configured =
    process.env.ENGINEER_CLI_TELEMETRY_ENDPOINT || defaultEndpoint;
  try {
    return receiverUrl(value ?? configured ?? "", configured);
  } catch {
    throw new CliError(
      "TELEMETRY_ENDPOINT_INVALID",
      "Missing or invalid telemetry endpoint.",
      {
        hint: "Use --endpoint or ENGINEER_CLI_TELEMETRY_ENDPOINT with HTTPS or an internal HTTP address ending in /v1/usage.",
        exitCode: 2,
      },
    );
  }
}

function rows(db: Database, sql: string) {
  const statement = db.prepare(sql);
  try {
    const result = [];
    while (statement.step()) result.push(statement.getAsObject());
    return result;
  } finally {
    statement.free();
  }
}

async function edit<T>(work: (db: Database) => T, create = false) {
  const SQL = await init();
  return locked(path, async () => {
    const bytes = await read(path);
    if (!bytes && !create) return;
    const db = new SQL.Database(bytes);
    try {
      const result = work(db);
      await replace(path, db.export());
      return result;
    } finally {
      db.close();
    }
  });
}

function credential(db: Database) {
  db.run(
    "CREATE TABLE IF NOT EXISTS credentials(id TEXT PRIMARY KEY,nonce TEXT,token TEXT,expires INTEGER,state TEXT,installation INTEGER)",
  );
  if (
    !rows(db, "PRAGMA table_info(credentials)").some(
      (column) => column.name === "recovery",
    )
  )
    db.run("ALTER TABLE credentials ADD COLUMN recovery TEXT");
  const auth = rows(db, "SELECT * FROM credentials")[0];
  // Older preview builds could discard the access token while retaining recovery.
  if (auth?.state === "paused") {
    auth.state = auth.token || auth.recovery ? "registered" : "pending";
    db.run("UPDATE credentials SET state=?", [auth.state]);
  }
  return auth;
}

async function authenticate(
  target: string,
  id: string,
  forceRecovery = false,
  ignoreEnvBlock = false,
) {
  if (!ignoreEnvBlock && blocked()) return;
  const current = await edit((db) => {
    const config = rows(db, "SELECT id,endpoint FROM settings")[0];
    if (config?.id !== id || config.endpoint !== target) return;
    const existing = credential(db);
    if (existing) return existing;
    db.run("INSERT INTO credentials(id,nonce,state) VALUES(?,?,'pending')", [
      id,
      randomBytes(32).toString("base64url"),
    ]);
    return credential(db);
  });
  if (
    !current ||
    current.id !== id ||
    current.state === "revoked" ||
    current.state === "rejected"
  )
    return;
  if (
    !forceRecovery &&
    current.token &&
    current.recovery &&
    Number(current.expires) > Date.now() + 14 * day
  )
    return String(current.token);
  const recover = Boolean(
    current.recovery &&
    (forceRecovery || !current.token || Number(current.expires) <= Date.now()),
  );
  const request = (recovering: boolean) =>
    authorize(
      target,
      id,
      String(current.nonce),
      recovering
        ? String(current.recovery)
        : current.token
          ? String(current.token)
          : undefined,
      recovering,
    ).catch(() => "pending" as const);
  let result = await request(recover);
  if (!recover && result === "rejected" && current.recovery)
    result = await request(true);
  return edit((db) => {
    const saved = credential(db);
    if (
      saved?.id !== id ||
      saved.state === "revoked" ||
      saved.state === "rejected"
    )
      return;
    if (typeof result === "string") {
      if (result !== "pending")
        db.run(
          "UPDATE credentials SET state=?,token=NULL,nonce=NULL,recovery=NULL",
          [result],
        );
      return;
    }
    db.run(
      "UPDATE credentials SET token=?,expires=?,installation=?,recovery=coalesce(?,recovery),nonce=NULL,state='registered'",
      [
        result.token,
        result.expires,
        result.installation,
        result.recovery ?? null,
      ],
    );
    return result.token;
  });
}

export async function configuredEndpoint(): Promise<string | undefined> {
  const bytes = await read(path);
  if (!bytes) return undefined;
  const SQL = await init();
  const db = new SQL.Database(bytes);
  try {
    const state = rows(db, "SELECT endpoint FROM settings")[0];
    return typeof state?.endpoint === "string" ? state.endpoint : undefined;
  } catch {
    return undefined;
  } finally {
    db.close();
  }
}

export async function activeCredential(
  origin: string,
  forceRecovery = false,
): Promise<{ environmentId: string; token: string } | undefined> {
  const bytes = await read(path);
  if (!bytes) return undefined;
  const SQL = await init();
  const db = new SQL.Database(bytes);
  let id: string | undefined;
  let savedEndpoint: string | undefined;
  try {
    const state = rows(db, "SELECT id,endpoint FROM settings")[0];
    if (typeof state?.id !== "string" || typeof state?.endpoint !== "string")
      return undefined;
    if (new URL(state.endpoint).origin !== origin) return undefined;
    id = state.id;
    savedEndpoint = state.endpoint;
  } catch {
    return undefined;
  } finally {
    db.close();
  }
  const token = await authenticate(savedEndpoint, id, forceRecovery, true);
  if (!token) return undefined;
  return { environmentId: id, token };
}

export async function markCredentialRejected(
  environmentId: string,
  statusCode: 401 | 403,
) {
  await edit((db) => {
    if (rows(db, "SELECT id FROM settings")[0]?.id !== environmentId) return;
    db.run(
      "UPDATE credentials SET state=?,token=NULL,nonce=NULL,recovery=NULL",
      [statusCode === 403 ? "revoked" : "rejected"],
    );
  });
}

export async function status() {
  const bytes = await read(path);
  if (!bytes) return { enabled: false, active: false };
  const SQL = await init();
  const db = new SQL.Database(bytes);
  try {
    const state = rows(db, "SELECT endpoint,attempt,success FROM settings")[0]!;
    const pending = rows(
      db,
      "SELECT coalesce(sum(count),0) AS total FROM counts",
    )[0]!.total;
    const auth = credential(db);
    const registration =
      auth?.state === "registered" &&
      (!auth.token || Number(auth.expires) <= Date.now())
        ? auth.recovery
          ? "recovery_pending"
          : "expired"
        : (auth?.state ?? "pending");
    const reason = blocked()
      ? "environment"
      : registration === "revoked" ||
          registration === "rejected" ||
          registration === "expired"
        ? registration
        : null;
    return {
      enabled: true,
      active: !reason,
      reason,
      registration,
      installation: auth?.installation ?? null,
      expires: auth?.expires ?? null,
      endpoint: state.endpoint,
      pending,
      lastAttempt: state.attempt,
      lastSuccess: state.success,
    };
  } finally {
    db.close();
  }
}

export async function configure(
  enable: boolean,
  value: string | undefined,
  commit: boolean,
) {
  if (!enable) {
    if (commit) await locked(path, () => rm(path, { force: true }));
    return { enabled: false, clearLocalData: true };
  }
  const target = endpoint(value);
  if (commit) {
    const id = await edit((db) => {
      db.run(`CREATE TABLE IF NOT EXISTS settings(id TEXT PRIMARY KEY, endpoint TEXT, started INTEGER,
      attempt INTEGER, success INTEGER, lease INTEGER);
      CREATE TABLE IF NOT EXISTS counts(day TEXT, version TEXT, command TEXT, result TEXT,
        effect TEXT, count INTEGER, batch TEXT DEFAULT '',
        PRIMARY KEY(day,version,command,result,effect,batch));`);
      const previous = rows(db, "SELECT endpoint FROM settings")[0];
      if (previous && previous.endpoint !== target)
        throw new CliError(
          "TELEMETRY_ENDPOINT_CHANGED",
          "Disable telemetry before changing the receiver.",
          {
            hint: "Disable to discard pending counts, then enable with the new endpoint.",
          },
        );
      if (!previous)
        db.run("INSERT INTO settings(id,endpoint) VALUES(?,?)", [
          randomUUID(),
          target,
        ]);
      return String(rows(db, "SELECT id FROM settings")[0]!.id);
    }, true);
    if (id) await authenticate(target, id);
  }
  return {
    enabled: true,
    ...(commit ? { registration: (await status()).registration } : {}),
    endpoint: target,
    transport: target.startsWith("http:") ? "HTTP (unencrypted)" : "HTTPS",
    fields:
      "random ID, UTC day, platform, CLI version, command, result, effect, count",
    send: "register on enable, report after upgrade or every 24h on use",
    localRetentionDays: 90,
  };
}

export interface Sample {
  name: string;
  version: string;
  result: "success" | "preview" | "error";
  effect: "changed" | "unchanged" | "na";
}

function disabled(db: Database) {
  const auth = credential(db);
  return (
    auth?.state === "revoked" ||
    auth?.state === "rejected" ||
    (auth?.state === "registered" &&
      !auth.recovery &&
      Number(auth.expires) <= Date.now())
  );
}
export async function record(sample: Sample, now = Date.now()) {
  if (blocked() || !command.safeParse(sample.name).success) return;
  return edit((db) => {
    if (disabled(db)) return false;
    db.run("DELETE FROM counts WHERE day < ?", [date(now - 89 * day)]);
    db.run("UPDATE settings SET started = coalesce(started,?)", [now]);
    db.run(
      `INSERT INTO counts(day,version,command,result,effect,count) VALUES(?,?,?,?,?,1)
      ON CONFLICT DO UPDATE SET count=count+1`,
      [date(now), sample.version, sample.name, sample.result, sample.effect],
    );
    const state = rows(
      db,
      "SELECT coalesce(attempt,started) AS last FROM settings",
    )[0]!;
    return now - Number(state.last) >= day;
  });
}

function claim(db: Database, upgraded: boolean, now: number) {
  if (disabled(db)) return;
  const state = rows(db, "SELECT * FROM settings")[0]!;
  if (
    Number(state.lease) > now ||
    (!upgraded && now - Number(state.attempt ?? state.started) < day)
  )
    return;
  db.run("DELETE FROM counts WHERE day < ?", [date(now - 89 * day)]);
  // Freeze each group before sending. New invocations can keep incrementing unsealed rows.
  for (const row of rows(
    db,
    "SELECT DISTINCT day FROM counts WHERE batch=''",
  )) {
    while (true) {
      db.run(
        "UPDATE counts SET batch=? WHERE rowid IN (SELECT rowid FROM counts WHERE batch='' AND day=? LIMIT 128)",
        [randomUUID(), String(row.day)],
      );
      if (!db.getRowsModified()) break;
    }
  }
  const payload: Usage = {
    schema: 1,
    trigger: upgraded ? "upgrade" : "daily",
    environment_id: String(state.id),
    batches: [],
  };
  const groups = new Map<string, Usage["batches"][number]>();
  for (const { batch, ...data } of rows(
    db,
    "SELECT * FROM counts ORDER BY day,batch",
  )) {
    const id = String(batch);
    let group = groups.get(id);
    if (!group) {
      group = { batch_id: id, platform, counts: [] };
      groups.set(id, group);
    }
    group.counts.push(count.parse(data));
  }
  let size = 256;
  for (const group of groups.values()) {
    size += Buffer.byteLength(JSON.stringify(group)) + 1;
    if (size > maxBytes || payload.batches.length >= 512) break;
    payload.batches.push(group);
  }
  if (!payload.batches.length) return;
  db.run("UPDATE settings SET attempt=?, lease=?", [now, now + 30000]);
  return {
    target: receiverUrl(String(state.endpoint), String(state.endpoint)),
    payload,
  };
}

export async function flush(upgraded: boolean, now = Date.now()) {
  if (blocked()) return;
  const request = await edit((db) => claim(db, upgraded, now));
  if (!request) return;
  const { target, payload } = request;
  let code = 0;
  try {
    const token = await authenticate(target, payload.environment_id);
    if (token && !blocked() && (await read(path)))
      code = await deliver(target, payload, token);
    if (code === 401) {
      // Do not discard the pending batch when the server clock is ahead.
      code = 0;
      const renewed = await authenticate(target, payload.environment_id, true);
      if (renewed && !blocked() && (await read(path)))
        code = await deliver(target, payload, renewed);
    }
  } finally {
    await edit((db) => {
      if (rows(db, "SELECT id FROM settings")[0]?.id !== payload.environment_id)
        return;
      if (code === 401 || code === 403)
        db.run(
          "UPDATE credentials SET state=?,token=NULL,nonce=NULL,recovery=NULL",
          [code === 403 ? "revoked" : "rejected"],
        );
      if (code === 204) {
        for (const batch of payload.batches)
          db.run("DELETE FROM counts WHERE batch=?", [batch.batch_id]);
        db.run("UPDATE settings SET success=?", [now]);
      }
      db.run("UPDATE settings SET lease=NULL WHERE attempt=?", [now]);
    });
  }
}

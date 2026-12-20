import { createHmac, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import {
  body,
  digest,
  installations,
  json,
  limiter,
  randomSecret,
} from "./security.js";
import { registration, maxBytes, usage, type Usage } from "../src/api/usage.js";

const day = 86_400_000;
const date = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function receiver(
  file: string,
  secret: string,
  limits: { registrations?: number; requests?: number } = {},
) {
  if (secret.length < 32)
    throw new Error(
      "Set USAGE_SECRET to a persistent random secret of at least 32 characters.",
    );
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA journal_mode=WAL;
    PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS receipts(
      environment TEXT, batch TEXT, received INTEGER, PRIMARY KEY(environment,batch));
    CREATE TABLE IF NOT EXISTS daily_usage(
      environment TEXT, day TEXT, version TEXT, platform TEXT, command TEXT, result TEXT,
      effect TEXT, count INTEGER, PRIMARY KEY(day,environment,version,platform,command,result,effect));
    CREATE INDEX IF NOT EXISTS receipt_age ON receipts(received);`);
  installations(db);
  const registerLimit = limiter(limits.registrations ?? 60, 60000);
  const tokenLimit = limiter(limits.requests ?? 30, 60000);
  const lifetime = 90 * day;
  const environment = (id: string) =>
    createHmac("sha256", secret).update(id).digest("hex");
  // A separate recovery credential is only valid for reissuing the same installation's access token.
  const recovery = (id: string) =>
    createHmac("sha256", secret)
      .update("recovery:v1:" + id)
      .digest("base64url");
  // Recheck after a conditional write in case an administrator paused it mid-request.
  function denied(id: string) {
    return db
      .prepare(
        "SELECT 1 FROM installations WHERE environment=? AND paused IS NOT NULL AND revoked IS NULL",
      )
      .get(id)
      ? 423
      : 403;
  }
  const receipt = db.prepare("INSERT OR IGNORE INTO receipts VALUES(?,?,?)");
  const increment = db.prepare(`INSERT INTO daily_usage VALUES(?,?,?,?,?,?,?,?)
    ON CONFLICT DO UPDATE SET count=count+excluded.count`);
  function store(payload: Usage, now: number, id: string) {
    db.exec("BEGIN IMMEDIATE");
    try {
      if (
        !db
          .prepare(
            "UPDATE installations SET last_seen=? WHERE environment=? AND revoked IS NULL AND paused IS NULL AND expires>?",
          )
          .run(now, id, now).changes
      ) {
        db.exec("ROLLBACK");
        return false;
      }
      for (const batch of payload.batches) {
        if (!receipt.run(id, batch.batch_id, now).changes) continue;
        for (const row of batch.counts)
          increment.run(
            id,
            row.day,
            row.version,
            batch.platform,
            row.command,
            row.result,
            row.effect,
            row.count,
          );
      }
      db.exec("COMMIT");
      return true;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  function cleanup() {
    const now = Date.now();
    db.prepare("DELETE FROM daily_usage WHERE day < ?").run(
      date(now - 89 * day),
    );
    db.prepare("DELETE FROM receipts WHERE received < ?").run(now - 92 * day);
  }
  cleanup();
  const timer = setInterval(() => {
    try {
      cleanup();
    } catch {
      console.error("Usage retention cleanup failed.");
    }
  }, day).unref();
  const server = createServer({ requestTimeout: 10000 }, async (req, res) => {
    const route = req.url;
    if (
      !route ||
      ![
        "/v1/register",
        "/v1/token/refresh",
        "/v1/token/recover",
        "/v1/usage",
      ].includes(route)
    )
      return res.writeHead(404).end();
    if (req.method === "GET" && route === "/v1/usage") {
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      });
      return res.end(
        JSON.stringify({
          service: "engineer-cli",
          status: "ok",
          submit: "POST /v1/usage",
        }),
      );
    }
    if (req.method !== "POST")
      return res.writeHead(405, { Allow: "GET, POST" }).end();
    try {
      res.setHeader("Cache-Control", "no-store");
      const extra = (id: string) =>
        req.headers["x-engineer-recovery"] === "1"
          ? { recovery: recovery(id) }
          : {};
      const registering = route === "/v1/register";
      if (
        registering &&
        !registerLimit(req.socket.remoteAddress ?? "unknown", res)
      )
        return;
      const bearer = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(
        req.headers.authorization ?? "",
      )?.[1];
      if (!registering && !bearer) return res.writeHead(401).end();
      const raw = await body(req, res, route === "/v1/usage" ? maxBytes : 1024);
      if (res.writableEnded) return;
      const now = Date.now();
      if (registering) {
        const input = registration.safeParse(raw);
        if (!input.success) return res.writeHead(400).end();
        const id = environment(input.data.environment_id);
        // A saved random nonce makes a lost registration response retryable without storing a plaintext token.
        const token = createHmac("sha256", secret)
          .update("registration:v1:" + id + ":" + input.data.nonce)
          .digest("base64url");
        const hash = digest(token);
        db.prepare(
          "INSERT OR IGNORE INTO installations(environment,token_hash,created,expires) VALUES(?,?,?,?)",
        ).run(id, hash, now, now + lifetime);
        const row = db
          .prepare(
            "SELECT id,expires,revoked,paused,token_hash FROM installations WHERE environment=?",
          )
          .get(id)!;
        if (row.revoked !== null) return res.writeHead(403).end();
        if (row.paused !== null) return res.writeHead(423).end();
        if (row.token_hash !== hash || Number(row.expires) <= now)
          return res.writeHead(409).end();
        return json(res, {
          token,
          expires: row.expires,
          installation: row.id,
          ...extra(id),
        });
      }
      if (route === "/v1/token/recover") {
        const input = registration
          .pick({ environment_id: true })
          .safeParse(raw);
        if (!input.success) return res.writeHead(400).end();
        const id = environment(input.data.environment_id);
        if (!timingSafeEqual(Buffer.from(recovery(id)), Buffer.from(bearer!)))
          return res.writeHead(401).end();
        if (!tokenLimit(id, res)) return;
        const token = randomSecret();
        const expires = now + lifetime;
        const row = db
          .prepare(
            "UPDATE installations SET token_hash=?,expires=? WHERE environment=? AND revoked IS NULL AND paused IS NULL RETURNING id",
          )
          .get(digest(token), expires, id);
        if (!row) return res.writeHead(denied(id)).end();
        return json(res, {
          token,
          expires,
          installation: row.id,
          ...extra(id),
        });
      }
      const record = db
        .prepare(
          "SELECT id,environment,expires,revoked,paused FROM installations WHERE token_hash=?",
        )
        .get(digest(bearer!));
      if (!record) return res.writeHead(401).end();
      if (record.revoked !== null) return res.writeHead(403).end();
      if (record.paused !== null) return res.writeHead(423).end();
      if (Number(record.expires) <= now) return res.writeHead(401).end();
      const id = String(record.environment);
      if (!tokenLimit(id, res)) return;
      if (route === "/v1/token/refresh") {
        const input = registration
          .pick({ environment_id: true })
          .safeParse(raw);
        if (!input.success || environment(input.data.environment_id) !== id)
          return res.writeHead(403).end();
        const expires = now + lifetime;
        if (
          !db
            .prepare(
              "UPDATE installations SET expires=? WHERE environment=? AND token_hash=? AND revoked IS NULL AND paused IS NULL",
            )
            .run(expires, id, digest(bearer!)).changes
        )
          return res.writeHead(denied(id)).end();
        return json(res, {
          token: bearer,
          expires,
          installation: record.id,
          ...extra(id),
        });
      }
      const parsed = usage.safeParse(raw);
      if (!parsed.success) return res.writeHead(400).end();
      if (environment(parsed.data.environment_id) !== id)
        return res.writeHead(403).end();
      const first = date(now - 89 * day);
      const last = date(now + day);
      if (
        parsed.data.batches.some((batch) =>
          batch.counts.some((row) => row.day < first || row.day > last),
        )
      )
        return res.writeHead(400).end();
      if (!store(parsed.data, now, id)) return res.writeHead(denied(id)).end();
      res.writeHead(204).end();
    } catch (error) {
      res.writeHead(error instanceof SyntaxError ? 400 : 503).end();
    }
  });
  server.on("close", () => {
    clearInterval(timer);
    db.close();
  });
  return server;
}

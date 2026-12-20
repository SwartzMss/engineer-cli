import { scrypt, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import {
  body,
  digest,
  installations,
  json,
  limiter,
  randomSecret,
} from "./security.js";

const login = z.strictObject({
  username: z.literal("admin"),
  password: z.string().min(12).max(256),
  setup: z.string().max(100).optional(),
});
const derive = (password: string, salt: string) =>
  new Promise<Buffer>((resolve, reject) => {
    scrypt(
      password,
      salt,
      64,
      { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 },
      (err, key) => (err ? reject(err) : resolve(key)),
    );
  });
const ttl = 8 * 3600;
const cookie = "engineer_session";
const sessionCookie = (value: string, seconds: number) =>
  cookie +
  "=" +
  value +
  "; HttpOnly; SameSite=Strict; Path=/admin; Max-Age=" +
  seconds;

export function admin(
  db: DatabaseSync,
  setup?: { code: string; used: () => void },
  origin?: URL,
) {
  const cookieHeader = (value: string, seconds: number) =>
    sessionCookie(value, seconds) +
    (origin?.protocol === "https:" ? "; Secure" : "");
  installations(db);
  db.exec(
    "CREATE TABLE IF NOT EXISTS administrator(id INTEGER PRIMARY KEY CHECK(id=1), salt TEXT NOT NULL, verifier BLOB NOT NULL)",
  );
  const credentials = () =>
    db.prepare("SELECT salt,verifier FROM administrator WHERE id=1").get();
  if (!credentials() && !setup) throw new Error("Administrator setup required");
  const sessions = new Map<string, number>();
  const attempts = limiter(6, 60000);
  return async (req: IncomingMessage, res: ServerResponse, path: string) => {
    const now = Date.now();
    for (const [key, expires] of sessions)
      if (expires <= now) sessions.delete(key);
    const token = req.headers.cookie
      ?.split(";")
      .map((v) => v.trim())
      .find((v) => v.startsWith(cookie + "="))
      ?.slice(cookie.length + 1);
    const session = digest(token ?? "");
    const valid = sessions.has(session);
    if (req.method === "GET" && path === "/admin/session") {
      json(res, {
        authenticated: valid,
        setup: !credentials(),
        setupPort: req.socket.localPort,
      });
      return true;
    }
    if (req.method === "POST") {
      if (
        req.headers.origin !==
          (origin?.origin ?? "http://" + req.headers.host) ||
        req.headers["x-engineer-dashboard"] !== "1"
      ) {
        res.writeHead(403).end();
        return true;
      }
      if (path === "/admin/login") {
        if (!attempts("admin", res)) return true;
        const input = login.safeParse(await body(req, res, 2048));
        if (res.writableEnded) return true;
        if (!input.success) {
          res.writeHead(401).end();
          return true;
        }
        const row = credentials();
        if (!row) {
          if (
            !setup ||
            !timingSafeEqual(
              Buffer.from(digest(input.data.setup ?? "")),
              Buffer.from(digest(setup.code)),
            )
          ) {
            res.writeHead(401).end();
            return true;
          }
          const salt = randomSecret();
          const verifier = await derive(input.data.password, salt);
          if (
            !db
              .prepare("INSERT OR IGNORE INTO administrator VALUES (1,?,?)")
              .run(salt, verifier).changes
          ) {
            res.writeHead(409).end();
            return true;
          }
          setup.used();
          setup = undefined;
        } else if (
          !timingSafeEqual(
            await derive(input.data.password, String(row.salt)),
            row.verifier as Uint8Array,
          )
        ) {
          res.writeHead(401).end();
          return true;
        }
        sessions.delete(session);
        const fresh = randomSecret();
        sessions.set(digest(fresh), Date.now() + ttl * 1000);
        res.writeHead(204, { "Set-Cookie": cookieHeader(fresh, ttl) }).end();
        return true;
      }
    }
    if (!valid) {
      res.writeHead(401).end();
      return true;
    }
    if (req.method === "POST" && path === "/admin/logout") {
      sessions.delete(session);
      res.writeHead(204, { "Set-Cookie": cookieHeader("", 0) }).end();
      return true;
    }
    if (
      req.method === "POST" &&
      (path === "/admin/pause" || path === "/admin/resume")
    ) {
      const input = z
        .strictObject({ id: z.number().int().positive() })
        .safeParse(await body(req, res, 512));
      if (res.writableEnded) return true;
      if (!input.success) {
        res.writeHead(400).end();
        return true;
      }
      const pause = path === "/admin/pause";
      const result = db
        .prepare(
          pause
            ? "UPDATE installations SET paused=? WHERE id=? AND revoked IS NULL AND paused IS NULL"
            : "UPDATE installations SET paused=NULL WHERE id=? AND revoked IS NULL AND paused IS NOT NULL",
        )
        .run(...(pause ? [now, input.data.id] : [input.data.id]));
      res.writeHead(result.changes ? 204 : 404).end();
      return true;
    }
    if (req.method === "GET" && path === "/admin/installations") {
      const offset = Number(
        new URL(req.url!, "http://localhost").searchParams.get("offset") ?? 0,
      );
      if (!Number.isSafeInteger(offset) || offset < 0) {
        res.writeHead(400).end();
        return true;
      }
      const stats = db
        .prepare(
          `SELECT count(*) AS total,count(revoked) AS revoked,count(paused) AS paused,
        count(CASE WHEN revoked IS NULL AND paused IS NULL AND expires>? THEN 1 END) AS valid,
        count(CASE WHEN created>=? THEN 1 END) AS today FROM installations`,
        )
        .get(now, Math.floor(now / 86400000) * 86400000);
      const rows = db
        .prepare(
          "SELECT id,created,last_seen,expires,revoked,paused FROM installations ORDER BY id DESC LIMIT 50 OFFSET ?",
        )
        .all(offset);
      json(res, { stats, rows });
      return true;
    }
    return false;
  };
}

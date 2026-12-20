import { createHash, randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { DatabaseSync } from "node:sqlite";

export const digest = (text: string) =>
  createHash("sha256").update(text).digest("hex");
export const randomSecret = () => randomBytes(32).toString("base64url");
export function installations(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS installations(
    id INTEGER PRIMARY KEY, environment TEXT UNIQUE NOT NULL, token_hash TEXT UNIQUE NOT NULL,
    created INTEGER NOT NULL, expires INTEGER NOT NULL, last_seen INTEGER, revoked INTEGER, paused INTEGER
  )`);
  // Keep historical revocations permanent when upgrading an existing database.
  if (
    !db
      .prepare("PRAGMA table_info(installations)")
      .all()
      .some((column) => column.name === "paused")
  )
    db.exec("ALTER TABLE installations ADD COLUMN paused INTEGER");
}

// Per-process fixed windows with a bounded number of distinct client keys.
export function limiter(max: number, windowMs: number) {
  const buckets = new Map<string, number>();
  let reset = Date.now() + windowMs;
  return (key: string, res: ServerResponse) => {
    const now = Date.now();
    if (now >= reset) {
      buckets.clear();
      reset = now + windowMs;
    }
    const used = buckets.get(key) ?? 0;
    if (used >= max || (!used && buckets.size >= 10000)) {
      res
        .writeHead(429, { "Retry-After": Math.ceil((reset - now) / 1000) })
        .end();
      return false;
    }
    buckets.set(key, used + 1);
    return true;
  };
}

export function json(res: ServerResponse, value: unknown) {
  res
    .writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    })
    .end(JSON.stringify(value));
}

export async function body(
  req: IncomingMessage,
  res: ServerResponse,
  limit: number,
): Promise<unknown> {
  if (req.headers["content-type"]?.split(";")[0] !== "application/json") {
    res.writeHead(415).end();
    return;
  }
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > limit) {
      res.writeHead(413, { Connection: "close" }).end();
      return;
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString());
  } catch {
    res.writeHead(400).end();
  }
}

import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const iso = (time: number) => new Date(time).toISOString().slice(0, 10);
const day = 86400000;
import { active, growth } from "./growth.js";
import { feedbackExamples, summarizeFeedback } from "./feedback.js";
const metrics = `count(DISTINCT CASE WHEN ${active} THEN environment END) AS active,
  coalesce(sum(count),0) AS calls,
  coalesce(sum(CASE WHEN result='success' THEN count ELSE 0 END),0) AS successes,
  coalesce(sum(CASE WHEN result='error' THEN count ELSE 0 END),0) AS errors`;

export function summarize(db: DatabaseSync, days: number, now = Date.now()) {
  const dates = Array.from({ length: days }, (_, i) =>
    iso(now - (days - i - 1) * day),
  );
  const range = [dates[0]!, iso(now)];
  const where = "FROM daily_usage WHERE day BETWEEN ? AND ?";
  db.exec("BEGIN");
  try {
    const total = db.prepare(`SELECT ${metrics} ${where}`).get(...range);
    const series = db
      .prepare(`SELECT day, ${metrics} ${where} GROUP BY day`)
      .all(...range);
    const trend = dates.map(
      (day) =>
        series.find((row) => row.day === day) ?? {
          day,
          active: 0,
          calls: 0,
          successes: 0,
          errors: 0,
        },
    );
    const commands = db
      .prepare(
        `SELECT command, sum(count) AS calls, count(DISTINCT environment) AS reach,
      sum(CASE WHEN result='error' THEN count ELSE 0 END) AS errors
      ${where} GROUP BY command ORDER BY calls DESC,command`,
      )
      .all(...range);
    const distribution = (column: "platform" | "version") =>
      db
        .prepare(
          `SELECT ${column} AS name,sum(count) AS calls ${where}
        GROUP BY ${column} ORDER BY calls DESC,name`,
        )
        .all(...range);
    return {
      total,
      trend,
      commands,
      platforms: distribution("platform"),
      versions: distribution("version"),
    };
  } finally {
    db.exec("ROLLBACK");
  }
}

// Example data stays isolated from the receiver, including its receipt table.
function examples() {
  const db = new DatabaseSync(":memory:");
  db.exec(
    "CREATE TABLE daily_usage(environment,day,version,platform,command,result,count)",
  );
  const add = db.prepare("INSERT INTO daily_usage VALUES(?,?,?,?,?,?,?)");
  const names = [
    "skills list",
    "system status",
    "skills install",
    "preferences list",
    "skills update",
    "preferences add",
    "skills uninstall",
  ];
  const now = Date.now();
  for (let i = 0; i < 90; i++) {
    const date = iso(now - i * day);
    const n = Math.floor(
      84 - i * 0.62 + 12 * Math.cos(i * 1.76) + 9 * Math.sin(i * 0.7),
    );
    for (let j = 0; j < n; j++) {
      const id =
        j < 5
          ? 2000 + i * 5 + j
          : j < 14
            ? 2000 + (i + (j < 9 ? 1 : 7)) * 5 + (j % 4)
            : (j * 13 + i * 7) % 151;
      const index = (id + i) % 16;
      add.run(
        id,
        date,
        i > 45 || id % 7 === 0 ? "0.1.0" : id % 4 ? "0.3.0" : "0.2.0",
        id % 10 < 5 ? "win32" : id % 10 < 8 ? "darwin" : "linux",
        names[index < 6 ? 0 : index < 9 ? 1 : index < 12 ? 2 : index - 9]!,
        (id + i) % 41 === 0 ? "error" : "success",
        1 + ((id + i * 3) % 9),
      );
    }
  }
  return db;
}

export function dashboard(
  db: DatabaseSync,
  config?: {
    origin: URL;
    endpoint: string | null;
    endpointRequiresEnv?: boolean;
  },
) {
  const assets = new Map([
    ["/", "index.html"],
    ["/app.js", "app.js"],
    ["/style.css", "style.css"],
  ]);
  return createServer({ requestTimeout: 10000 }, (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    );
    if (
      req.headers.host !==
        (config?.origin.host ?? "127.0.0.1:" + req.socket.localPort) ||
      (req.headers.origin &&
        req.headers.origin !==
          (config?.origin.origin ?? "http://" + req.headers.host)) ||
      (req.headers["sec-fetch-site"] === "cross-site" && req.url !== "/")
    )
      return res.writeHead(403).end();
    try {
      const url = new URL(req.url!, "http://localhost");
      if (req.method !== "GET") return res.writeHead(405).end();
      const report = url.pathname;
      if (
        report === "/stats" ||
        report === "/growth" ||
        report === "/feedback"
      ) {
        const compare = report === "/growth";
        const isFeedback = report === "/feedback";
        const days = Number(url.searchParams.get("days") ?? 30);
        if (!(compare ? [7, 30] : [7, 30, 90]).includes(days))
          return res.writeHead(400).end();
        const demo = url.searchParams.get("demo") === "1";
        const source = demo
          ? isFeedback
            ? feedbackExamples()
            : examples()
          : db;
        try {
          const response = JSON.stringify({
            demo,
            endpoint: config?.endpoint ?? null,
            endpointRequiresEnv: config?.endpointRequiresEnv ?? false,
            ...(compare
              ? growth(source, days)
              : isFeedback
                ? summarizeFeedback(source, days)
                : summarize(source, days)),
          });
          return res
            .writeHead(200, { "Content-Type": "application/json" })
            .end(response);
        } finally {
          if (demo) source.close();
        }
      }
      const asset = assets.get(url.pathname);
      if (!asset) return res.writeHead(404).end();
      const mime =
        asset === "app.js"
          ? "text/javascript"
          : asset === "style.css"
            ? "text/css"
            : "text/html";
      const content = readFileSync(
        new URL("../../server/public/" + asset, import.meta.url),
      );
      res
        .writeHead(200, { "Content-Type": mime + "; charset=utf-8" })
        .end(content);
    } catch {
      res.writeHead(503).end();
    }
  });
}

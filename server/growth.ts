import type { DatabaseSync } from "node:sqlite";

const day = 86_400_000;
const date = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const active = "result='success' AND command <> 'preferences list'";

// Leave one complete UTC day for delayed batches. No IDs leave SQLite.
export function growth(db: DatabaseSync, days: number, now = Date.now()) {
  const at = (offset: number) => date(now - offset * day);
  const start = at(days + 1),
    end = at(2),
    prior = at(2 * days + 1),
    priorEnd = at(days + 2);
  const history = at(89);
  db.exec("BEGIN");
  try {
    const earliest = db
      .prepare(
        "SELECT min(day) AS first FROM daily_usage WHERE day BETWEEN ? AND ?",
      )
      .get(history, end)?.first;
    const comparable = typeof earliest === "string" && earliest <= prior;
    const summary =
      db.prepare(`SELECT count(DISTINCT CASE WHEN ${active} THEN environment END) AS active,
      coalesce(sum(count),0) AS calls FROM daily_usage WHERE day BETWEEN ? AND ?`);
    const daily = db
      .prepare(
        `SELECT day, count(DISTINCT CASE WHEN ${active} THEN environment END) AS active,
      sum(count) AS calls FROM daily_usage WHERE day BETWEEN ? AND ? GROUP BY day`,
      )
      .all(start, end);
    const cohorts = db
      .prepare(
        `WITH visits AS (
      SELECT DISTINCT environment, day FROM daily_usage WHERE day BETWEEN ? AND ? AND ${active}
    ), firsts AS (SELECT environment,min(day) AS first FROM visits GROUP BY environment)
    SELECT first,count(*) AS added,count(d1.day) AS d1,count(d7.day) AS d7
    FROM firsts f
    LEFT JOIN visits d1 ON d1.environment=f.environment AND d1.day=date(f.first,'+1 day')
    LEFT JOIN visits d7 ON d7.environment=f.environment AND d7.day=date(f.first,'+7 days')
    GROUP BY first ORDER BY first`,
      )
      .all(history, end);
    const sum = (from: string, to: string, key = "added") =>
      cohorts.reduce(
        (n, row) =>
          String(row.first) >= from && String(row.first) <= to
            ? n + Number(row[key])
            : n,
        0,
      );
    const period = (from: string, to: string) => ({
      start: from,
      end: to,
      ...summary.get(from, to),
      added: sum(from, to),
      cumulative: sum(history, to),
    });
    const trend = Array.from({ length: days }, (_, i) => {
      const day = at(days + 1 - i);
      const row = daily.find((item) => item.day === day);
      return {
        day,
        active: row?.active ?? 0,
        calls: row?.calls ?? 0,
        added: sum(day, day),
        cumulative: sum(history, day),
      };
    });
    // Both retention rates use the same cohort, all with a complete D+7.
    const cohortStart = at(days + 8),
      cohortEnd = at(9);
    const retention = {
      start: cohortStart,
      end: cohortEnd,
      base: sum(cohortStart, cohortEnd),
      d1: sum(cohortStart, cohortEnd, "d1"),
      d7: sum(cohortStart, cohortEnd, "d7"),
    };
    const commands = db
      .prepare(
        `SELECT command,
      sum(CASE WHEN day>=? THEN count ELSE 0 END) AS calls,
      sum(CASE WHEN day<? THEN count ELSE 0 END) AS previous
      FROM daily_usage WHERE day BETWEEN ? AND ? GROUP BY command ORDER BY calls DESC,command`,
      )
      .all(start, start, prior, end);
    return {
      history,
      comparable,
      total: period(start, end),
      previous: period(prior, priorEnd),
      trend,
      commands,
      retention,
    };
  } finally {
    db.exec("ROLLBACK");
  }
}

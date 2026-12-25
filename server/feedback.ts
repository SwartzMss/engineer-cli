import { DatabaseSync } from "node:sqlite";

const iso = (time: number) => new Date(time).toISOString().slice(0, 10);
const day = 86_400_000;

function hasFeedbackTable(db: DatabaseSync) {
  return Boolean(
    db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='feedback_reports'",
      )
      .get(),
  );
}

function parseList(raw: unknown): string[] {
  if (typeof raw !== "string" || !raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

export function summarizeFeedback(
  db: DatabaseSync,
  days: number,
  now = Date.now(),
) {
  const dates = Array.from({ length: days }, (_, i) =>
    iso(now - (days - i - 1) * day),
  );
  if (!hasFeedbackTable(db)) {
    return {
      total: { reports: 0, environments: 0, cli: 0, skill: 0, high: 0 },
      trend: dates.map((d) => ({ day: d, reports: 0, high: 0 })),
      targets: [],
      categories: [],
      recent: [],
    };
  }
  const range = [dates[0]!, iso(now)];
  const where = "FROM feedback_reports WHERE day BETWEEN ? AND ?";
  db.exec("BEGIN");
  try {
    const total = db
      .prepare(
        `SELECT count(*) AS reports,
          count(DISTINCT environment) AS environments,
          coalesce(sum(CASE WHEN target_type='cli' THEN 1 ELSE 0 END), 0) AS cli,
          coalesce(sum(CASE WHEN target_type='skill' THEN 1 ELSE 0 END), 0) AS skill,
          coalesce(sum(CASE WHEN severity='high' THEN 1 ELSE 0 END), 0) AS high
        ${where}`,
      )
      .get(...range);
    const series = db
      .prepare(
        `SELECT day, count(*) AS reports,
          coalesce(sum(CASE WHEN severity='high' THEN 1 ELSE 0 END), 0) AS high
        ${where} GROUP BY day`,
      )
      .all(...range);
    const trend = dates.map(
      (d) =>
        series.find((row) => row.day === d) ?? {
          day: d,
          reports: 0,
          high: 0,
        },
    );
    const targetRows = db
      .prepare(
        `SELECT target_type, target,
          count(*) AS reports,
          count(DISTINCT environment) AS environments,
          coalesce(sum(CASE WHEN severity='high' THEN 1 ELSE 0 END), 0) AS high
        ${where}
        GROUP BY target_type, target
        ORDER BY reports DESC, high DESC, target
        LIMIT 25`,
      )
      .all(...range);
    const topCategoryQuery = db.prepare(
      `SELECT category, count(*) AS n
      ${where} AND target_type=? AND target=?
      GROUP BY category ORDER BY n DESC, category LIMIT 1`,
    );
    const targets = targetRows.map((row) => {
      const top = topCategoryQuery.get(
        ...range,
        String(row.target_type),
        String(row.target),
      );
      return {
        target_type: String(row.target_type),
        target: String(row.target),
        reports: Number(row.reports),
        environments: Number(row.environments),
        high: Number(row.high),
        top_category: top ? String(top.category) : "other",
      };
    });
    const categories = db
      .prepare(
        `SELECT category, count(*) AS reports
        ${where} GROUP BY category ORDER BY reports DESC, category`,
      )
      .all(...range)
      .map((row) => ({
        category: String(row.category),
        reports: Number(row.reports),
      }));
    const recent = db
      .prepare(
        `SELECT day, version, platform, target_type, target, category, severity,
          summary, suggestion, commands, retries, error_codes
        ${where}
        ORDER BY received DESC, day DESC
        LIMIT 50`,
      )
      .all(...range)
      .map((row) => ({
        day: String(row.day),
        version: String(row.version),
        platform: String(row.platform),
        target_type: String(row.target_type),
        target: String(row.target),
        category: String(row.category),
        severity: String(row.severity),
        summary: String(row.summary),
        suggestion: String(row.suggestion),
        commands: parseList(row.commands),
        retries:
          row.retries === null || row.retries === undefined
            ? null
            : Number(row.retries),
        error_codes: parseList(row.error_codes),
      }));
    return { total, trend, targets, categories, recent };
  } finally {
    db.exec("ROLLBACK");
  }
}

export function feedbackExamples(now = Date.now()) {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE feedback_reports(
    environment TEXT NOT NULL,
    feedback_id TEXT NOT NULL,
    day TEXT NOT NULL,
    received INTEGER NOT NULL,
    version TEXT NOT NULL,
    platform TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target TEXT NOT NULL,
    category TEXT NOT NULL,
    severity TEXT NOT NULL,
    summary TEXT NOT NULL,
    suggestion TEXT NOT NULL,
    commands TEXT NOT NULL,
    retries INTEGER,
    error_codes TEXT NOT NULL,
    PRIMARY KEY(environment, feedback_id)
  )`);
  const insert = db.prepare(
    "INSERT INTO feedback_reports VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
  );
  const samples: ReadonlyArray<{
    env: string;
    daysAgo: number;
    targetType: "cli" | "skill";
    target: string;
    category: string;
    severity: "low" | "medium" | "high";
    summary: string;
    suggestion: string;
    commands: string[];
    retries: number | null;
    errorCodes: string[];
  }> = [
    {
      env: "demo-1",
      daysAgo: 0,
      targetType: "cli",
      target: "ppt build",
      category: "repeated_retries",
      severity: "high",
      summary: "构建标准版式时因侧栏与列表字段混用连续触发 3 次 PPT_SPEC_INVALID。",
      suggestion:
        "在错误提示中直接返回冲突字段路径和推荐拆分示例，并在 pptx Skill 首页增加常见互斥字段对照表。",
      commands: ["ppt build"],
      retries: 3,
      errorCodes: ["PPT_SPEC_INVALID"],
    },
    {
      env: "demo-2",
      daysAgo: 1,
      targetType: "skill",
      target: "code-review",
      category: "too_many_roundtrips",
      severity: "medium",
      summary: "遇到超大 diff 文件时，Agent 多次分片调用 review extract-patch 才定位到目标函数。",
      suggestion:
        "为 review extract-patch 增加按行号范围或 hunk 索引筛选参数，减少无效字节分片读取。",
      commands: ["review prepare", "review extract-patch"],
      retries: 2,
      errorCodes: [],
    },
    {
      env: "demo-3",
      daysAgo: 2,
      targetType: "skill",
      target: "engineer-cli",
      category: "skill_ambiguity",
      severity: "medium",
      summary: "全局参数 --yes 误放在子命令之后导致写操作报错重试。",
      suggestion:
        "在参数错误 hint 中明确提示全局选项需放在第一个命令域之前，并给出修正后的命令模板。",
      commands: ["skills install"],
      retries: 2,
      errorCodes: ["INVALID_ARGUMENTS"],
    },
    {
      env: "demo-1",
      daysAgo: 4,
      targetType: "cli",
      target: "system capabilities",
      category: "missing_capability",
      severity: "low",
      summary: "首次初始化仍需分别调用 system capabilities 和 preferences list 两次往返。",
      suggestion:
        "评估提供可选的 agent context 聚合只读命令，一次返回命令清单与个人偏好摘要。",
      commands: ["system capabilities", "preferences list"],
      retries: 0,
      errorCodes: [],
    },
    {
      env: "demo-4",
      daysAgo: 6,
      targetType: "cli",
      target: "ppt qa",
      category: "output_bloat",
      severity: "medium",
      summary: "多页演示稿全部通过检查时，qa JSON 仍返回逐页完整明细占用较多上下文。",
      suggestion:
        "增加 --summary-only 参数或默认折叠无问题页面的冗余字段，仅保留 reviewPages 详情。",
      commands: ["ppt qa"],
      retries: 0,
      errorCodes: [],
    },
  ];
  samples.forEach((sample, index) => {
    const ts = now - sample.daysAgo * day - index * 60_000;
    insert.run(
      sample.env,
      "demo-feedback-" + (index + 1),
      iso(ts),
      ts,
      "0.1.0",
      index % 2 === 0 ? "win32" : "darwin",
      sample.targetType,
      sample.target,
      sample.category,
      sample.severity,
      sample.summary,
      sample.suggestion,
      JSON.stringify(sample.commands),
      sample.retries,
      JSON.stringify(sample.errorCodes),
    );
  });
  return db;
}

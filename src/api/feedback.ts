import { z } from "zod";

export const feedbackTargetTypes = ["cli", "skill"] as const;
export type FeedbackTargetType = (typeof feedbackTargetTypes)[number];

export const feedbackCategories = [
  "repeated_retries",
  "too_many_roundtrips",
  "skill_ambiguity",
  "output_bloat",
  "missing_capability",
  "slow_execution",
  "other",
] as const;
export type FeedbackCategory = (typeof feedbackCategories)[number];

export const feedbackSeverities = ["low", "medium", "high"] as const;
export type FeedbackSeverity = (typeof feedbackSeverities)[number];

const tokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export const feedbackTargetPattern = /^[a-z0-9][a-z0-9 _/-]{0,63}$/;
export const feedbackCommandPattern = /^[a-z0-9][a-z0-9 -]{0,63}$/;
export const feedbackErrorCodePattern = /^[A-Z0-9_]{2,64}$/;

export const feedbackItem = z.strictObject({
  feedback_id: z.uuid(),
  day: z.iso.date(),
  version: z
    .string()
    .max(40)
    .regex(/^\d+\.\d+\.\d+$/),
  platform: z.enum(["win32", "darwin", "linux", "other"]),
  target_type: z.enum(feedbackTargetTypes),
  target: z.string().trim().min(1).max(64).regex(feedbackTargetPattern),
  category: z.enum(feedbackCategories),
  severity: z.enum(feedbackSeverities),
  summary: z.string().trim().min(4).max(240),
  suggestion: z.string().trim().min(4).max(800),
  commands: z
    .array(z.string().trim().min(1).max(64).regex(feedbackCommandPattern))
    .max(8)
    .optional(),
  retries: z.number().int().min(0).max(99).optional(),
  error_codes: z
    .array(z.string().trim().regex(feedbackErrorCodePattern))
    .max(8)
    .optional(),
});

export type FeedbackItem = z.infer<typeof feedbackItem>;

export const feedbackSubmission = z.strictObject({
  schema: z.literal(1),
  environment_id: z.uuid(),
  items: z.array(feedbackItem).min(1).max(20),
});

export type FeedbackSubmission = z.infer<typeof feedbackSubmission>;

export const maxFeedbackBytes = 64 * 1024;

const blockedRules: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  {
    label: "private key block",
    pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/,
  },
  {
    label: "Bearer token",
    pattern: /\bBearer\s+[A-Za-z0-9._~+/-]{16,}/i,
  },
  {
    label: "access token or API key",
    pattern:
      /\b(?:ghp|gho|ghu|ghs|ghr|github_pat|glpat|xoxb|xoxp|AKIA|sk-)[A-Za-z0-9_-]{12,}/,
  },
];

const warningRules: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  {
    label: "local user home path",
    pattern:
      /(?:^|[\s"'`(])(?:\/Users\/[^\s"'`)]+|\/home\/[^\s"'`)]+|[A-Za-z]:\\Users\\[^\s"'`)]+)/,
  },
  {
    label: "email address",
    pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/,
  },
  {
    label: "URL with query parameters or embedded credentials",
    pattern: /https?:\/\/[^\s]*[?@][^\s]*/,
  },
];

export function detectSensitiveContent(texts: readonly string[]): {
  blocked: string[];
  warnings: string[];
} {
  const joined = texts.join("\n");
  const blocked = blockedRules
    .filter((rule) => rule.pattern.test(joined))
    .map((rule) => rule.label);
  const warnings = warningRules
    .filter((rule) => rule.pattern.test(joined))
    .map((rule) => rule.label);
  return { blocked, warnings };
}

export async function deliverFeedback(
  endpoint: string,
  payload: FeedbackSubmission,
  token: string,
) {
  const response = await fetch(endpoint, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(4000),
    headers: {
      "content-type": "application/json",
      authorization: "Bearer " + tokenSchema.parse(token),
    },
    body: JSON.stringify(feedbackSubmission.parse(payload)),
  });
  await response.body?.cancel();
  return response.status;
}

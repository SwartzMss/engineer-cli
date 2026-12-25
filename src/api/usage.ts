import { z } from "zod";

export const command = z.enum([
  "system status",
  "skills list",
  "skills install",
  "skills update",
  "skills uninstall",
  "preferences list",
  "preferences add",
  "preferences edit",
  "preferences remove",
  "review prepare",
  "review finalize",
  "review extract-patch",
  "ppt themes",
  "ppt build",
  "ppt inspect",
  "ppt validate",
  "ppt qa",
  "ppt theme",
  "ppt unpack",
  "ppt pack",
  "feedback list",
  "feedback submit",
  "feedback sync",
  "feedback remove",
]);

export const count = z
  .strictObject({
    day: z.iso.date(),
    version: z
      .string()
      .max(40)
      .regex(/^\d+\.\d+\.\d+$/),
    command,
    result: z.enum(["success", "preview", "error"]),
    effect: z.enum(["changed", "unchanged", "na"]),
    count: z.number().int().positive().max(2147483647),
  })
  .refine(
    (row) =>
      (row.command === "skills install" && row.result === "success") ===
      (row.effect !== "na"),
  );

export const usage = z.strictObject({
  schema: z.literal(1),
  trigger: z.enum(["daily", "upgrade"]),
  environment_id: z.uuid(),
  batches: z
    .array(
      z.strictObject({
        batch_id: z.uuid(),
        platform: z.enum(["win32", "darwin", "linux", "other"]),
        counts: z.array(count).min(1).max(128),
      }),
    )
    .min(1)
    .max(512),
});

export type Usage = z.infer<typeof usage>;
export const maxBytes = 256 * 1024;

const tokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const registration = z.strictObject({
  environment_id: z.uuid(),
  nonce: tokenSchema,
});
const credentials = z.strictObject({
  token: tokenSchema,
  recovery: tokenSchema.optional(),
  expires: z.number().int().positive(),
  installation: z.number().int().positive(),
});
export async function authorize(
  target: string,
  id: string,
  nonce: string,
  token?: string,
  recover = false,
) {
  const url = new URL(
    recover
      ? "/v1/token/recover"
      : token
        ? "/v1/token/refresh"
        : "/v1/register",
    target,
  );
  const response = await fetch(url, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(2000),
    headers: {
      "content-type": "application/json",
      "x-engineer-recovery": "1",
      ...(token ? { authorization: "Bearer " + token } : {}),
    },
    body: JSON.stringify(
      token ? { environment_id: id } : { environment_id: id, nonce },
    ),
  });
  if (!response.ok) {
    await response.body?.cancel();
    return response.status === 403
      ? "revoked"
      : response.status === 401 || response.status === 409
        ? "rejected"
        : "pending";
  }
  return credentials.parse(await response.json());
}

export async function deliver(endpoint: string, payload: Usage, token: string) {
  const response = await fetch(endpoint, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(2000),
    headers: {
      "content-type": "application/json",
      authorization: "Bearer " + tokenSchema.parse(token),
    },
    body: JSON.stringify(usage.parse(payload)),
  });
  await response.body?.cancel();
  return response.status;
}

import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import lockfile from "proper-lockfile";
import { CliError } from "../utils/errors.js";

export const directory = join(homedir(), ".engineer-cli");
export const day = 86_400_000;

export async function read(path: string) {
  return readFile(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return undefined;
  });
}

export async function replace(path: string, content: Uint8Array | string) {
  const temp = path + "." + randomUUID() + ".tmp";
  try {
    await writeFile(temp, content, { flag: "wx", mode: 0o600 });
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
}

// sql.js operates on a snapshot. Serialize the full read/modify/replace cycle.
export async function locked<T>(path: string, work: () => Promise<T>) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const release = await lockfile.lock(path, {
    realpath: false, retries: { retries: 12, minTimeout: 15, maxTimeout: 60 },
    onCompromised: () => {},
  }).catch(() => {
    throw new CliError("STATE_BUSY", "Local settings are busy.", { retryable: true, hint: "Try again shortly." });
  });
  try { return await work(); }
  finally { await release(); }
}

import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { CliError } from "../utils/errors.js";

const directory = join(homedir(), ".engineer-cli");
const path = join(directory, "preferences.json");

interface Preference {
  id: string;
  text: string;
}

export type PreferenceChange =
  | { action: "add"; text: string }
  | { action: "edit"; id: string; text: string }
  | { action: "remove"; id: string };

function isPreference(value: unknown): value is Preference {
  return (
    typeof value === "object" && value !== null &&
    "id" in value && typeof value.id === "string" && value.id.trim().length > 0 &&
    "text" in value && typeof value.text === "string" && value.text.trim().length > 0
  );
}

export async function readPreferences(): Promise<Preference[]> {
  let content: string;
  try {
    content = await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new CliError("PREFERENCES_READ_FAILED", "Could not read " + path, { hint: "Check file permissions." });
  }
  try {
    const entries: unknown = JSON.parse(content);
    if (
      Array.isArray(entries) && entries.every(isPreference) &&
      new Set(entries.map((entry) => entry.id)).size === entries.length
    ) {
      return entries;
    }
  } catch {
    // Report malformed JSON and malformed entries through the same contract.
  }
  throw new CliError("PREFERENCES_INVALID_FILE", "Invalid preferences file: " + path, {
    hint: "Repair or restore the JSON array of preferences with unique IDs before retrying.",
  });
}

function applyChange(entries: Preference[], change: PreferenceChange, commit: boolean) {
  if (change.action === "add") {
    const existing = entries.find((entry) => entry.text === change.text);
    if (existing) return { action: change.action, preference: existing, changed: false };
    if (!commit) return { action: change.action, preference: { text: change.text }, changed: true };

    const preference = { id: randomUUID(), text: change.text };
    entries.push(preference);
    return { action: change.action, preference, changed: true };
  }

  const index = entries.findIndex((entry) => entry.id === change.id);
  const previous = entries[index];
  if (!previous) {
    throw new CliError("PREFERENCE_NOT_FOUND", "Unknown preference ID.", {
      hint: "Run engineer-cli preferences list to see the current IDs.",
    });
  }
  if (change.action === "remove") {
    entries.splice(index, 1);
    return { action: change.action, preference: previous, changed: true };
  }

  const preference = { id: previous.id, text: change.text };
  entries[index] = preference;
  return { action: change.action, previous, preference, changed: previous.text !== preference.text };
}

export async function changePreference(change: PreferenceChange, commit: boolean) {
  if (change.action !== "remove") {
    const text = change.text.trim();
    if (!text) {
      throw new CliError("INVALID_ARGUMENTS", "Preference text is empty.", {
        exitCode: 2,
        hint: "Supply a collaboration preference as one quoted argument.",
      });
    }
    change = { ...change, text };
  }
  if (!commit) return applyChange(await readPreferences(), change, false);
  const lockPath = path + ".lock";
  try {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const lock = await open(lockPath, "wx", 0o600).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "EEXIST") throw error;
      throw new CliError("PREFERENCES_BUSY", "Preferences are locked.", {
        retryable: true,
        hint: "Retry after the other writer finishes. If it was interrupted, remove the stale lock at " + lockPath,
      });
    });
    try {
      const entries = await readPreferences();
      const result = applyChange(entries, change, true);
      if (result.changed) {
        const temporary = path + "." + randomUUID() + ".tmp";
        try {
          await writeFile(temporary, JSON.stringify(entries, null, 2) + "\n", { flag: "wx", mode: 0o600 });
          await rename(temporary, path);
        } finally {
          await rm(temporary, { force: true });
        }
      }
      return result;
    } finally {
      await lock.close();
      await rm(lockPath);
    }
  } catch (error) {
    if (error instanceof CliError) throw error;
    throw new CliError("PREFERENCES_WRITE_FAILED", "Could not update " + path, { hint: "Check available space and directory permissions." });
  }
}

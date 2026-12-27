import { lstat, open, readFile, realpath, unlink } from "node:fs/promises";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CliError } from "../utils/errors.js";
import { runCommand } from "../utils/process/run-command.js";
import { normalizeRegistry, settings as maintenanceSettings } from "./maintenance.js";

const require = createRequire(import.meta.url);
const { name: packageName } = require("../../package.json") as { name: string };
const packageDir = fileURLToPath(new URL("../..", import.meta.url));
const stableVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const changelogUrl = "https://github.com/SwartzMss/engineer-cli/blob/main/CHANGELOG.md";

function parseVersion(value: unknown): bigint[] {
  const match = typeof value === "string" && stableVersion.exec(value);
  if (!match) {
    throw new CliError("UPDATE_INVALID_VERSION", "Expected a stable npm version (major.minor.patch).", {
      hint: "Check the installed version and the registry's latest dist-tag.",
    });
  }
  return match.slice(1).map((part) => BigInt(part));
}

function isNewer(candidate: string, installed: string): boolean {
  const latest = parseVersion(candidate);
  const current = parseVersion(installed);
  const firstDifference = latest.findIndex((part, index) => part !== current[index]);
  return firstDifference >= 0 && latest[firstDifference]! > current[firstDifference]!;
}

function createNpm(timeoutMs: number) {
  // The standard Windows npm launcher is a .cmd script. Invoke its JS entry
  // point with Node directly so neither platform needs a shell.
  const windows = process.platform === "win32";
  const executable = windows ? process.execPath : "npm";
  const entry = windows
    ? [join(dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js")]
    : [];

  return async (args: string[], code: string, hint: string): Promise<string> => {
    const writesPackage = args[0] === "install";
    const result = await runCommand(executable, [...entry, ...args], {
      cwd: homedir(),
      // Let npm finish or roll back local changes after a fetch failure.
      ...(writesPackage ? {} : { timeoutMs }),
    }).catch(() => undefined);
    if (result?.exitCode !== 0) {
      throw new CliError(code, result?.timedOut ? "npm timed out." : `npm ${args[0]} failed.`, { hint });
    }
    return result.stdout.trim();
  };
}

async function installedVersion(directory: string): Promise<string> {
  const content = await readFile(join(directory, "package.json"), "utf8");
  return (JSON.parse(content) as { version: string }).version;
}

export async function prepareUpdate(timeoutMs: number, explicitRegistry?: string) {
  const saved = explicitRegistry === undefined
    ? await maintenanceSettings().catch(() => undefined)
    : undefined;
  const registry = explicitRegistry !== undefined
    ? normalizeRegistry(explicitRegistry)
    : normalizeRegistry(saved?.registry);
  const registryArgs = registry ? [`--registry=${registry}`] : [];
  const npm = createNpm(timeoutMs);
  const installHint = "Check npm, the active global prefix, and permissions, then retry or reinstall with npm.";
  const registryHint = "Check npm's registry settings for this package and verify connectivity and authentication.";
  const root = await npm(["root", "--global"], "UPDATE_NPM_UNAVAILABLE", installHint);
  const target = join(root, packageName);

  const entry = isAbsolute(root) ? await lstat(target).catch(() => undefined) : undefined;
  const matchesPath = entry &&
    await realpath(target).catch(() => undefined) === await realpath(packageDir);
  if (!entry?.isDirectory() || !matchesPath) {
    const sourceLink = entry?.isSymbolicLink() && matchesPath;
    throw new CliError("UPDATE_UNSUPPORTED_INSTALL", "This copy of engineer-cli is outside npm's active global installation.", {
      hint: sourceLink
        ? "Update and rebuild the linked source checkout, or install @swartzmss/engineer-cli globally from npm to use system update."
        : "Run a global npm package installation with the matching Node.js and npm prefix. For a source checkout, update and rebuild it directly.",
    });
  }

  const currentVersion = await installedVersion(target);
  const published = await npm([
    "view", `${packageName}@latest`, "version", "--json", "--global",
    "--prefer-online", ...registryArgs,
  ], "UPDATE_CHECK_FAILED", registryHint);
  let latestVersion: unknown;
  try {
    latestVersion = JSON.parse(published);
  } catch {
    throw new CliError("UPDATE_INVALID_VERSION", "npm returned invalid version metadata.", { hint: registryHint });
  }
  if (typeof latestVersion !== "string") {
    throw new CliError("UPDATE_INVALID_VERSION", "npm returned invalid version metadata.", { hint: registryHint });
  }
  const plan = {
    currentVersion,
    latestVersion,
    changelogUrl,
    ...(registry ? { registry } : {}),
    updateAvailable: isNewer(latestVersion, currentVersion),
  };

  return {
    plan,
    async install() {
      if (!plan.updateAvailable) return { ...plan, updated: false };

      const lockPath = join(root, ".engineer-cli-update.lock");
      const lock = await open(lockPath, "wx").catch((error: NodeJS.ErrnoException) => {
        if (error.code === "EEXIST") {
          throw new CliError("UPDATE_IN_PROGRESS", "Another engineer-cli update holds the install lock.", {
            hint: "Retry after the update finishes. If it was interrupted, remove the stale .engineer-cli-update.lock file from npm's global node_modules directory.",
          });
        }
        throw new CliError("UPDATE_INSTALL_FAILED", "Could not create the npm update lock.", { hint: installHint });
      });
      try {
        const installedBeforeUpdate = await installedVersion(target);
        const result = { ...plan, currentVersion: installedBeforeUpdate };
        if (!isNewer(latestVersion, installedBeforeUpdate)) {
          return { ...result, updateAvailable: false, updated: false };
        }
        await npm([
          "install", "--global", `${packageName}@${latestVersion}`,
          "--ignore-scripts", "--engine-strict", "--no-audit", "--no-fund",
          "--fetch-retries=0", `--fetch-timeout=${timeoutMs}`, ...registryArgs,
        ], "UPDATE_INSTALL_FAILED", installHint);
        const installed = await installedVersion(target).catch(() => undefined);
        if (installed !== latestVersion) {
          throw new CliError("UPDATE_INSTALL_FAILED", "The installed version could not be verified.", { hint: installHint });
        }
        return { ...result, updated: true, installedVersion: installed };
      } finally {
        await lock.close();
        await unlink(lockPath);
      }
    },
  };
}

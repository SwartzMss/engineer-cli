import {
  cp, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CliError } from "../../../utils/errors.js";
import type { WriteOperation } from "../../../utils/safety/write.js";

const SOURCE_DIR = fileURLToPath(new URL("../../../../skills/", import.meta.url));
const PACKAGE_URL = new URL("../../../../package.json", import.meta.url);
const MARKER = ".engineer-cli-managed.json";

type Scope = "global" | "project";
type Status = "installed" | "not-installed" | "conflict";
type Target = { scope: Scope; directory: string };
type Options = { scope?: string; workspace?: string };
type Skill = { name: string; description: string; source: string };
type RecordFile = {
  managedBy: "engineer-cli";
  skillName: string;
  packageVersion: string;
};
type State = { status: Status; version?: string };

function error(code: string, message: string, hint: string, details?: unknown): never {
  throw new CliError(code, message, {
    hint,
    exitCode: 2,
    ...(details === undefined ? {} : { details }),
  });
}

function isMissing(value: unknown): boolean {
  return value !== null && typeof value === "object" &&
    "code" in value && value.code === "ENOENT";
}

function frontmatterValue(content: string, key: string): string | undefined {
  const frontmatter = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  const match = frontmatter?.[1]?.match(new RegExp("^" + key + ":\\s*(.*?)\\s*$", "m"));
  if (!match?.[1]) return undefined;
  const value = match[1].trim();
  return value.length >= 2 &&
    ((value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'")))
    ? value.slice(1, -1)
    : value;
}

async function packageVersion(): Promise<string> {
  const info = JSON.parse(await readFile(PACKAGE_URL, "utf8")) as { version?: unknown };
  if (typeof info.version !== "string" || !info.version) {
    throw new CliError("SKILL_PACKAGE_INVALID", "The engineer-cli package version is missing.");
  }
  return info.version;
}

async function packagedSkills(): Promise<Skill[]> {
  let entries: import("node:fs").Dirent[];
  try {
    entries = await readdir(SOURCE_DIR, { withFileTypes: true });
  } catch (cause) {
    if (!isMissing(cause)) throw cause;
    throw new CliError("SKILL_PACKAGE_MISSING", "The package does not contain skills/.",
      { hint: "Reinstall an engineer-cli package that includes the Skills directory." });
  }

  const skills: Skill[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const source = join(SOURCE_DIR, entry.name);
    let content: string;
    try {
      content = await readFile(join(source, "SKILL.md"), "utf8");
    } catch (cause) {
      if (isMissing(cause)) continue;
      throw cause;
    }

    const name = frontmatterValue(content, "name");
    if (name !== entry.name) {
      throw new CliError("SKILL_PACKAGE_INVALID",
        "Skill directory and SKILL.md name do not match.",
        { details: { directory: entry.name, declaredName: name ?? null } });
    }
    skills.push({
      name,
      description: frontmatterValue(content, "description") ?? "No description provided.",
      source,
    });
  }

  skills.sort((left, right) => left.name.localeCompare(right.name));
  if (skills.length === 0) {
    throw new CliError("SKILL_PACKAGE_EMPTY", "No valid Skills were found in the package.");
  }
  return skills;
}

async function targetDirectory(options: Options): Promise<Target> {
  const scope = options.scope ?? "global";
  if (scope !== "global" && scope !== "project") {
    error("SKILL_SCOPE_INVALID", "Unsupported Skill scope.", 'Use "--scope global" or "--scope project".');
  }

  if (scope === "global") {
    if (options.workspace) {
      error("SKILL_WORKSPACE_NOT_ALLOWED", "--workspace requires project scope.",
        'Use "--scope project --workspace <path>", or omit --workspace for global installation.');
    }
    return { scope, directory: join(homedir(), ".trae-cn", "skills") };
  }

  const workspace = resolve(options.workspace || process.cwd());
  let info: Awaited<ReturnType<typeof stat>>;
  try {
    info = await stat(workspace);
  } catch (cause) {
    if (isMissing(cause)) {
      error("SKILL_WORKSPACE_NOT_FOUND", "The project workspace does not exist.",
        "Provide an existing directory with --workspace.", { workspace });
    }
    throw cause;
  }
  if (!info.isDirectory()) {
    error("SKILL_WORKSPACE_INVALID", "The project workspace is not a directory.",
      "Provide an existing directory with --workspace.", { workspace });
  }
  return { scope, directory: join(workspace, ".trae", "skills") };
}

async function state(root: string, name: string): Promise<State> {
  const directory = join(root, name);
  let info;
  try {
    info = await lstat(directory);
  } catch (cause) {
    if (isMissing(cause)) return { status: "not-installed" };
    throw cause;
  }
  if (!info.isDirectory() || info.isSymbolicLink()) return { status: "conflict" };

  try {
    const marker = join(directory, MARKER);
    const markerInfo = await lstat(marker);
    if (!markerInfo.isFile() || markerInfo.isSymbolicLink()) return { status: "conflict" };
    const record = JSON.parse(await readFile(marker, "utf8")) as Partial<RecordFile> | null;
    if (record?.managedBy !== "engineer-cli" || record.skillName !== name ||
        typeof record.packageVersion !== "string") {
      return { status: "conflict" };
    }
    return { status: "installed", version: record.packageVersion };
  } catch (cause) {
    if (isMissing(cause) || cause instanceof SyntaxError) return { status: "conflict" };
    throw cause;
  }
}

function select(
  name: string | undefined,
  all: boolean,
  skills: Skill[],
  action: string,
): Skill[] {
  if (Boolean(name) === all) {
    error("SKILL_SELECTION_INVALID", "Choose one Skill name or --all.",
      'Use "engineer-cli skills ' + action + ' <name>" or "engineer-cli skills ' + action + ' --all".');
  }
  if (all) return skills;
  const found = skills.find((skill) => skill.name === name);
  if (!found) {
    error("SKILL_NOT_FOUND", "The requested Skill is not included in this package.",
      "Run engineer-cli skills list to see available Skills.",
      { requested: name, available: skills.map((skill) => skill.name) });
  }
  return [found];
}

function record(name: string, version: string): RecordFile {
  return { managedBy: "engineer-cli", skillName: name, packageVersion: version };
}

async function stage(
  skill: Skill,
  root: string,
  version: string,
): Promise<{ temporary: string; directory: string }> {
  await mkdir(root, { recursive: true });
  const temporary = await mkdtemp(join(root, ".engineer-cli-stage-"));
  const directory = join(temporary, skill.name);
  try {
    await cp(skill.source, directory, { recursive: true, errorOnExist: true, force: false });
    await writeFile(join(directory, MARKER), JSON.stringify(record(skill.name, version), null, 2) + "\n",
      { encoding: "utf8", flag: "wx" });
    return { temporary, directory };
  } catch (cause) {
    await rm(temporary, { recursive: true, force: true });
    throw cause;
  }
}

async function installOne(skill: Skill, target: Target, version: string): Promise<void> {
  const current = await state(target.directory, skill.name);
  if (current.status !== "not-installed") {
    error("SKILL_INSTALL_CONFLICT", "The Skill target already exists.",
      "engineer-cli will not overwrite an existing Skill. Use update only for Skills managed by engineer-cli.",
      { skill: skill.name, status: current.status, path: join(target.directory, skill.name) });
  }

  const staged = await stage(skill, target.directory, version);
  try {
    const latest = await state(target.directory, skill.name);
    if (latest.status !== "not-installed") {
      error("SKILL_INSTALL_CONFLICT", "The Skill target changed during installation.",
        "Inspect the target directory and retry.", { skill: skill.name, status: latest.status });
    }
    await rename(staged.directory, join(target.directory, skill.name));
  } finally {
    await rm(staged.temporary, { recursive: true, force: true });
  }
}

async function updateOne(skill: Skill, target: Target, version: string): Promise<void> {
  const targetPath = join(target.directory, skill.name);
  if ((await state(target.directory, skill.name)).status !== "installed") {
    error("SKILL_NOT_MANAGED", "The Skill is not managed by engineer-cli.",
      "Install it with engineer-cli before updating it.", { skill: skill.name, path: targetPath });
  }

  const staged = await stage(skill, target.directory, version);
  const backup = join(staged.temporary, "previous");
  let oldMoved = false;
  let keepBackup = false;
  try {
    if ((await state(target.directory, skill.name)).status !== "installed") {
      error("SKILL_UPDATE_CONFLICT", "The Skill target changed during update.",
        "Inspect the target directory and retry.", { skill: skill.name, path: targetPath });
    }
    await rename(targetPath, backup);
    oldMoved = true;
    await rename(staged.directory, targetPath);
    oldMoved = false;
    await rm(backup, { recursive: true, force: true }).catch(() => undefined);
  } catch (cause) {
    if (oldMoved) {
      try {
        await rename(backup, targetPath);
        oldMoved = false;
      } catch {
        keepBackup = true;
        throw new CliError("SKILL_UPDATE_RECOVERY_REQUIRED",
          "The update failed and the previous Skill could not be restored automatically.",
          { hint: "Restore the previous Skill from this backup directory.",
            details: { backupDirectory: backup, targetDirectory: targetPath } });
      }
    }
    throw cause;
  } finally {
    if (!keepBackup) await rm(staged.temporary, { recursive: true, force: true });
  }
}

export async function showSkill(name: string) {
  const skill = (await packagedSkills()).find(item => item.name === name);
  if (!skill) error("SKILL_NOT_FOUND", "Unknown packaged Skill.", "Use engineer-cli skills list.");
  return { name, content: await readFile(join(skill.source, "SKILL.md"), "utf8") };
}

export async function listSkills(options: Options) {
  const [skills, target, version] = await Promise.all([
    packagedSkills(), targetDirectory(options), packageVersion(),
  ]);
  const items: Array<{
    name: string;
    description: string;
    status: Status;
    installedVersion?: string;
    path: string;
  }> = [];
  for (const skill of skills) {
    const installed = await state(target.directory, skill.name);
    items.push({
      name: skill.name,
      description: skill.description,
      status: installed.status,
      ...(installed.version ? { installedVersion: installed.version } : {}),
      path: join(target.directory, skill.name),
    });
  }
  return {
    agent: "TRAE",
    scope: target.scope,
    targetDirectory: target.directory,
    packageVersion: version,
    skills: items,
  };
}

export async function createInstallOperation(
  name: string | undefined,
  all: boolean,
  options: Options,
): Promise<WriteOperation<unknown, unknown>> {
  const [skills, target, version] = await Promise.all([
    packagedSkills(), targetDirectory(options), packageVersion(),
  ]);
  const selected = select(name, all, skills, "install");

  async function plan() {
    const actions: Array<{
      skill: string;
      action: "install" | "skip" | "blocked";
      installedVersion?: string;
      packageVersion: string;
      path: string;
    }> = [];
    for (const skill of selected) {
      const installed = await state(target.directory, skill.name);
      actions.push({
        skill: skill.name,
        action: installed.status === "not-installed" ? "install" :
          installed.status === "installed" ? "skip" : "blocked",
        ...(installed.version ? { installedVersion: installed.version } : {}),
        packageVersion: version,
        path: join(target.directory, skill.name),
      });
    }
    return { agent: "TRAE", scope: target.scope, targetDirectory: target.directory, actions };
  }

  return {
    preview: plan,
    commit: async () => {
      const current = await plan();
      const conflicts = current.actions.filter((item) => item.action === "blocked");
      if (conflicts.length) {
        error("SKILL_INSTALL_CONFLICT", "One or more Skill targets already exist.",
          "Inspect or move conflicting directories. engineer-cli never overwrites unmanaged Skills.",
          { conflicts });
      }
      const installed: string[] = [];
      const skipped: string[] = [];
      for (const item of current.actions) {
        const skill = selected.find((candidate) => candidate.name === item.skill)!;
        if (item.action === "skip") skipped.push(skill.name);
        else {
          await installOne(skill, target, version);
          installed.push(skill.name);
        }
      }
      return { agent: "TRAE", scope: target.scope, targetDirectory: target.directory, installed, skipped };
    },
  };
}

export async function createUpdateOperation(
  name: string | undefined,
  all: boolean,
  options: Options,
): Promise<WriteOperation<unknown, unknown>> {
  const [skills, target, version] = await Promise.all([
    packagedSkills(), targetDirectory(options), packageVersion(),
  ]);
  const selected = select(name, all, skills, "update");

  async function managed() {
    const result: Skill[] = [];
    for (const skill of selected) {
      const installed = await state(target.directory, skill.name);
      if (installed.status === "installed") result.push(skill);
      else if (!all) {
        error("SKILL_NOT_MANAGED", "The Skill is not managed by engineer-cli.",
          "Install it first, or inspect the existing Skill directory.",
          { skill: skill.name, status: installed.status });
      }
    }
    return result;
  }

  return {
    preview: async () => ({
      agent: "TRAE",
      scope: target.scope,
      targetDirectory: target.directory,
      actions: (await managed()).map((skill) => ({
        skill: skill.name, action: "update",
        path: join(target.directory, skill.name), packageVersion: version,
      })),
      note: "Updating replaces the contents of each engineer-cli-managed Skill directory.",
    }),
    commit: async () => {
      const selectedManaged = await managed();
      for (const skill of selectedManaged) await updateOne(skill, target, version);
      return {
        agent: "TRAE", scope: target.scope, targetDirectory: target.directory,
        updated: selectedManaged.map((skill) => skill.name),
      };
    },
  };
}

export async function createUninstallOperation(
  name: string | undefined,
  all: boolean,
  options: Options,
): Promise<WriteOperation<unknown, unknown>> {
  const [skills, target] = await Promise.all([packagedSkills(), targetDirectory(options)]);
  const selected = select(name, all, skills, "uninstall");

  async function managed() {
    const result: Skill[] = [];
    for (const skill of selected) {
      const installed = await state(target.directory, skill.name);
      if (installed.status === "installed") result.push(skill);
      else if (!all) {
        error("SKILL_NOT_MANAGED", "The Skill is not managed by engineer-cli.",
          "Only Skills installed by engineer-cli can be removed by this command.",
          { skill: skill.name, status: installed.status });
      }
    }
    return result;
  }

  return {
    preview: async () => ({
      agent: "TRAE", scope: target.scope, targetDirectory: target.directory,
      actions: (await managed()).map((skill) => ({
        skill: skill.name, action: "uninstall", path: join(target.directory, skill.name),
      })),
    }),
    commit: async () => {
      const selectedManaged = await managed();
      for (const skill of selectedManaged) {
        if ((await state(target.directory, skill.name)).status !== "installed") {
          error("SKILL_UNINSTALL_CONFLICT", "The Skill changed before removal.",
            "Run skills list and inspect the target before retrying.", { skill: skill.name });
        }
        await rm(join(target.directory, skill.name), { recursive: true, force: false });
      }
      return {
        agent: "TRAE", scope: target.scope, targetDirectory: target.directory,
        uninstalled: selectedManaged.map((skill) => skill.name),
      };
    },
  };
}

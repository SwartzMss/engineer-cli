import type { Command } from "commander";
import {
  attachCommandAction,
  attachWriteCommandAction,
} from "../execute.js";
import { setCommandMetadata } from "../metadata.js";

interface SkillOptions {
  readonly scope?: string;
  readonly workspace?: string;
  readonly all?: boolean;
}

function getOptions(command: Command): SkillOptions {
  return command.opts() as SkillOptions;
}

export function registerDomain(program: Command): void {
  const skills = program
    .command("skills")
    .description("Manage bundled Agent Skills for TRAE.");

  const show = skills.command("show <name>")
    .description("Read a packaged SKILL.md by its exact name.");
  setCommandMetadata(show, { name: "skills show", access: "read" });
  attachCommandAction(show, async (_context, name: string) =>
    (await import("../../handlers/skills/manager.js")).showSkill(name));

  const list = skills
    .command("list")
    .description("List packaged Skills and their TRAE installation status.")
    .option("--scope <scope>", "Installation scope: global or project.", "global")
    .option("--workspace <path>", "Project workspace (project scope only).");

  setCommandMetadata(list, {
    name: "skills list",
    access: "read",
  });
  attachCommandAction(list, async () => {
    const handler = await import("../../handlers/skills/manager.js");
    return handler.listSkills(getOptions(list));
  });

  const install = skills
    .command("install")
    .description("Install a packaged Skill into TRAE.")
    .argument("[name]", "Skill name; use --all to install every packaged Skill.")
    .option("--all", "Install all packaged Skills.")
    .option("--scope <scope>", "Installation scope: global or project.", "global")
    .option("--workspace <path>", "Project workspace (project scope only).");

  setCommandMetadata(install, {
    name: "skills install",
    access: "write",
  });
  attachWriteCommandAction(install, async () => {
    const handler = await import("../../handlers/skills/manager.js");
    return handler.createInstallOperation(
      install.args[0],
      getOptions(install).all === true,
      getOptions(install),
    );
  });

  const update = skills
    .command("update")
    .description("Update a Skill previously installed by engineer-cli.")
    .argument("[name]", "Skill name; use --all to update every managed Skill.")
    .option("--all", "Update all engineer-cli-managed Skills.")
    .option("--scope <scope>", "Installation scope: global or project.", "global")
    .option("--workspace <path>", "Project workspace (project scope only).");

  setCommandMetadata(update, {
    name: "skills update",
    access: "write",
  });
  attachWriteCommandAction(update, async () => {
    const handler = await import("../../handlers/skills/manager.js");
    return handler.createUpdateOperation(
      update.args[0],
      getOptions(update).all === true,
      getOptions(update),
    );
  });

  const uninstall = skills
    .command("uninstall")
    .description("Remove a Skill previously installed by engineer-cli.")
    .argument("[name]", "Skill name; use --all to remove every managed Skill.")
    .option("--all", "Remove all engineer-cli-managed Skills.")
    .option("--scope <scope>", "Installation scope: global or project.", "global")
    .option("--workspace <path>", "Project workspace (project scope only).");

  setCommandMetadata(uninstall, {
    name: "skills uninstall",
    access: "write",
  });
  attachWriteCommandAction(uninstall, async () => {
    const handler = await import("../../handlers/skills/manager.js");
    return handler.createUninstallOperation(
      uninstall.args[0],
      getOptions(uninstall).all === true,
      getOptions(uninstall),
    );
  });
}

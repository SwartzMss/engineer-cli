import type { Command } from "commander";
import { setCommandMetadata } from "./metadata.js";

const domains = {
  feedback: {
    description:
      "Record and report sanitized CLI or Skill optimization suggestions.",
    load: () => import("./domains/feedback.js"),
  },
  personality: {
    description: "十六型人格自测（含 A/T 扩展）。",
    load: () => import("./domains/personality.js"),
  },
  preferences: {
    description: "Manage personal collaboration preferences.",
    load: () => import("./domains/preferences.js"),
  },
  ppt: {
    description: "Build, inspect, validate, theme, and edit native PowerPoint presentations.",
    load: () => import("./domains/ppt.js"),
  },
  review: {
    description: "Prepare, verify, and render evidence-backed code reviews.",
    load: () => import("./domains/review.js"),
  },
  system: {
    description: "Inspect or update the local CLI runtime.",
    load: () => import("./domains/system.js"),
  },
  skills: {
    description: "Manage bundled Agent Skills for TRAE.",
    load: () => import("./domains/skills.js"),
  },
} as const;

export type CommandDomain = keyof typeof domains;

/**
 * Root help only needs lightweight domain metadata. The actual command tree
 * for a domain is imported only after that first-level domain is selected.
 */
export function registerDomainHelp(program: Command): void {
  for (const [name, descriptor] of Object.entries(domains)) {
    const command = program
      .command(name)
      .description(descriptor.description);

    setCommandMetadata(command, {
      name,
      access: "read",
    });
    // The placeholder action only reports that a subcommand is required.
    command.action(() => {
      throw new Error("A subcommand is required for " + name + ".");
    });
  }
}

export async function registerSelectedDomain(
  program: Command,
  name: string,
): Promise<boolean> {
  if (!Object.hasOwn(domains, name)) {
    registerDomainHelp(program);
    return false;
  }

  const descriptor = domains[name as CommandDomain];
  const domainModule = await descriptor.load();
  domainModule.registerDomain(program);
  return true;
}

/** Build a separate command tree without parsing arguments or running actions. */
export async function capabilities() {
  const { Command } = await import("commander");
  const { getCommandMetadata } = await import("./metadata.js");
  const root = new Command();
  for (const name of Object.keys(domains)) await registerSelectedDomain(root, name);
  function leaves(node: Command): Command[] {
    return node.commands.length ? node.commands.flatMap(leaves) : [node];
  }
  return { commands: leaves(root).map(command => ({
    ...getCommandMetadata(command), description: command.description(),
  })) };
}

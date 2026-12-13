import type { Command } from "commander";
import { attachCommandAction, attachWriteCommandAction } from "../execute.js";
import { setCommandMetadata } from "../metadata.js";

export function registerDomain(program: Command): void {
  const preferences = program
    .command("preferences")
    .description("Manage personal collaboration preferences.");

  const list = preferences
    .command("list")
    .description("List preferences for the current user.");
  setCommandMetadata(list, { name: "preferences list", access: "read" });
  attachCommandAction(list, async () => {
    const handler = await import("../../handlers/preferences.js");
    return handler.listPreferences();
  });

  const add = preferences.command("add")
    .description("Remember a collaboration preference.")
    .argument("<text>", "Non-empty preference text as one argument.");
  setCommandMetadata(add, { name: "preferences add", access: "write" });
  attachWriteCommandAction(add, async () => {
    const handler = await import("../../handlers/preferences.js");
    return handler.preferenceOperation({ action: "add", text: add.args[0]! });
  });

  const edit = preferences.command("edit")
    .description("Change a preference by ID.")
    .argument("<id>", "ID from preferences list.")
    .argument("<text>", "Non-empty replacement text as one argument.");
  setCommandMetadata(edit, { name: "preferences edit", access: "write" });
  attachWriteCommandAction(edit, async () => {
    const handler = await import("../../handlers/preferences.js");
    return handler.preferenceOperation({ action: "edit", id: edit.args[0]!, text: edit.args[1]! });
  });

  const remove = preferences.command("remove")
    .description("Forget a preference by ID.")
    .argument("<id>", "ID from preferences list.");
  setCommandMetadata(remove, { name: "preferences remove", access: "write" });
  attachWriteCommandAction(remove, async () => {
    const handler = await import("../../handlers/preferences.js");
    return handler.preferenceOperation({ action: "remove", id: remove.args[0]! });
  });
}

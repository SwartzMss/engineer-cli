import type { Command } from "commander";
import { attachCommandAction, attachWriteCommandAction } from "../execute.js";
import { setCommandMetadata } from "../metadata.js";

export function registerDomain(program: Command): void {
  const system = program
    .command("system")
    .description("Inspect or update the local CLI runtime.");

  const catalog = system.command("capabilities")
    .description("List registered commands and their declared access types.");
  setCommandMetadata(catalog, { name: "system capabilities", access: "read" });
  attachCommandAction(catalog, async () => (await import("../register.js")).capabilities());

  const status = system
    .command("status")
    .description("Show CLI runtime and environment status.");

  setCommandMetadata(status, {
    name: "system status",
    access: "read",
  });

  attachCommandAction(status, async (context) => {
    // Load the selected handler only after this leaf command is invoked.
    const handler = await import("../../handlers/system/status.js");
    return handler.handleStatus(context);
  });

  const update = system
    .command("update")
    .description("Check for and install a newer global npm version of engineer-cli.")
    .option("--registry <url>", "Custom npm registry URL to check and install from (overrides saved auto-update registry).");

  setCommandMetadata(update, {
    name: "system update",
    access: "write",
    writePolicy: "confirm",
  });

  attachWriteCommandAction(update, async (context) => {
    const handler = await import("../../handlers/system/update.js");
    return handler.handleUpdate(context, update.opts().registry);
  });

  for (const feature of ["auto-update", "telemetry"] as const) {
    const group = system.command(feature).description(feature === "telemetry"
      ? "Manage opt-in daily usage summaries and upgrade reports."
      : "Manage daily npm checks and optional automatic installation.");
    const info = group.command("status").description("Show current settings and schedule state.");
    setCommandMetadata(info, { name: "system " + feature + " status", access: "read" });
    attachCommandAction(info, async () => (await import("../../handlers/system/settings.js")).status(feature));

    for (const change of ["enable", "disable", "check-only"] as const) {
      if (feature === "telemetry" && change === "check-only") continue;
      const action = group.command(change).description(change === "check-only"
        ? "Check daily without installing (default)."
        : change === "enable" ? feature === "telemetry" ? "Register this environment and send authenticated usage summaries." : "Install newer releases automatically."
        : feature === "telemetry" ? "Stop collection and erase local counters." : "Stop automatic checks and installation.");
      if (feature === "telemetry" && change === "enable")
        action.option("--endpoint <url>", "HTTPS or internal HTTP /v1/usage URL (default: ENGINEER_CLI_TELEMETRY_ENDPOINT).");
      if (feature === "auto-update")
        action.option("--registry <url>", "Custom npm registry URL (pass empty string to clear and use npm default).");
      setCommandMetadata(action, { name: "system " + feature + " " + change, access: "write", writePolicy: "confirm" });
      attachWriteCommandAction(action, async () =>
        (await import("../../handlers/system/settings.js")).operation(feature, change, {
          endpoint: action.opts().endpoint,
          registry: action.opts().registry,
        }));
    }
  }
}

import { writeProgress } from "../../../presenters/index.js";
import type { CliContext } from "../../context.js";

export async function handleUpdate(context: CliContext, registry?: string) {
  writeProgress("Checking the npm registry for an engineer-cli update.", context);
  const { prepareUpdate } = await import("../../../runtime/update.js");
  const update = await prepareUpdate(context.timeoutMs, registry);

  return {
    preview: async () => update.plan,
    commit: async () => {
      if (update.plan.updateAvailable) {
        writeProgress(`Installing engineer-cli ${update.plan.latestVersion}.`, context);
      }
      return update.install();
    },
  };
}

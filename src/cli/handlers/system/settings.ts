export type Feature = "auto-update" | "telemetry";
export type Change = "enable" | "disable" | "check-only";

export async function status(feature: Feature) {
  if (feature === "telemetry") return (await import("../../../runtime/telemetry.js")).status();
  return (await import("../../../runtime/maintenance.js")).settings();
}

export function operation(feature: Feature, change: Change, options?: { endpoint?: string; registry?: string }) {
  async function apply(commit: boolean) {
    if (feature === "telemetry")
      return (await import("../../../runtime/telemetry.js")).configure(change === "enable", options?.endpoint, commit);
    const mode = change === "enable" ? "install" : change === "disable" ? "off" : "check";
    return (await import("../../../runtime/maintenance.js")).configure(mode, commit, options?.registry);
  }
  return { preview: () => apply(false), commit: () => apply(true) };
}

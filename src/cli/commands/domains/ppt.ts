import type { Command } from "commander";
import { attachCommandAction } from "../execute.js";
import { setCommandMetadata } from "../metadata.js";

export function registerDomain(program: Command): void {
  const ppt = program
    .command("ppt")
    .description(
      "Build, inspect, validate, theme, and edit native PowerPoint (.pptx / .potx) presentations.",
    );

  const themes = ppt
    .command("themes")
    .description("List curated built-in PPTX theme palettes and Office-safe fonts.");

  setCommandMetadata(themes, {
    name: "ppt themes",
    access: "read",
  });
  attachCommandAction(themes, async () => {
    const handler = await import("../../handlers/ppt.js");
    return handler.handlePptThemes();
  });

  const build = ppt
    .command("build")
    .description(
      "Build a native editable .pptx from a declarative JSON deck spec with theme injection and OOXML validation.",
    )
    .option("--input <path>", "Deck JSON: layout_id for fixed layouts with automatic pagination, or type for advanced slides.")
    .option("--out <path>", "Output .pptx file path.")
    .option("--template <path>", "Use the first master of a local widescreen .pptx/.potx with layout_id slides (instead of theme).")
    .option(
      "--theme <preset-or-json>",
      "Optional built-in theme preset name or custom theme JSON path overriding deck.theme.",
    );

  setCommandMetadata(build, {
    name: "ppt build",
    access: "local",
  });
  attachCommandAction(build, async () => {
    const handler = await import("../../handlers/ppt.js");
    return handler.handlePptBuild(build.opts());
  });

  const inspect = ppt
    .command("inspect")
    .description(
      "Read slide text, tables, charts, images, notes, theme, shapes, and placeholder checks from a .pptx / .potx file.",
    )
    .argument("<file>", "Path to .pptx, .potx, .pptm, or .ppsx file.")
    .option("--out <path>", "Optional path to also write extracted Markdown.")
    .option("--shapes", "Include per-slide shape inventory (id, name, kind, bounds, text preview).");

  setCommandMetadata(inspect, {
    name: "ppt inspect",
    access: "read",
  });
  attachCommandAction(inspect, async (_context, file: string) => {
    const handler = await import("../../handlers/ppt.js");
    return handler.handlePptInspect(file, inspect.opts());
  });

  const preview = ppt
    .command("preview")
    .description(
      "Generate a zero-dependency interactive HTML/SVG deck preview (single-slide + contact-sheet grid) from deck.json.",
    )
    .option("--input <path>", "Deck JSON path (layout_id or type spec).")
    .option("--out <path>", "Output interactive preview .html path.")
    .option("--template <path>", "Optional local widescreen .pptx/.potx template for brand theme preview.")
    .option("--theme <preset-or-json>", "Optional theme preset name or custom theme JSON path.");

  setCommandMetadata(preview, {
    name: "ppt preview",
    access: "local",
  });
  attachCommandAction(preview, async () => {
    const handler = await import("../../handlers/ppt.js");
    return handler.handlePptPreview(preview.opts());
  });

  const mockup = ppt
    .command("mockup")
    .description(
      "Generate a Stage-2 visual style-exploration board (.html) comparing 2–4 curated styles or a template on representative slides.",
    )
    .option("--input <path>", "Deck or sample JSON path.")
    .option("--out <path>", "Output style-board .html path.")
    .option("--themes <presets>", "Comma-separated theme preset IDs to compare (default: midnight-executive,teal-trust,warm-terracotta).")
    .option("--template <path>", "Optional local widescreen .pptx/.potx template to preview instead of built-in themes.")
    .option("--slides <indices>", "Optional comma-separated 1-based input slide numbers to sample (default: auto-pick 3 representative slides).");

  setCommandMetadata(mockup, {
    name: "ppt mockup",
    access: "local",
  });
  attachCommandAction(mockup, async () => {
    const handler = await import("../../handlers/ppt.js");
    return handler.handlePptMockup(mockup.opts());
  });

  const templateInspect = ppt
    .command("template-inspect")
    .description(
      "Inspect a corporate .pptx/.potx template master: dimensions, palette, fonts, layout list, brand graphics, and layout_id mappings.",
    )
    .argument("<file>", "Path to local .pptx or .potx template file.");

  setCommandMetadata(templateInspect, {
    name: "ppt template-inspect",
    access: "read",
  });
  attachCommandAction(templateInspect, async (_context, file: string) => {
    const handler = await import("../../handlers/ppt.js");
    return handler.handlePptTemplateInspect(file);
  });

  const qa = ppt
    .command("qa")
    .description("Check a trusted local .pptx. Automatically use static checks when rendering tools are missing.")
    .argument("<file>", "Path to the .pptx file.")
    .requiredOption("--out-dir <directory>", "Parent directory for a fresh qa-* folder with report.json and optional PNGs.")
    .option("--mode <mode>", "auto, static or visual (default: auto, or visual with --strict).")
    .option("--strict", "Exit 1 on findings or validation warnings. Use --mode auto --strict to allow fallback.");

  setCommandMetadata(qa, { name: "ppt qa", access: "local" });
  attachCommandAction(qa, async (_context, file: string) => {
    const handler = await import("../../handlers/ppt.js");
    return handler.handlePptQa(file, qa.opts());
  });

  const validate = ppt
    .command("validate")
    .description(
      "Validate OOXML structure, relationships, colors, dash styles, and PowerPoint chart traps.",
    )
    .argument("<file>", "Path to .pptx or .potx file.")
    .option("--strict", "Exit with code 1 if any validation errors are found.");

  setCommandMetadata(validate, {
    name: "ppt validate",
    access: "read",
  });
  attachCommandAction(validate, async (_context, file: string) => {
    const handler = await import("../../handlers/ppt.js");
    return handler.handlePptValidate(file, validate.opts());
  });

  const theme = ppt
    .command("theme")
    .description(
      "Apply a 12-slot theme palette and pptxgenjs OOXML compatibility fixes to an existing .pptx file.",
    )
    .argument("<file>", "Input .pptx file path.")
    .option("--preset <name>", "Built-in theme preset name (see ppt themes).")
    .option("--theme <path>", "Custom theme JSON file path.")
    .option("--out <path>", "Output .pptx file path (defaults to modifying input in place).");

  setCommandMetadata(theme, {
    name: "ppt theme",
    access: "local",
  });
  attachCommandAction(theme, async (_context, file: string) => {
    const handler = await import("../../handlers/ppt.js");
    return handler.handlePptTheme(file, theme.opts());
  });

  const unpack = ppt
    .command("unpack")
    .description("Safely unpack a .pptx or .potx archive into a directory for XML editing.")
    .argument("<file>", "Input .pptx or .potx file.")
    .option("--out-dir <dir>", "Output directory.", "./unpacked-pptx");

  setCommandMetadata(unpack, {
    name: "ppt unpack",
    access: "local",
  });
  attachCommandAction(unpack, async (_context, file: string) => {
    const handler = await import("../../handlers/ppt.js");
    return handler.handlePptUnpack(file, unpack.opts());
  });

  const pack = ppt
    .command("pack")
    .description("Pack an unpacked OOXML directory back into a clean .pptx or .potx archive.")
    .argument("<dir>", "Unpacked OOXML directory containing [Content_Types].xml.")
    .option("--out <path>", "Output .pptx or .potx file path.");

  setCommandMetadata(pack, {
    name: "ppt pack",
    access: "local",
  });
  attachCommandAction(pack, async (_context, dir: string) => {
    const handler = await import("../../handlers/ppt.js");
    return handler.handlePptPack(dir, pack.opts());
  });
}

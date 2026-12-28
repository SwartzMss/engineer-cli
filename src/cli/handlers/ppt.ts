import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import {
  qaPptx,
  RendererUnavailable,
  BUILTIN_THEMES,
  SAFE_FONTS,
  applyThemeToFile,
  buildDeckFromSpec,
  customThemeSchema,
  inspectPptxFile,
  inspectTemplate,
  packPptx,
  renderDeckPreview,
  renderStyleMockup,
  resolveTheme,
  unpackPptx,
  validatePptxFile,
  type CustomThemeInput,
} from "../../runtime/ppt/index.js";
import { CliError } from "../../utils/errors.js";

export interface PptBuildCommandOptions {
  readonly input?: string;
  readonly template?: string;
  readonly out?: string;
  readonly theme?: string;
}

export interface PptInspectCommandOptions {
  readonly out?: string;
  readonly shapes?: boolean;
}

export interface PptPreviewCommandOptions {
  readonly input?: string;
  readonly out?: string;
  readonly template?: string;
  readonly theme?: string;
}

export interface PptMockupCommandOptions {
  readonly input?: string;
  readonly out?: string;
  readonly themes?: string;
  readonly template?: string;
  readonly slides?: string;
}

export interface PptValidateCommandOptions {
  readonly strict?: boolean;
}

export interface PptThemeCommandOptions {
  readonly preset?: string;
  readonly theme?: string;
  readonly out?: string;
}

export interface PptUnpackCommandOptions {
  readonly outDir?: string;
}

export interface PptPackCommandOptions {
  readonly out?: string;
}

function invalidArg(message: string, hint: string): never {
  throw new CliError("PPT_INVALID_ARGUMENTS", message, {
    hint,
    exitCode: 2,
  });
}

async function readJsonInput(filePath: string, label: string): Promise<unknown> {
  const resolved = resolve(filePath);
  let text: string;
  try {
    text = await readFile(resolved, "utf8");
  } catch (error) {
    throw new CliError(
      "PPT_INPUT_UNREADABLE",
      `Cannot read ${label} file: ${resolved} (${error instanceof Error ? error.message : String(error)}).`,
      {
        hint: `Verify the path exists and is readable: ${resolved}`,
        exitCode: 2,
      },
    );
  }
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new CliError(
      "PPT_INPUT_INVALID",
      `${label} file is not valid JSON: ${error instanceof Error ? error.message : String(error)}.`,
      {
        hint: `Fix JSON syntax in ${resolved} and retry.`,
        exitCode: 2,
      },
    );
  }
}

async function parseThemeInput(
  presetOrPath: string,
): Promise<string | CustomThemeInput> {
  const lower = presetOrPath.trim().toLowerCase();
  if (BUILTIN_THEMES.some((t) => t.id === lower)) {
    return lower;
  }
  const raw = await readJsonInput(presetOrPath, "theme");
  const record = raw !== null && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : null;
  // Support both { name, colors: { ... } } and flat { name, dk1, lt1, ... }.
  const normalized =
    record !== null && record.colors === undefined
      ? {
          name: record.name,
          basePreset: record.basePreset,
          headFontFace: record.headFontFace,
          bodyFontFace: record.bodyFontFace,
          colors: record,
        }
      : raw;
  const parsed = customThemeSchema.safeParse(normalized);
  if (!parsed.success) {
    const details = parsed.error.issues
      .slice(0, 4)
      .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("; ");
    throw new CliError("PPT_THEME_INVALID", `Invalid theme JSON: ${details}`, {
      hint: 'Provide a theme preset name (run "engineer-cli ppt themes") or a JSON object with name and 6-digit hex colors.',
      exitCode: 2,
    });
  }
  return parsed.data as CustomThemeInput;
}

export async function handlePptThemes() {
  return {
    themes: BUILTIN_THEMES.map((theme) => ({
      id: theme.id,
      name: theme.name,
      description: theme.description,
      headFontFace: theme.headFontFace,
      bodyFontFace: theme.bodyFontFace,
      colors: theme.colors,
    })),
    safeFonts: SAFE_FONTS,
  };
}

export async function handlePptBuild(options: PptBuildCommandOptions) {
  if (!options.input) {
    invalidArg(
      "--input <deck.json> is required.",
      "Pass a declarative deck JSON file with --input <path>.",
    );
  }
  if (!options.out) {
    invalidArg(
      "--out <deck.pptx> is required.",
      "Specify the output .pptx file path with --out <path>.",
    );
  }

  if (options.template !== undefined && options.theme !== undefined) {
    throw new CliError("PPT_TEMPLATE_INVALID", "Cannot combine --template and --theme.", {
      hint: "Remove --theme to use the template palette.", exitCode: 2,
    });
  }
  const inputPath = resolve(options.input);
  const rawSpec = await readJsonInput(inputPath, "deck spec");
  const themeOverride =
    options.theme !== undefined ? await parseThemeInput(options.theme) : undefined;

  try {
    return await buildDeckFromSpec(rawSpec, {
      outPath: options.out,
      baseDir: dirname(inputPath),
      ...(options.template !== undefined ? { templatePath: options.template } : {}),
      ...(themeOverride !== undefined ? { themeOverride } : {}),
    });
  } catch (error) {
    if (error instanceof CliError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    if (message.startsWith("Invalid PPT template:")) {
      throw new CliError("PPT_TEMPLATE_INVALID", message, {
        hint: "Use layout_id slides, a local widescreen .pptx or .potx, no theme override and a separate .pptx output.",
        exitCode: 2,
      });
    }
    const code = message.startsWith("Invalid deck specification")
      ? "PPT_SPEC_INVALID"
      : "PPT_BUILD_FAILED";
    throw new CliError(code, message, {
      hint: "Check layout_id slots in skills/pptx/SKILL.md or type fields in skills/pptx/references/deck-schema.md. Verify image paths.",
      exitCode: 2,
    });
  }
}

export async function handlePptInspect(
  file: string,
  options: PptInspectCommandOptions,
) {
  if (!file || !file.trim()) {
    invalidArg(
      "A .pptx or .potx file path is required.",
      "Run: engineer-cli --json ppt inspect <file.pptx>",
    );
  }

  try {
    const result = await inspectPptxFile(file, {
      includeShapes: Boolean(options.shapes),
    });
    let markdownOutputPath: string | undefined;
    if (options.out) {
      markdownOutputPath = resolve(options.out);
      await mkdir(dirname(markdownOutputPath), { recursive: true });
      await writeFile(markdownOutputPath, `${result.markdown}\n`, "utf8");
    }
    return {
      ...result,
      ...(markdownOutputPath !== undefined ? { markdownOutputPath } : {}),
    };
  } catch (error) {
    if (error instanceof CliError) throw error;
    throw new CliError(
      "PPT_INSPECT_FAILED",
      error instanceof Error ? error.message : String(error),
      {
        hint: "Verify the file exists and is a readable .pptx/.potx/.pptm/.ppsx ZIP archive.",
        exitCode: 2,
      },
    );
  }
}

export async function handlePptPreview(options: PptPreviewCommandOptions) {
  if (!options.input) {
    invalidArg(
      "--input <deck.json> is required.",
      "Pass a declarative deck JSON file with --input <path>.",
    );
  }
  if (!options.out) {
    invalidArg(
      "--out <preview.html> is required.",
      "Specify the output .html preview path with --out <path>.",
    );
  }
  if (options.template !== undefined && options.theme !== undefined) {
    throw new CliError("PPT_TEMPLATE_INVALID", "Cannot combine --template and --theme.", {
      hint: "Remove --theme to preview using the template palette.",
      exitCode: 2,
    });
  }

  const inputPath = resolve(options.input);
  const rawSpec = await readJsonInput(inputPath, "deck spec");
  const themeOverride =
    options.theme !== undefined ? await parseThemeInput(options.theme) : undefined;

  try {
    return await renderDeckPreview(rawSpec, {
      outPath: options.out,
      baseDir: dirname(inputPath),
      ...(options.template !== undefined ? { templatePath: options.template } : {}),
      ...(themeOverride !== undefined ? { themeOverride } : {}),
    });
  } catch (error) {
    if (error instanceof CliError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    const code = message.startsWith("Invalid deck specification")
      ? "PPT_SPEC_INVALID"
      : "PPT_PREVIEW_FAILED";
    throw new CliError(code, message, {
      hint: "Check deck.json slots and image/template paths, then retry ppt preview.",
      exitCode: 2,
    });
  }
}

export async function handlePptMockup(options: PptMockupCommandOptions) {
  if (!options.input) {
    invalidArg(
      "--input <deck.json> is required.",
      "Pass a sample or full deck JSON file with --input <path>.",
    );
  }
  if (!options.out) {
    invalidArg(
      "--out <style-board.html> is required.",
      "Specify the output .html style-board path with --out <path>.",
    );
  }
  if (options.template !== undefined && options.themes !== undefined) {
    throw new CliError("PPT_TEMPLATE_INVALID", "Cannot combine --template and --themes.", {
      hint: "Use either --template for a corporate template mockup or --themes for built-in style comparison.",
      exitCode: 2,
    });
  }

  const inputPath = resolve(options.input);
  const rawSpec = await readJsonInput(inputPath, "deck spec");
  const themes = options.themes
    ? options.themes.split(",").map((s) => s.trim()).filter(Boolean)
    : undefined;
  const sampleSlides = options.slides
    ? options.slides.split(",").map((s) => Number.parseInt(s.trim(), 10)).filter((n) => Number.isInteger(n) && n > 0)
    : undefined;

  try {
    return await renderStyleMockup(rawSpec, {
      outPath: options.out,
      baseDir: dirname(inputPath),
      ...(themes && themes.length > 0 ? { themes } : {}),
      ...(options.template !== undefined ? { templatePath: options.template } : {}),
      ...(sampleSlides && sampleSlides.length > 0 ? { sampleSlides } : {}),
    });
  } catch (error) {
    if (error instanceof CliError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    const code = message.startsWith("Invalid deck specification")
      ? "PPT_SPEC_INVALID"
      : "PPT_MOCKUP_FAILED";
    throw new CliError(code, message, {
      hint: 'Verify deck.json and preset IDs (run "engineer-cli --json ppt themes") and retry ppt mockup.',
      exitCode: 2,
    });
  }
}

export async function handlePptTemplateInspect(file: string) {
  if (!file || !file.trim()) {
    invalidArg(
      "A .pptx or .potx template file path is required.",
      "Run: engineer-cli --json ppt template-inspect <company.potx>",
    );
  }
  try {
    return await inspectTemplate(file);
  } catch (error) {
    if (error instanceof CliError) throw error;
    throw new CliError(
      "PPT_TEMPLATE_INVALID",
      error instanceof Error ? error.message : String(error),
      {
        hint: "Provide a valid local .pptx or .potx template file with at least one slide master and layout.",
        exitCode: 2,
      },
    );
  }
}

export async function handlePptQa(file: string, options: { outDir?: string; strict?: boolean; mode?: string }) {
  if (!file.toLowerCase().endsWith(".pptx") || !options.outDir?.trim()) {
    invalidArg("Specify a .pptx and a non-empty output directory.",
      "Run engineer-cli --json ppt qa report.pptx --out-dir previews");
  }
  // Preserve the existing strict CI gate unless fallback is explicitly requested.
  const mode = options.mode ?? (options.strict ? "visual" : "auto");
  if (mode !== "auto" && mode !== "visual" && mode !== "static") {
    invalidArg("Unknown ppt qa mode.", "Choose --mode auto, static or visual.");
  }
  try {
    const report = await qaPptx(file, options.outDir, mode);
    if (options.strict && !report.passed) {
      throw new CliError("PPT_QA_REVIEW_REQUIRED", "Presentation requires review.", {
        exitCode: 1, details: report,
        hint: "Review findings in " + report.reportPath + " and correct the source deck.",
      });
    }
    return report;
  } catch (error) {
    if (error instanceof CliError) throw error;
    const unavailable = error instanceof RendererUnavailable;
    throw new CliError(unavailable ? "PPT_QA_TOOL_MISSING" : "PPT_QA_FAILED",
      error instanceof Error ? error.message : String(error), {
        exitCode: 2,
        hint: unavailable
          ? "Use --mode auto for static fallback, or put soffice, pdftotext and pdftoppm on PATH for visual checks."
          : "Check ppt validate, the local render tools and output directory permissions.",
      });
  }
}

export async function handlePptValidate(
  file: string,
  options: PptValidateCommandOptions,
) {
  if (!file || !file.trim()) {
    invalidArg(
      "A .pptx or .potx file path is required.",
      "Run: engineer-cli --json ppt validate <file.pptx>",
    );
  }

  let result;
  try {
    result = await validatePptxFile(file);
  } catch (error) {
    if (error instanceof CliError) throw error;
    throw new CliError(
      "PPT_INPUT_UNREADABLE",
      error instanceof Error ? error.message : String(error),
      {
        hint: "Verify the presentation file exists and is readable.",
        exitCode: 2,
      },
    );
  }

  if (options.strict && !result.valid) {
    throw new CliError(
      "PPT_VALIDATION_FAILED",
      `Presentation failed validation with ${String(result.errorCount)} error(s): ${result.errors[0]?.message ?? "invalid OOXML"}`,
      {
        hint: result.errors[0]?.fix ?? "Fix the reported OOXML issues and re-run validation.",
        exitCode: 1,
      },
    );
  }

  return result;
}

export async function handlePptTheme(
  file: string,
  options: PptThemeCommandOptions,
) {
  if (!file || !file.trim()) {
    invalidArg(
      "A .pptx file path is required.",
      "Run: engineer-cli --json ppt theme <deck.pptx> --preset midnight-executive",
    );
  }
  const source = options.theme ?? options.preset;
  if (!source) {
    invalidArg(
      "Either --preset <name> or --theme <theme.json> is required.",
      'Run "engineer-cli ppt themes" to list built-in presets, or pass --theme <path.json>.',
    );
  }

  const parsed = await parseThemeInput(source);
  const resolvedTheme = resolveTheme(parsed);

  try {
    return await applyThemeToFile(file, resolvedTheme, options.out ?? file);
  } catch (error) {
    if (error instanceof CliError) throw error;
    throw new CliError(
      "PPT_THEME_FAILED",
      error instanceof Error ? error.message : String(error),
      {
        hint: "Ensure the input is a valid .pptx containing ppt/theme/theme1.xml and valid 6-digit hex colors.",
        exitCode: 2,
      },
    );
  }
}

export async function handlePptUnpack(
  file: string,
  options: PptUnpackCommandOptions,
) {
  if (!file || !file.trim()) {
    invalidArg(
      "A .pptx or .potx file path is required.",
      "Run: engineer-cli --json ppt unpack <file.pptx> --out-dir ./unpacked",
    );
  }
  const outDir = options.outDir ?? "./unpacked-pptx";
  try {
    return await unpackPptx(file, outDir);
  } catch (error) {
    if (error instanceof CliError) throw error;
    throw new CliError(
      "PPT_PACKAGE_FAILED",
      error instanceof Error ? error.message : String(error),
      {
        hint: "Verify the input file is a valid .pptx/.potx archive.",
        exitCode: 2,
      },
    );
  }
}

export async function handlePptPack(
  dir: string,
  options: PptPackCommandOptions,
) {
  if (!dir || !dir.trim()) {
    invalidArg(
      "An unpacked directory path is required.",
      "Run: engineer-cli --json ppt pack ./unpacked --out deck.pptx",
    );
  }
  if (!options.out) {
    invalidArg(
      "--out <deck.pptx> is required.",
      "Pass the target .pptx or .potx output path with --out.",
    );
  }
  try {
    return await packPptx(dir, options.out);
  } catch (error) {
    if (error instanceof CliError) throw error;
    throw new CliError(
      "PPT_PACKAGE_FAILED",
      error instanceof Error ? error.message : String(error),
      {
        hint: "Ensure the source directory contains [Content_Types].xml and valid OOXML parts.",
        exitCode: 2,
      },
    );
  }
}

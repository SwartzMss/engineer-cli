import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access, stat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { inspectPptxBuffer, type InspectResult } from "./inspect.js";
import { validatePptxBuffer, type ValidationIssue } from "./validate.js";
import { analyzePages, analyzeStaticPages, readFrames, type Finding } from "./visual.js";

const execute = promisify(execFile);

export class RendererUnavailable extends Error {}

async function run(tool: string, args: string[], cwd: string) {
  try {
    await execute(tool, args, { cwd, timeout: 120_000, windowsHide: true, maxBuffer: 1024 * 1024 });
  } catch (error) {
    const failure = error as NodeJS.ErrnoException;
    throw new Error(tool + " failed: " + failure.message.slice(0, 500));
  }
}

export type QaMode = "auto" | "static" | "visual";

const commands = ["soffice", "pdftotext", "pdftoppm"] as const;
type Command = typeof commands[number];

// Resolve all paths before opening the file in LibreOffice. Use absolute
// executables because the conversion runs in a private working directory.
// Also probe standard OS install locations when running with a real system PATH
// (so Windows/macOS users with default LibreOffice installs don't silently miss visual QA).
function standardInstallDirs(command: Command): string[] {
  const rawPath = process.env.PATH ?? "";
  const isSystemPath =
    process.platform === "win32"
      ? /windows[\\/]+system32/i.test(rawPath)
      : /(?:^|:)\/(?:usr\/)?bin(?::|$)/.test(rawPath);
  if (!isSystemPath) return [];
  if (process.platform === "win32") {
    if (command === "soffice") {
      return [
        "C:\\Program Files\\LibreOffice\\program",
        "C:\\Program Files (x86)\\LibreOffice\\program",
        ...(process.env.LOCALAPPDATA ? [join(process.env.LOCALAPPDATA, "Programs", "LibreOffice", "program")] : []),
      ];
    }
    return [
      "C:\\Program Files\\poppler\\Library\\bin",
      "C:\\Program Files\\poppler\\bin",
      ...(process.env.ProgramData ? [join(process.env.ProgramData, "chocolatey", "bin")] : []),
    ];
  }
  if (process.platform === "darwin") {
    if (command === "soffice") {
      return ["/Applications/LibreOffice.app/Contents/MacOS", "/opt/homebrew/bin", "/usr/local/bin"];
    }
    return ["/opt/homebrew/bin", "/usr/local/bin"];
  }
  return [];
}

async function executable(command: Command) {
  const names = process.platform === "win32" ? [command + ".com", command + ".exe"] : [command];
  const dirs = [
    ...(process.env.PATH ?? "").split(delimiter).filter(Boolean),
    ...standardInstallDirs(command),
  ];
  for (const dir of dirs) {
    for (const name of names) {
      const file = resolve(dir.replace(/^"|"$/g, ""), name);
      try {
        if (!(await stat(file)).isFile()) continue;
        await access(file, constants.X_OK);
        return file;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code !== "ENOENT" && code !== "ENOTDIR" && code !== "EACCES") throw error;
      }
    }
  }
}

type Page = { page: number; findings: Finding[]; image: string | null };

async function render(buffer: Buffer, inspected: InspectResult,
  warnings: ValidationIssue[], frames: Awaited<ReturnType<typeof readFrames>>,
  tools: Record<Command, string>, directory: string): Promise<Page[]> {
  const work = await mkdtemp(join(tmpdir(), "engineer-ppt-"));
  try {
    // Use the validated bytes and a private LibreOffice profile. A concurrent
    // desktop session must not receive this job or supply stale outputs.
    await writeFile(join(work, "deck.pptx"), buffer);
    const profile = pathToFileURL(join(work, "profile")).href;
    await run(tools.soffice, [
      "-env:UserInstallation=" + profile, "--headless", "--norestore", "--convert-to",
      'pdf:impress_pdf_Export:{"ExportHiddenSlides":{"type":"boolean","value":"true"}}',
      "--outdir", work, join(work, "deck.pptx"),
    ], work);
    const pdf = join(work, "deck.pdf");
    const bbox = join(work, "bbox.xml");
    await run(tools.pdftotext, ["-bbox", "-enc", "UTF-8", pdf, bbox], work);
    const results = analyzePages(await readFile(bbox, "utf8"), inspected, warnings, frames);
    await run(tools.pdftoppm, ["-png", "-scale-to", "1440", pdf, join(work, "page")], work);
    const images = (await readdir(work)).filter(n => /^page-\d+\.png$/.test(n))
      .sort((a, b) => Number(a.slice(5, -4)) - Number(b.slice(5, -4)));
    if (images.length !== results.length ||
        images.some((n, i) => Number(n.slice(5, -4)) !== i + 1)) {
      throw new Error("Incomplete or misnumbered PNG previews.");
    }

    const pages = results.map(r => ({
      ...r, image: join(directory, "slide-" + String(r.page).padStart(3, "0") + ".png"),
    }));
    for (const [i, page] of pages.entries()) {
      const png = await readFile(join(work, images[i]!));
      if (png.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a")
        throw new Error("Invalid PNG for slide " + page.page);
      await writeFile(page.image, png);
    }
    return pages;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

export async function qaPptx(file: string, outDir: string, mode: QaMode = "auto") {
  const input = resolve(file);
  const buffer = await readFile(input);
  const validation = await validatePptxBuffer(buffer, input);
  if (!validation.valid) throw new Error(validation.errors[0]?.message ?? "Invalid PPTX.");
  const inspected = await inspectPptxBuffer(buffer, input);
  if (!inspected.slides.length) throw new Error("No slides to check.");
  const tools: Partial<Record<Command, string>> = {};
  const missingTools: Command[] = [];
  if (mode !== "static") {
    for (const command of commands) {
      const path = await executable(command);
      if (path) tools[command] = path;
      else missingTools.push(command);
    }
    if (mode === "visual" && missingTools.length)
      throw new RendererUnavailable("Missing executable(s): " + missingTools.join(", "));
  }

  const frames = await readFrames(buffer, inspected);
  const visual = mode !== "static" && missingTools.length === 0;
  const root = resolve(outDir);
  await mkdir(root, { recursive: true });
  const directory = await mkdtemp(join(root, "qa-"));
  try {
    // Once rendering starts, propagate any conversion or output failure.
    const pages: Page[] = visual
      ? await render(buffer, inspected, validation.warnings, frames, tools as Record<Command, string>, directory)
      : analyzeStaticPages(inspected, validation.warnings, frames).map(p => ({ ...p, image: null }));
    const reviewPages = pages.filter(p => p.findings.length).map(p => p.page);
    const report = {
      input, directory, reportPath: join(directory, "report.json"),
      mode: visual ? "visual" : "static", visualChecked: visual, missingTools,
      slideCount: pages.length, reviewPages, pages, warnings: validation.warnings,
      passed: !reviewPages.length && !validation.warningCount,
    };
    await writeFile(report.reportPath, JSON.stringify(report, null, 2) + "\n");
    return report;
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}

import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { inspectPptxBuffer } from "./inspect.js";
import { validatePptxBuffer } from "./validate.js";
import { analyzePages, readFrames } from "./visual.js";

const execute = promisify(execFile);

export class RendererUnavailable extends Error {}

async function run(tool: string, args: string[], cwd: string) {
  try {
    await execute(tool, args, { cwd, timeout: 120_000, windowsHide: true, maxBuffer: 1024 * 1024 });
  } catch (error) {
    const failure = error as NodeJS.ErrnoException;
    if (failure.code === "ENOENT") throw new RendererUnavailable("Missing executable: " + tool);
    throw new Error(tool + " failed: " + failure.message.slice(0, 500));
  }
}

export async function qaPptx(file: string, outDir: string) {
  const input = resolve(file);
  const buffer = await readFile(input);
  const validation = await validatePptxBuffer(buffer, input);
  if (!validation.valid) throw new Error(validation.errors[0]?.message ?? "Invalid PPTX.");
  const inspected = await inspectPptxBuffer(buffer, input);
  const work = await mkdtemp(join(tmpdir(), "engineer-ppt-"));
  try {
    // Use the validated bytes and a private LibreOffice profile. A concurrent
    // desktop session must not receive this job or supply stale outputs.
    await writeFile(join(work, "deck.pptx"), buffer);
    const profile = pathToFileURL(join(work, "profile")).href;
    await run("soffice", [
      "-env:UserInstallation=" + profile, "--headless", "--norestore", "--convert-to",
      'pdf:impress_pdf_Export:{"ExportHiddenSlides":{"type":"boolean","value":"true"}}',
      "--outdir", work, join(work, "deck.pptx"),
    ], work);
    const pdf = join(work, "deck.pdf");
    const bbox = join(work, "bbox.xml");
    await run("pdftotext", ["-bbox", "-enc", "UTF-8", pdf, bbox], work);
    const results = analyzePages(await readFile(bbox, "utf8"), inspected, validation.warnings,
      await readFrames(buffer, inspected));
    await run("pdftoppm", ["-png", "-scale-to", "1440", pdf, join(work, "page")], work);
    const images = (await readdir(work)).filter(n => /^page-\d+\.png$/.test(n))
      .sort((a, b) => Number(a.slice(5, -4)) - Number(b.slice(5, -4)));
    if (images.length !== results.length ||
        images.some((n, i) => Number(n.slice(5, -4)) !== i + 1)) {
      throw new Error("Incomplete or misnumbered PNG previews.");
    }

    // Each invocation owns only its unique child directory, even on retries.
    const root = resolve(outDir);
    await mkdir(root, { recursive: true });
    const directory = await mkdtemp(join(root, "qa-"));
    try {
      const pages = results.map(r => ({
        ...r, image: join(directory, "slide-" + String(r.page).padStart(3, "0") + ".png"),
      }));
      for (const [i, page] of pages.entries()) {
        const png = await readFile(join(work, images[i]!));
        if (png.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a")
          throw new Error("Invalid PNG for slide " + page.page);
        await writeFile(page.image, png);
      }
      const reviewPages = pages.filter(p => p.findings.length).map(p => p.page);
      const report = {
        input, directory, reportPath: join(directory, "report.json"),
        slideCount: pages.length, reviewPages, pages, warnings: validation.warnings,
        passed: !reviewPages.length && !validation.warningCount,
      };
      await writeFile(report.reportPath, JSON.stringify(report, null, 2) + "\n");
      return report;
    } catch (error) {
      await rm(directory, { recursive: true, force: true });
      throw error;
    }
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

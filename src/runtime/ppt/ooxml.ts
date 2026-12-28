/**
 * Pure-TypeScript OOXML package helpers for `.pptx` / `.potx` files.
 *
 * Theme injection and pptxgenjs compatibility fixes (srgbClr validation,
 * prstDash validation, crossesAt autoZero mending, ZIP directory stripping)
 * follow Apache-2.0 conventions from anthropics/skills (skills/pptx).
 */

import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, posix, relative, resolve } from "node:path";
import JSZip from "jszip";
import {
  normalizeHex6,
  THEME_COLOR_SLOTS,
  type PptTheme,
} from "./themes.js";

export const VALID_PRST_DASHES = new Set([
  "solid",
  "dot",
  "dash",
  "lgDash",
  "dashDot",
  "lgDashDot",
  "lgDashDotDot",
  "sysDash",
  "sysDot",
  "sysDashDot",
  "sysDashDotDot",
]);

export interface OpcRelationship {
  readonly id: string;
  readonly type: string;
  readonly target: string;
  readonly targetMode: string;
}

export function xmlEscape(value: string): string {
  return value
    // Strip illegal XML 1.0 control characters.
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function xmlUnescape(value: string): string {
  return value
    .replace(/&#x([0-9A-Fa-f]+);/g, (_, hex: string) => {
      const cp = Number.parseInt(hex, 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : "";
    })
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const cp = Number.parseInt(dec, 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : "";
    })
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/**
 * Resolve an OPC relationship Target relative to its owning source part
 * (e.g. `ppt/slides/slide1.xml` + `../charts/chart1.xml` -> `ppt/charts/chart1.xml`).
 * Returns `null` for external links.
 */
export function resolveOpcTarget(
  sourcePart: string,
  target: string,
  targetMode = "",
): string | null {
  if (targetMode.toLowerCase() === "external") return null;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(target)) return null;
  const cleaned = target.split("#")[0] ?? "";
  if (!cleaned) return null;
  if (cleaned.startsWith("/")) {
    return posix.normalize(cleaned.slice(1));
  }
  const sourceDir = sourcePart === "" ? "" : posix.dirname(sourcePart);
  const joined = sourceDir === "." || sourceDir === "" ? cleaned : posix.join(sourceDir, cleaned);
  const normalized = posix.normalize(joined);
  return normalized.startsWith("..") ? null : normalized;
}

/**
 * Given a `.rels` ZIP path (e.g. `ppt/slides/_rels/slide1.xml.rels`),
 * return the owning OPC part path (`ppt/slides/slide1.xml`, or `""` for `_rels/.rels`).
 */
export function relsOwnerPart(relsPath: string): string {
  if (relsPath === "_rels/.rels") return "";
  const match = /^(.*?)_rels\/([^/]+)\.rels$/.exec(relsPath);
  if (!match) return "";
  const dir = match[1] ?? "";
  const file = match[2] ?? "";
  return `${dir}${file}`;
}

/**
 * Given an OPC part path (e.g. `ppt/slides/slide1.xml`),
 * return its `.rels` companion path (`ppt/slides/_rels/slide1.xml.rels`).
 */
export function partRelsPath(partPath: string): string {
  if (partPath === "") return "_rels/.rels";
  const dir = posix.dirname(partPath);
  const base = posix.basename(partPath);
  return dir === "." ? `_rels/${base}.rels` : `${dir}/_rels/${base}.rels`;
}

export function extractAttribute(tagText: string, attrName: string): string | undefined {
  const escaped = attrName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(?:^|[\\s<])${escaped}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`);
  const match = re.exec(tagText);
  if (!match) return undefined;
  return xmlUnescape(match[1] ?? match[2] ?? "");
}

export function parseRelationships(xml: string): OpcRelationship[] {
  const rels: OpcRelationship[] = [];
  const re = /<Relationship\b[^>]*>/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(xml)) !== null) {
    const tag = match[0];
    const id = extractAttribute(tag, "Id");
    const type = extractAttribute(tag, "Type");
    const target = extractAttribute(tag, "Target");
    const targetMode = extractAttribute(tag, "TargetMode") ?? "";
    if (id && type && target !== undefined) {
      rels.push({ id, type, target, targetMode });
    }
  }
  return rels;
}

/**
 * Lightweight strict XML well-formedness check tailored for OOXML parts.
 * Returns `null` if well-formed, or an error string describing the first problem.
 */
export function checkXmlWellFormed(xml: string): string | null {
  if (/[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(xml)) {
    return "Contains illegal XML 1.0 control character.";
  }

  // Strip comments and CDATA before scanning tags and entities.
  let stripped = xml;
  if (stripped.includes("<!--")) {
    const commentCheck = stripped.replace(/<!--[\s\S]*?-->/g, "");
    if (commentCheck.includes("<!--")) return "Unclosed XML comment.";
    stripped = commentCheck;
  }
  if (stripped.includes("<![CDATA[")) {
    const cdataCheck = stripped.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, "");
    if (cdataCheck.includes("<![CDATA[")) return "Unclosed CDATA section.";
    stripped = cdataCheck;
  }

  // Detect unescaped '&' (not followed by valid named/numeric entity).
  const badEntity = /&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9A-Fa-f]+);)/.exec(stripped);
  if (badEntity) {
    const snippet = stripped.slice(Math.max(0, badEntity.index - 10), badEntity.index + 24);
    return `Unescaped "&" near ${JSON.stringify(snippet)}.`;
  }

  // Strip XML declaration / processing instructions / DOCTYPE.
  const body = stripped
    .replace(/<\?[\s\S]*?\?>/g, "")
    .replace(/<!DOCTYPE[\s\S]*?>/g, "");

  const stack: string[] = [];
  const tagRe = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[^<>]*?)?)(\/?)>/g;
  let sawRoot = false;
  let match: RegExpExecArray | null;

  while ((match = tagRe.exec(body)) !== null) {
    const isClosing = match[1] === "/";
    const tagName = match[2] ?? "";
    const attrs = match[3] ?? "";
    const isSelfClosing = match[4] === "/";

    if (isClosing) {
      if (isSelfClosing) return `Malformed closing tag </${tagName}/>.`;
      const open = stack.pop();
      if (open !== tagName) {
        return `Mismatched closing tag </${tagName}> (expected </${open ?? "EOF"}>).`;
      }
    } else {
      // Check balanced quotes in attribute list.
      let quote: '"' | "'" | null = null;
      for (let i = 0; i < attrs.length; i += 1) {
        const ch = attrs[i];
        if (quote === null) {
          if (ch === '"' || ch === "'") quote = ch;
        } else if (ch === quote) {
          quote = null;
        }
      }
      if (quote !== null) {
        return `Unclosed attribute quote in <${tagName}>.`;
      }
      sawRoot = true;
      if (!isSelfClosing) {
        stack.push(tagName);
      }
    }
  }

  if (!sawRoot) return "Empty XML document (no root element found).";
  if (stack.length > 0) {
    return `Unclosed XML element <${stack.at(-1)!}>.`;
  }
  return null;
}

function buildThemeXml(existingXml: string, theme: PptTheme): string {
  const safeName = xmlEscape(theme.name);
  const slotElements = THEME_COLOR_SLOTS.map((slot) => {
    const hex = normalizeHex6(theme.colors[slot], `theme.colors.${slot}`);
    return `<a:${slot}><a:srgbClr val="${hex}"/></a:${slot}>`;
  }).join("");

  const clrScheme = `<a:clrScheme name="${safeName}">${slotElements}</a:clrScheme>`;

  let updated = existingXml
    .replace(/<a:clrScheme\b[\s\S]*?<\/a:clrScheme>/, () => clrScheme)
    .replace(
      /(<a:(?:theme|fontScheme)\b[^>]*?\bname=")[^"]*"/g,
      (_, prefix: string) => `${prefix}${safeName}"`,
    );

  // Ensure major/minor Latin and East Asian (CJK) fonts match the chosen theme.
  const safeHead = xmlEscape(theme.headFontFace);
  const safeBody = xmlEscape(theme.bodyFontFace);
  const isCjkFont = (name: string) =>
    /yahei|pingfang|noto\s+sans\s+sc|simhei|heiti|source\s+han|微软雅黑|黑体|思源/i.test(name);
  const safeEaHead = isCjkFont(theme.headFontFace) ? safeHead : "Microsoft YaHei";
  const safeEaBody = isCjkFont(theme.bodyFontFace) ? safeBody : "Microsoft YaHei";

  const patchFontGroup = (xml: string, groupTag: "a:majorFont" | "a:minorFont", latin: string, ea: string) => {
    const re = new RegExp(`(<${groupTag}\\b[^>]*>)([\\s\\S]*?)(<\\/${groupTag}>)`);
    return xml.replace(re, (_, open: string, inner: string, close: string) => {
      let body = inner
        .replace(/(<a:latin\b[^>]*?\btypeface=")[^"]*"/, `$1${latin}"`)
        .replace(/(<a:ea\b[^>]*?\btypeface=")[^"]*"/, `$1${ea}"`)
        .replace(/(<a:font\b[^>]*?\bscript="Hans"[^>]*?\btypeface=")[^"]*"/, `$1${ea}"`);
      if (!/<a:font\b[^>]*\bscript="Hans"/.test(body)) {
        body += `<a:font script="Hans" typeface="${ea}"/>`;
      }
      return `${open}${body}${close}`;
    });
  };

  updated = patchFontGroup(updated, "a:majorFont", safeHead, safeEaHead);
  updated = patchFontGroup(updated, "a:minorFont", safeBody, safeEaBody);

  if (!updated.includes(clrScheme)) {
    throw new Error(
      "ppt/theme/theme1.xml has no <a:clrScheme> element to replace.",
    );
  }

  return updated;
}

export interface ApplyThemeResult {
  readonly themeName: string;
  readonly mendedAutoZeroCount: number;
  readonly strippedDirectoryEntries: number;
}

/**
 * Apply a theme palette to a loaded PPTX JSZip archive in place, validating
 * hex colors and dash styles, mending pptxgenjs chart `<c:crossesAt val="autoZero"/>`,
 * and stripping ZIP folder entries for cloud co-editor compatibility.
 */
export async function applyThemeToZip(
  zip: JSZip,
  theme: PptTheme,
): Promise<ApplyThemeResult> {
  const themePart = "ppt/theme/theme1.xml";
  const themeEntry = zip.file(themePart);
  if (!themeEntry) {
    throw new Error(
      `Archive does not contain ${themePart}; cannot apply theme.`,
    );
  }

  const currentThemeXml = await themeEntry.async("string");
  zip.file(themePart, buildThemeXml(currentThemeXml, theme));

  let mendedAutoZeroCount = 0;

  for (const name of Object.keys(zip.files)) {
    if (!name.endsWith(".xml")) continue;
    const entry = zip.file(name);
    if (!entry) continue;
    let xml = await entry.async("string");

    const badColor = /<a:srgbClr\b[^>]*\bval="((?![0-9A-Fa-f]{6}")[^"]*)"/.exec(xml);
    if (badColor) {
      throw new Error(
        `${name} contains invalid <a:srgbClr val="${badColor[1] ?? ""}"/> (must be 6 hex digits). ` +
          "Check hex-only options such as gridLine.color, shadow.color, or chartColors.",
      );
    }

    for (const match of xml.matchAll(/<a:prstDash\b[^>]*\bval="([^"]*)"/g)) {
      const dashVal = (match[1] ?? "").trim();
      if (!VALID_PRST_DASHES.has(dashVal)) {
        throw new Error(
          `${name} contains invalid <a:prstDash val="${dashVal}"/>. ` +
            `Use one of: ${[...VALID_PRST_DASHES].join(", ")}.`,
        );
      }
    }

    if (xml.includes('<c:crossesAt val="autoZero"/>')) {
      const occurrences = xml.split('<c:crossesAt val="autoZero"/>').length - 1;
      xml = xml.replaceAll('<c:crossesAt val="autoZero"/>', '<c:crosses val="autoZero"/>');
      zip.file(name, xml);
      mendedAutoZeroCount += occurrences;
    }
  }

  let strippedDirectoryEntries = 0;
  for (const name of Object.keys(zip.files)) {
    if (zip.files[name]?.dir) {
      delete zip.files[name];
      strippedDirectoryEntries += 1;
    }
  }

  return {
    themeName: theme.name,
    mendedAutoZeroCount,
    strippedDirectoryEntries,
  };
}

export async function applyThemeToFile(
  deckPath: string,
  theme: PptTheme,
  outPath: string = deckPath,
): Promise<ApplyThemeResult & { readonly outputPath: string }> {
  const inputBuffer = await readFile(deckPath);
  const zip = await JSZip.loadAsync(inputBuffer);
  const result = await applyThemeToZip(zip, theme);
  const outputBuffer = await zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
  });
  await mkdir(dirname(resolve(outPath)), { recursive: true });
  await writeFile(outPath, outputBuffer);
  return {
    ...result,
    outputPath: resolve(outPath),
  };
}

export interface UnpackResult {
  readonly inputPath: string;
  readonly outputDir: string;
  readonly fileCount: number;
  readonly files: string[];
}

export async function unpackPptx(
  inputPath: string,
  outDir: string,
): Promise<UnpackResult> {
  const resolvedInput = resolve(inputPath);
  const resolvedOut = resolve(outDir);
  const buffer = await readFile(resolvedInput);
  const zip = await JSZip.loadAsync(buffer);

  await mkdir(resolvedOut, { recursive: true });
  const extracted: string[] = [];

  for (const [entryName, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue;
    const rawName =
      (entry as { unsafeOriginalName?: string }).unsafeOriginalName ?? entryName;
    const normalized = rawName.replace(/\\/g, "/");
    if (normalized.startsWith("/") || /^[A-Za-z]:/.test(normalized)) {
      throw new Error(`Unsafe absolute ZIP entry path: ${rawName}`);
    }
    if (normalized.split("/").some((segment) => segment === "..")) {
      throw new Error(`ZIP path traversal blocked for entry: ${rawName}`);
    }
    const targetPath = resolve(resolvedOut, normalized);
    const rel = relative(resolvedOut, targetPath);
    if (rel.startsWith("..") || isAbsolute(rel)) {
      throw new Error(`ZIP path traversal blocked for entry: ${rawName}`);
    }
    await mkdir(dirname(targetPath), { recursive: true });
    const data = await entry.async("nodebuffer");
    await writeFile(targetPath, data);
    extracted.push(normalized);
  }

  extracted.sort();
  return {
    inputPath: resolvedInput,
    outputDir: resolvedOut,
    fileCount: extracted.length,
    files: extracted,
  };
}

async function collectFilesRecursively(rootDir: string, currentDir: string): Promise<string[]> {
  const entries = await readdir(currentDir, { withFileTypes: true });
  const results: string[] = [];
  for (const entry of entries) {
    const full = join(currentDir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await collectFilesRecursively(rootDir, full)));
    } else if (entry.isFile()) {
      const rel = relative(rootDir, full).replace(/\\/g, "/");
      results.push(rel);
    }
  }
  return results;
}

export interface PackResult {
  readonly sourceDir: string;
  readonly outputPath: string;
  readonly fileCount: number;
  readonly byteLength: number;
}

export async function packPptx(
  sourceDir: string,
  outFile: string,
): Promise<PackResult> {
  const resolvedSource = resolve(sourceDir);
  const resolvedOut = resolve(outFile);
  const info = await stat(resolvedSource).catch(() => null);
  if (!info?.isDirectory()) {
    throw new Error(`Source directory not found: ${resolvedSource}`);
  }

  const files = (await collectFilesRecursively(resolvedSource, resolvedSource)).sort();
  if (!files.includes("[Content_Types].xml")) {
    throw new Error(
      `Source directory ${resolvedSource} is missing [Content_Types].xml and does not appear to be an unpacked PPTX package.`,
    );
  }

  const zip = new JSZip();
  for (const rel of files) {
    const data = await readFile(join(resolvedSource, rel));
    zip.file(rel, data);
  }

  // Strip any implicit directory entries JSZip creates for nested paths.
  for (const name of Object.keys(zip.files)) {
    if (zip.files[name]?.dir) delete zip.files[name];
  }

  const buffer = await zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
  });
  await mkdir(dirname(resolvedOut), { recursive: true });
  await writeFile(resolvedOut, buffer);

  return {
    sourceDir: resolvedSource,
    outputPath: resolvedOut,
    fileCount: files.length,
    byteLength: buffer.byteLength,
  };
}

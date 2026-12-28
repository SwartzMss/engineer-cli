/**
 * Pure-TypeScript `.pptx` / `.potx` / `.pptm` / `.ppsx` inspector.
 *
 * Extracts slide text, titles, tables, embedded chart series, picture alt text,
 * speaker notes, theme colors, slide dimensions, and placeholder residue without
 * requiring Python or LibreOffice.
 */

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import JSZip from "jszip";
import {
  extractAttribute,
  parseRelationships,
  partRelsPath,
  resolveOpcTarget,
  xmlUnescape,
} from "./ooxml.js";
import { THEME_COLOR_SLOTS } from "./themes.js";

const EMU_PER_INCH = 914400;

export const PLACEHOLDER_PATTERNS: readonly RegExp[] = [
  /\bx{3,}\b/i,
  /\blorem\s+ipsum\b/i,
  /\bTODO\b/,
  /\bTBD\b/,
  /\[insert\b/i,
  /\bclick\s+to\s+add\s+(title|text|subtitle)\b/i,
  /\bthis\s+(page|slide)\s+layout\b/i,
  /待补充|待填写|待定|待完善|待确认内容/,
  /点击(?:此处)?添加(?:标题|副标题|文本|内容)/,
  /请在此(?:输入|填写|添加)/,
  /示例(?:文本|标题|内容)/,
];

export interface InspectedShape {
  readonly id: string;
  readonly name: string;
  readonly kind: "text" | "shape" | "image" | "table" | "chart" | "group";
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly textPreview: string;
}

export interface InspectedChart {
  readonly title: string | null;
  readonly chartType: string;
  readonly categories: string[];
  readonly series: { readonly name: string; readonly values: string[] }[];
}

export interface InspectedImage {
  readonly name: string;
  readonly alt: string;
  readonly target: string | null;
}

export interface InspectedSlide {
  readonly number: number;
  readonly part: string;
  readonly title: string | null;
  readonly texts: string[];
  readonly tables: string[][][];
  readonly charts: InspectedChart[];
  readonly images: InspectedImage[];
  readonly notes: string | null;
  readonly placeholderMatches: string[];
  readonly shapes?: InspectedShape[];
}

export interface InspectResult {
  readonly file: string;
  readonly slideCount: number;
  readonly metadata: {
    readonly title: string | null;
    readonly author: string | null;
    readonly subject: string | null;
    readonly company: string | null;
  };
  readonly slideSize: {
    readonly widthInches: number;
    readonly heightInches: number;
  } | null;
  readonly theme: {
    readonly name: string | null;
    readonly majorFont: string | null;
    readonly minorFont: string | null;
    readonly majorEaFont?: string | null;
    readonly minorEaFont?: string | null;
    readonly colors: Record<string, string>;
  } | null;
  readonly sections: string[];
  readonly slides: InspectedSlide[];
  readonly placeholderMatches: { readonly slide: number; readonly match: string }[];
  readonly markdown: string;
}

function firstTagText(xml: string, tagPattern: string): string | null {
  const re = new RegExp(`<${tagPattern}\\b[^>]*>([\\s\\S]*?)<\\/${tagPattern}>`);
  const match = re.exec(xml);
  if (!match) return null;
  const text = xmlUnescape((match[1] ?? "").replace(/<[^>]+>/g, "")).trim();
  return text || null;
}

function extractParagraphs(xmlFragment: string): string[] {
  const paragraphs: string[] = [];
  const pRe = /<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g;
  let pMatch: RegExpExecArray | null;
  while ((pMatch = pRe.exec(xmlFragment)) !== null) {
    const body = pMatch[1] ?? "";
    const parts: string[] = [];
    const tokenRe = /<a:t(?:\s+[^>]*)?>([\s\S]*?)<\/a:t>|<a:br\b[^>]*\/>|<a:tab\b[^>]*\/>/g;
    let tok: RegExpExecArray | null;
    while ((tok = tokenRe.exec(body)) !== null) {
      if (tok[0].startsWith("<a:br")) {
        parts.push("\n");
      } else if (tok[0].startsWith("<a:tab")) {
        parts.push("\t");
      } else {
        parts.push(xmlUnescape(tok[1] ?? ""));
      }
    }
    const joined = parts.join("").trim();
    if (joined) paragraphs.push(joined);
  }
  return paragraphs;
}

function extractPosition(xmlFragment: string): { top: number; left: number } {
  const offMatch = /<a:off\b[^>]*>/.exec(xmlFragment);
  if (!offMatch) return { top: 0, left: 0 };
  const x = Number.parseInt(extractAttribute(offMatch[0], "x") ?? "0", 10);
  const y = Number.parseInt(extractAttribute(offMatch[0], "y") ?? "0", 10);
  return {
    top: Number.isFinite(y) ? y : 0,
    left: Number.isFinite(x) ? x : 0,
  };
}

/**
 * Extract top-level balanced XML blocks matching `<tagName ...>...</tagName>`.
 * Handles nested elements with the same tag name (e.g. nested `<p:grpSp>`).
 */
function extractBalancedBlocks(xml: string, tagNames: readonly string[]): { tag: string; xml: string }[] {
  const results: { tag: string; xml: string }[] = [];
  const nameGroup = tagNames.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const tokenRe = new RegExp(`<(\\/?)(${nameGroup})(?=[\\s/>])([^>]*?)(\\/?)>`, "g");
  let depth = 0;
  let currentTag = "";
  let startIdx = -1;
  let match: RegExpExecArray | null;

  while ((match = tokenRe.exec(xml)) !== null) {
    const isClose = match[1] === "/";
    const tag = match[2] ?? "";
    const isSelfClose = match[4] === "/";

    if (!isClose) {
      if (depth === 0) {
        if (isSelfClose) {
          results.push({ tag, xml: match[0] });
          continue;
        }
        currentTag = tag;
        startIdx = match.index;
        depth = 1;
      } else if (!isSelfClose && tag === currentTag) {
        depth += 1;
      }
    } else if (depth > 0 && tag === currentTag) {
      depth -= 1;
      if (depth === 0 && startIdx >= 0) {
        results.push({
          tag: currentTag,
          xml: xml.slice(startIdx, match.index + match[0].length),
        });
        startIdx = -1;
        currentTag = "";
      }
    }
  }
  return results;
}

function extractTableRows(tblXml: string): string[][] {
  const rows: string[][] = [];
  const trBlocks = extractBalancedBlocks(tblXml, ["a:tr"]);
  for (const tr of trBlocks) {
    const cells: string[] = [];
    const tcBlocks = extractBalancedBlocks(tr.xml, ["a:tc"]);
    for (const tc of tcBlocks) {
      const text = extractParagraphs(tc.xml).join(" ").replace(/\s+/g, " ").trim();
      cells.push(text);
    }
    if (cells.length > 0) rows.push(cells);
  }
  return rows;
}

function extractChartCacheValues(fragment: string): string[] {
  const points: { idx: number; val: string }[] = [];
  const ptRe = /<c:pt\b[^>]*>([\s\S]*?)<\/c:pt>/g;
  let match: RegExpExecArray | null;
  let seq = 0;
  while ((match = ptRe.exec(fragment)) !== null) {
    const idxAttr = extractAttribute(match[0], "idx");
    const idx = idxAttr !== undefined ? Number.parseInt(idxAttr, 10) : seq;
    const val = firstTagText(match[1] ?? "", "c:v") ?? "";
    points.push({ idx: Number.isFinite(idx) ? idx : seq, val });
    seq += 1;
  }
  points.sort((a, b) => a.idx - b.idx);
  return points.map((p) => p.val);
}

function parseChartXml(chartXml: string): InspectedChart {
  const titleMatch = /<c:title\b[^>]*>([\s\S]*?)<\/c:title>/.exec(chartXml);
  const title = titleMatch ? extractParagraphs(titleMatch[1] ?? "").join(" ").trim() || null : null;

  const chartTypeMatch =
    /<c:(barChart|bar3DChart|lineChart|line3DChart|areaChart|area3DChart|pieChart|pie3DChart|doughnutChart|scatterChart|bubbleChart|radarChart|ofPieChart)\b/.exec(
      chartXml,
    );
  const chartType = chartTypeMatch?.[1]?.replace(/Chart$/, "") ?? "unknown";

  const serBlocks = extractBalancedBlocks(chartXml, ["c:ser"]);
  let categories: string[] = [];
  const series: { name: string; values: string[] }[] = [];

  for (const [idx, ser] of serBlocks.entries()) {
    const txMatch = /<c:tx\b[^>]*>([\s\S]*?)<\/c:tx>/.exec(ser.xml);
    const txName = txMatch
      ? firstTagText(txMatch[1] ?? "", "c:v") ?? `Series ${String(idx + 1)}`
      : `Series ${String(idx + 1)}`;

    if (categories.length === 0) {
      const catMatch = /<c:cat\b[^>]*>([\s\S]*?)<\/c:cat>/.exec(ser.xml);
      if (catMatch) {
        categories = extractChartCacheValues(catMatch[1] ?? "");
      }
    }

    const valMatch = /<c:(?:val|yVal)\b[^>]*>([\s\S]*?)<\/c:(?:val|yVal)>/.exec(ser.xml);
    const values = valMatch ? extractChartCacheValues(valMatch[1] ?? "") : [];
    series.push({ name: txName, values });
  }

  return { title, chartType, categories, series };
}

function formatMarkdownTable(rows: readonly (readonly string[])[]): string[] {
  if (rows.length === 0) return [];
  const colCount = Math.max(...rows.map((r) => r.length));
  const escapeCell = (cell: string) =>
    cell.replace(/\s+/g, " ").trim().replace(/\|/g, "\\|");
  const lines = rows.map((row) => {
    const padded = Array.from({ length: colCount }, (_, i) => escapeCell(row[i] ?? ""));
    return `| ${padded.join(" | ")} |`;
  });
  lines.splice(1, 0, `|${" --- |".repeat(colCount)}`);
  return lines;
}

function findPlaceholderResidues(texts: readonly string[]): string[] {
  const hits: string[] = [];
  const seen = new Set<string>();
  for (const text of texts) {
    for (const pattern of PLACEHOLDER_PATTERNS) {
      const m = pattern.exec(text);
      if (m) {
        const value = m[0];
        if (!seen.has(value.toLowerCase())) {
          seen.add(value.toLowerCase());
          hits.push(value);
        }
      }
    }
  }
  return hits;
}

function extractBoxInches(xmlFragment: string): { x: number; y: number; w: number; h: number } {
  const offMatch = /<a:off\b[^>]*>/.exec(xmlFragment);
  const extMatch = /<a:ext\b[^>]*>/.exec(xmlFragment);
  const round = (emu: number) => Math.round((emu / EMU_PER_INCH) * 100) / 100;
  const x = offMatch ? Number.parseInt(extractAttribute(offMatch[0], "x") ?? "0", 10) : 0;
  const y = offMatch ? Number.parseInt(extractAttribute(offMatch[0], "y") ?? "0", 10) : 0;
  const cx = extMatch ? Number.parseInt(extractAttribute(extMatch[0], "cx") ?? "0", 10) : 0;
  const cy = extMatch ? Number.parseInt(extractAttribute(extMatch[0], "cy") ?? "0", 10) : 0;
  return {
    x: Number.isFinite(x) ? round(x) : 0,
    y: Number.isFinite(y) ? round(y) : 0,
    w: Number.isFinite(cx) ? round(cx) : 0,
    h: Number.isFinite(cy) ? round(cy) : 0,
  };
}

function parseThemeSummary(themeXml: string): InspectResult["theme"] {
  const themeTag = /<a:theme\b[^>]*>/.exec(themeXml);
  const name = themeTag ? extractAttribute(themeTag[0], "name") ?? null : null;

  const majorBlock = /<a:majorFont\b[^>]*>([\s\S]*?)<\/a:majorFont>/.exec(themeXml)?.[1] ?? "";
  const minorBlock = /<a:minorFont\b[^>]*>([\s\S]*?)<\/a:minorFont>/.exec(themeXml)?.[1] ?? "";
  const pickLatin = (block: string) => {
    const m = /<a:latin\b[^>]*>/.exec(block);
    return m ? extractAttribute(m[0], "typeface") ?? null : null;
  };
  const pickEa = (block: string) => {
    const ea = /<a:ea\b[^>]*>/.exec(block);
    const eaFace = ea ? extractAttribute(ea[0], "typeface") : undefined;
    if (eaFace) return eaFace;
    const hans = /<a:font\b[^>]*\bscript="Hans"[^>]*>/.exec(block);
    return hans ? extractAttribute(hans[0], "typeface") ?? null : null;
  };
  const majorFont = pickLatin(majorBlock);
  const minorFont = pickLatin(minorBlock);
  const majorEaFont = pickEa(majorBlock);
  const minorEaFont = pickEa(minorBlock);

  const colors: Record<string, string> = {};
  const schemeMatch = /<a:clrScheme\b[^>]*>([\s\S]*?)<\/a:clrScheme>/.exec(themeXml);
  if (schemeMatch) {
    const schemeBody = schemeMatch[1] ?? "";
    for (const slot of THEME_COLOR_SLOTS) {
      const slotRe = new RegExp(`<a:${slot}\\b[^>]*>([\\s\\S]*?)<\\/a:${slot}>`);
      const slotMatch = slotRe.exec(schemeBody);
      if (!slotMatch) continue;
      const srgb = /<a:srgbClr\b[^>]*>/.exec(slotMatch[1] ?? "");
      const sys = /<a:sysClr\b[^>]*>/.exec(slotMatch[1] ?? "");
      const val =
        (srgb ? extractAttribute(srgb[0], "val") : undefined) ??
        (sys ? extractAttribute(sys[0], "lastClr") ?? extractAttribute(sys[0], "val") : undefined);
      if (val) colors[slot] = val;
    }
  }

  return {
    name,
    majorFont,
    minorFont,
    ...(majorEaFont ? { majorEaFont } : {}),
    ...(minorEaFont ? { minorEaFont } : {}),
    colors,
  };
}

export interface InspectOptions {
  readonly includeShapes?: boolean;
}

export async function inspectPptxBuffer(
  buffer: Buffer,
  displayPath: string,
  options: InspectOptions = {},
): Promise<InspectResult> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch (error) {
    throw new Error(
      `${displayPath} is not a valid ZIP/PPTX archive (${error instanceof Error ? error.message : String(error)}).`,
    );
  }

  const presEntry = zip.file("ppt/presentation.xml");
  const presRelsEntry = zip.file("ppt/_rels/presentation.xml.rels");
  if (!presEntry || !presRelsEntry) {
    throw new Error(
      `${displayPath} is missing ppt/presentation.xml or its relationships (not a valid .pptx/.potx file).`,
    );
  }

  const presXml = await presEntry.async("string");
  const presRels = parseRelationships(await presRelsEntry.async("string"));
  const presRelById = new Map(presRels.map((rel) => [rel.id, rel]));

  // Metadata
  const coreXml = await zip.file("docProps/core.xml")?.async("string");
  const appXml = await zip.file("docProps/app.xml")?.async("string");
  const metadata = {
    title: coreXml ? firstTagText(coreXml, "dc:title") : null,
    author: coreXml ? firstTagText(coreXml, "dc:creator") : null,
    subject: coreXml ? firstTagText(coreXml, "dc:subject") : null,
    company: appXml ? firstTagText(appXml, "Company") : null,
  };

  // Slide size
  let slideSize: InspectResult["slideSize"] = null;
  const sldSzMatch = /<p:sldSz\b[^>]*>/.exec(presXml);
  if (sldSzMatch) {
    const cx = Number.parseInt(extractAttribute(sldSzMatch[0], "cx") ?? "", 10);
    const cy = Number.parseInt(extractAttribute(sldSzMatch[0], "cy") ?? "", 10);
    if (Number.isFinite(cx) && Number.isFinite(cy) && cx > 0 && cy > 0) {
      slideSize = {
        widthInches: Math.round((cx / EMU_PER_INCH) * 1000) / 1000,
        heightInches: Math.round((cy / EMU_PER_INCH) * 1000) / 1000,
      };
    }
  }

  // Theme
  const themeEntry = zip.file("ppt/theme/theme1.xml");
  const theme = themeEntry ? parseThemeSummary(await themeEntry.async("string")) : null;

  // Sections
  const sections: string[] = [];
  for (const match of presXml.matchAll(/<p14:section\b[^>]*>/g)) {
    const secName = extractAttribute(match[0], "name");
    if (secName) sections.push(secName);
  }

  // Slide ordering from <p:sldIdLst>
  const slideParts: string[] = [];
  const sldIdLstMatch = /<p:sldIdLst\b[^>]*>([\s\S]*?)<\/p:sldIdLst>/.exec(presXml);
  if (sldIdLstMatch) {
    for (const match of (sldIdLstMatch[1] ?? "").matchAll(/<p:sldId\b[^>]*>/g)) {
      const rId = extractAttribute(match[0], "r:id");
      if (!rId) continue;
      const rel = presRelById.get(rId);
      if (!rel) continue;
      const resolved = resolveOpcTarget("ppt/presentation.xml", rel.target, rel.targetMode);
      if (resolved) slideParts.push(resolved);
    }
  }

  const slides: InspectedSlide[] = [];
  const allPlaceholders: { slide: number; match: string }[] = [];
  const markdownBlocks: string[] = [];

  for (const [idx, slidePart] of slideParts.entries()) {
    const slideNumber = idx + 1;
    const slideEntry = zip.file(slidePart);
    if (!slideEntry) continue;
    const slideXml = await slideEntry.async("string");
    const slideRelsXml = await zip.file(partRelsPath(slidePart))?.async("string");
    const slideRels = slideRelsXml ? parseRelationships(slideRelsXml) : [];
    const slideRelById = new Map(slideRels.map((rel) => [rel.id, rel]));

    const spTreeMatch = /<p:spTree\b[^>]*>([\s\S]*?)<\/p:spTree>/.exec(slideXml);
    const spTree = spTreeMatch?.[1] ?? slideXml;

    const topShapes = extractBalancedBlocks(spTree, [
      "p:sp",
      "p:graphicFrame",
      "p:pic",
      "p:grpSp",
    ]);

    const sortedShapes = topShapes
      .map((block, order) => ({ block, order, pos: extractPosition(block.xml) }))
      .sort((a, b) => a.pos.top - b.pos.top || a.pos.left - b.pos.left || a.order - b.order);

    let slideTitle: string | null = null;
    const texts: string[] = [];
    const tables: string[][][] = [];
    const charts: InspectedChart[] = [];
    const images: InspectedImage[] = [];
    const shapes: InspectedShape[] = [];
    const mdLines: string[] = [`<!-- Slide number: ${String(slideNumber)} -->`];

    const recordShape = (
      xml: string,
      kind: InspectedShape["kind"],
      textPreview: string,
    ) => {
      if (!options.includeShapes) return;
      const cNvPr = /<p:cNvPr\b[^>]*>/.exec(xml);
      const id = (cNvPr ? extractAttribute(cNvPr[0], "id") : undefined) ?? String(shapes.length + 1);
      const name = (cNvPr ? extractAttribute(cNvPr[0], "name") : undefined) ?? kind;
      const box = extractBoxInches(xml);
      shapes.push({
        id,
        name,
        kind,
        ...box,
        textPreview: textPreview.replace(/\s+/g, " ").trim().slice(0, 80),
      });
    };

    const processShape = async (block: { tag: string; xml: string }): Promise<void> => {
      if (block.tag === "p:grpSp") {
        recordShape(block.xml, "group", "");
        // Strip outer <p:grpSp> wrapper to inspect child shapes in reading order.
        const inner = block.xml.replace(/^<p:grpSp\b[^>]*>/, "").replace(/<\/p:grpSp>$/, "");
        const children = extractBalancedBlocks(inner, ["p:sp", "p:graphicFrame", "p:pic", "p:grpSp"])
          .map((child, order) => ({ child, order, pos: extractPosition(child.xml) }))
          .sort((a, b) => a.pos.top - b.pos.top || a.pos.left - b.pos.left || a.order - b.order);
        for (const item of children) {
          await processShape(item.child);
        }
        return;
      }

      if (block.tag === "p:pic") {
        const cNvPr = /<p:cNvPr\b[^>]*>/.exec(block.xml);
        const name = (cNvPr ? extractAttribute(cNvPr[0], "name") : undefined) ?? "Picture";
        const alt = (cNvPr ? extractAttribute(cNvPr[0], "descr") : undefined) ?? "";
        const blip = /<a:blip\b[^>]*>/.exec(block.xml);
        const embedId = blip ? extractAttribute(blip[0], "r:embed") : undefined;
        const rel = embedId ? slideRelById.get(embedId) : undefined;
        const target = rel ? resolveOpcTarget(slidePart, rel.target, rel.targetMode) : null;
        images.push({ name, alt, target });
        recordShape(block.xml, "image", alt || name);
        mdLines.push(`![${alt || name}](${target ?? name})`);
        return;
      }

      if (block.tag === "p:graphicFrame") {
        const tblMatch = /<a:tbl\b[^>]*>[\s\S]*?<\/a:tbl>/.exec(block.xml);
        if (tblMatch) {
          const rows = extractTableRows(tblMatch[0]);
          if (rows.length > 0) {
            tables.push(rows);
            recordShape(block.xml, "table", rows[0]?.join(" | ") ?? "");
            mdLines.push("", ...formatMarkdownTable(rows), "");
          }
        }
        const chartRef = /<c:chart\b[^>]*>/.exec(block.xml);
        if (chartRef) {
          const rId = extractAttribute(chartRef[0], "r:id");
          const rel = rId ? slideRelById.get(rId) : undefined;
          const chartPart = rel ? resolveOpcTarget(slidePart, rel.target, rel.targetMode) : null;
          const chartXml = chartPart ? await zip.file(chartPart)?.async("string") : undefined;
          if (chartXml) {
            const chart = parseChartXml(chartXml);
            charts.push(chart);
            recordShape(block.xml, "chart", chart.title ?? `${chart.chartType} chart`);
            mdLines.push("", `### Chart${chart.title ? `: ${chart.title}` : ""} (${chart.chartType})`);
            if (chart.categories.length > 0 && chart.series.length > 0) {
              const chartRows: string[][] = [
                ["Category", ...chart.series.map((s) => s.name)],
                ...chart.categories.map((cat, i) => [
                  cat,
                  ...chart.series.map((s) => s.values[i] ?? ""),
                ]),
              ];
              mdLines.push("", ...formatMarkdownTable(chartRows), "");
            }
          }
        }
        return;
      }

      if (block.tag === "p:sp") {
        const paragraphs = extractParagraphs(block.xml);
        if (paragraphs.length === 0) {
          recordShape(block.xml, "shape", "");
          return;
        }
        const joined = paragraphs.join("\n");
        recordShape(block.xml, "text", joined);
        const phMatch = /<p:ph\b[^>]*>/.exec(block.xml);
        const phType = phMatch ? extractAttribute(phMatch[0], "type") : undefined;
        const isSlideNumber = phType === "sldNum";
        if (isSlideNumber) return;

        const isTitlePh = phType === "title" || phType === "ctrTitle";
        if (slideTitle === null && (isTitlePh || texts.length === 0)) {
          slideTitle = paragraphs[0] ?? null;
          mdLines.push(`# ${joined}`);
        } else {
          mdLines.push(joined);
        }
        texts.push(joined);
      }
    };

    for (const item of sortedShapes) {
      await processShape(item.block);
    }

    // Speaker notes
    let notes: string | null = null;
    const notesRel = slideRels.find((rel) => rel.type.includes("notesSlide"));
    if (notesRel) {
      const notesPart = resolveOpcTarget(slidePart, notesRel.target, notesRel.targetMode);
      const notesXml = notesPart ? await zip.file(notesPart)?.async("string") : undefined;
      if (notesXml) {
        const notesShapes = extractBalancedBlocks(notesXml, ["p:sp"]);
        const noteParagraphs: string[] = [];
        for (const sp of notesShapes) {
          const ph = /<p:ph\b[^>]*>/.exec(sp.xml);
          const phType = ph ? extractAttribute(ph[0], "type") : undefined;
          if (phType === "sldNum" || phType === "sldImg") continue;
          noteParagraphs.push(...extractParagraphs(sp.xml));
        }
        const combined = noteParagraphs.join("\n").trim();
        if (combined) {
          notes = combined;
          mdLines.push("", "### Notes:", combined);
        }
      }
    }

    const allSlideStrings = [
      ...texts,
      ...tables.flatMap((t) => t.flat()),
      ...charts.flatMap((c) => [c.title ?? "", ...c.categories, ...c.series.map((s) => s.name)]),
      notes ?? "",
    ];
    const placeholders = findPlaceholderResidues(allSlideStrings);
    for (const hit of placeholders) {
      allPlaceholders.push({ slide: slideNumber, match: hit });
    }

    slides.push({
      number: slideNumber,
      part: slidePart,
      title: slideTitle,
      texts,
      tables,
      charts,
      images,
      notes,
      placeholderMatches: placeholders,
      ...(options.includeShapes ? { shapes } : {}),
    });

    markdownBlocks.push(mdLines.join("\n").replace(/\n{3,}/g, "\n\n").trim());
  }

  return {
    file: displayPath,
    slideCount: slides.length,
    metadata,
    slideSize,
    theme,
    sections,
    slides,
    placeholderMatches: allPlaceholders,
    markdown: markdownBlocks.join("\n\n") || "[no slides]",
  };
}

export async function inspectPptxFile(
  filePath: string,
  options: InspectOptions = {},
): Promise<InspectResult> {
  const resolved = resolve(filePath);
  const buffer = await readFile(resolved);
  return inspectPptxBuffer(buffer, resolved, options);
}

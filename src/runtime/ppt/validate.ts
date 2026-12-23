/**
 * Pure-TypeScript OOXML & PowerPoint compatibility validator.
 *
 * Catches structural and pptxgenjs-specific faults that cause PowerPoint to
 * refuse or prompt to repair a `.pptx` / `.potx` file, without requiring Python
 * or XSD toolchains.
 */

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import JSZip from "jszip";
import { inspectPptxBuffer } from "./inspect.js";
import {
  checkXmlWellFormed,
  extractAttribute,
  parseRelationships,
  partRelsPath,
  relsOwnerPart,
  resolveOpcTarget,
  VALID_PRST_DASHES,
} from "./ooxml.js";

export interface ValidationIssue {
  readonly code: string;
  readonly severity: "error" | "warning";
  readonly part: string;
  readonly message: string;
  readonly fix: string;
}

export interface ValidateResult {
  readonly valid: boolean;
  readonly file: string;
  readonly slideCount: number;
  readonly errorCount: number;
  readonly warningCount: number;
  readonly errors: ValidationIssue[];
  readonly warnings: ValidationIssue[];
}

const REQUIRED_PARTS = [
  "[Content_Types].xml",
  "_rels/.rels",
  "ppt/presentation.xml",
  "ppt/_rels/presentation.xml.rels",
] as const;

// Small EMU tolerance (~0.05 in) for rounding in shape edges.
const BOUNDS_TOLERANCE_EMU = 45_720;

export async function validatePptxBuffer(
  buffer: Buffer,
  displayPath: string,
): Promise<ValidateResult> {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch (error) {
    errors.push({
      code: "PPT_INVALID_ZIP",
      severity: "error",
      part: displayPath,
      message: `Not a readable ZIP archive: ${error instanceof Error ? error.message : String(error)}`,
      fix: "Regenerate the .pptx file; legacy binary .ppt and password-protected files are unsupported.",
    });
    return {
      valid: false,
      file: displayPath,
      slideCount: 0,
      errorCount: errors.length,
      warningCount: 0,
      errors,
      warnings,
    };
  }

  // 1. Directory entries warning (cloud co-editing compatibility)
  const dirEntries = Object.keys(zip.files).filter((name) => zip.files[name]?.dir);
  if (dirEntries.length > 0) {
    warnings.push({
      code: "PPT_ZIP_DIR_ENTRIES",
      severity: "warning",
      part: dirEntries[0]!,
      message: `Archive contains ${String(dirEntries.length)} folder entry/entries (e.g. "${dirEntries[0]!}") that some cloud co-editors reject.`,
      fix: 'Run "engineer-cli ppt theme" or repack with "engineer-cli ppt pack" to strip directory entries.',
    });
  }

  // 2. Required core OPC parts
  const existingFiles = new Set(
    Object.keys(zip.files).filter((name) => !zip.files[name]?.dir),
  );
  for (const required of REQUIRED_PARTS) {
    if (!existingFiles.has(required)) {
      errors.push({
        code: "PPT_MISSING_CORE_PART",
        severity: "error",
        part: required,
        message: `Required OOXML part is missing: ${required}`,
        fix: "Rebuild the presentation with ppt build or ensure zip root contains [Content_Types].xml.",
      });
    }
  }

  // Load all XML and .rels strings once
  const xmlParts = new Map<string, string>();
  for (const name of existingFiles) {
    if (name.endsWith(".xml") || name.endsWith(".rels")) {
      const entry = zip.file(name);
      if (!entry) continue;
      const content = await entry.async("string");
      xmlParts.set(name, content);

      // 3. Strict XML well-formedness check
      const xmlErr = checkXmlWellFormed(content);
      if (xmlErr !== null) {
        errors.push({
          code: "PPT_MALFORMED_XML",
          severity: "error",
          part: name,
          message: `Malformed XML in ${name}: ${xmlErr}`,
          fix: 'Escape bare "&" as "&amp;" (especially in pres.company and master/layout names) and ensure all tags are closed.',
        });
      }
    }
  }

  // 4. Relationship target integrity across all .rels parts
  const notesTargets = new Map<string, string[]>();
  for (const [relsName, relsXml] of xmlParts) {
    if (!relsName.endsWith(".rels")) continue;
    const owner = relsOwnerPart(relsName);
    const rels = parseRelationships(relsXml);

    let slideLayoutCount = 0;
    const isSlideRels = /^ppt\/slides\/_rels\/slide\d+\.xml\.rels$/i.test(relsName);

    for (const rel of rels) {
      if (isSlideRels && rel.type.includes("slideLayout")) {
        slideLayoutCount += 1;
      }

      const resolved = resolveOpcTarget(owner, rel.target, rel.targetMode);
      if (resolved === null) continue; // external URL

      if (!existingFiles.has(resolved)) {
        errors.push({
          code: "PPT_BROKEN_RELATIONSHIP",
          severity: "error",
          part: relsName,
          message: `Relationship ${rel.id} points to missing part "${resolved}" (Target="${rel.target}").`,
          fix: "Remove the dangling Relationship entry or include the missing target file in the package.",
        });
      }

      if (isSlideRels && rel.type.includes("notesSlide")) {
        const list = notesTargets.get(resolved) ?? [];
        list.push(owner);
        notesTargets.set(resolved, list);
      }
    }

    if (isSlideRels && slideLayoutCount > 1) {
      errors.push({
        code: "PPT_DUPLICATE_SLIDE_LAYOUT",
        severity: "error",
        part: relsName,
        message: `Slide has ${String(slideLayoutCount)} slideLayout relationships (must have at most 1).`,
        fix: "Keep exactly one slideLayout Relationship in the slide's .rels file.",
      });
    }
  }

  // 5. Shared notesSlide check
  for (const [notesPart, owners] of notesTargets) {
    if (owners.length > 1) {
      errors.push({
        code: "PPT_SHARED_NOTES_SLIDE",
        severity: "error",
        part: notesPart,
        message: `Notes slide "${notesPart}" is referenced by multiple slides: ${owners.join(", ")}.`,
        fix: "Give each slide its own notesSlide part or remove duplicate notesSlide relationships.",
      });
    }
  }

  // 6. Presentation-level checks (sldIdLst, sldMasterIdLst, notesMasterIdLst order & r:id resolution)
  let slideCount = 0;
  let canvasCx: number | null = null;
  let canvasCy: number | null = null;
  const presXml = xmlParts.get("ppt/presentation.xml");
  const presRelsXml = xmlParts.get("ppt/_rels/presentation.xml.rels");
  if (presXml && presRelsXml) {
    const presRelIds = new Set(parseRelationships(presRelsXml).map((r) => r.id));

    for (const tag of ["p:sldId", "p:sldMasterId", "p:notesMasterId"] as const) {
      const re = new RegExp(`<${tag}\\b[^>]*>`, "g");
      for (const match of presXml.matchAll(re)) {
        const rId = extractAttribute(match[0], "r:id");
        if (tag === "p:sldId") slideCount += 1;
        if (!rId || !presRelIds.has(rId)) {
          errors.push({
            code: "PPT_UNRESOLVED_REL_ID",
            severity: "error",
            part: "ppt/presentation.xml",
            message: `<${tag}> references unknown relationship id "${rId ?? ""}".`,
            fix: "Ensure every r:id in ppt/presentation.xml exists in ppt/_rels/presentation.xml.rels.",
          });
        }
      }
    }

    // Check <p:notesMasterIdLst> ordering relative to <p:sldIdLst>
    const sldLstIdx = presXml.indexOf("<p:sldIdLst");
    const notesMasterIdx = presXml.indexOf("<p:notesMasterIdLst");
    if (sldLstIdx >= 0 && notesMasterIdx >= 0 && notesMasterIdx < sldLstIdx) {
      // Check if slideMaster and notesMaster share theme1.xml (pptxgenjs layout)
      const sldMasterRels = xmlParts.get("ppt/slideMasters/_rels/slideMaster1.xml.rels");
      const notesMasterRels = xmlParts.get("ppt/notesMasters/_rels/notesMaster1.xml.rels");
      if (sldMasterRels && notesMasterRels) {
        const sldTheme = parseRelationships(sldMasterRels).find((r) => r.type.includes("theme"));
        const notesTheme = parseRelationships(notesMasterRels).find((r) => r.type.includes("theme"));
        const sldResolved = sldTheme
          ? resolveOpcTarget("ppt/slideMasters/slideMaster1.xml", sldTheme.target, sldTheme.targetMode)
          : null;
        const notesResolved = notesTheme
          ? resolveOpcTarget("ppt/notesMasters/notesMaster1.xml", notesTheme.target, notesTheme.targetMode)
          : null;
        if (sldResolved && sldResolved === notesResolved) {
          errors.push({
            code: "PPT_SHARED_MASTER_THEME_ORDER",
            severity: "error",
            part: "ppt/presentation.xml",
            message: "<p:notesMasterIdLst> precedes <p:sldIdLst> while sharing a theme with slideMaster.",
            fix: "Keep <p:notesMasterIdLst> directly after <p:sldIdLst> (never reorder children of <p:presentation>).",
          });
        }
      }
    }

    const sldSzMatch = /<p:sldSz\b[^>]*>/.exec(presXml);
    if (sldSzMatch) {
      const cx = Number.parseInt(extractAttribute(sldSzMatch[0], "cx") ?? "", 10);
      const cy = Number.parseInt(extractAttribute(sldSzMatch[0], "cy") ?? "", 10);
      if (Number.isFinite(cx) && Number.isFinite(cy) && cx > 0 && cy > 0) {
        canvasCx = cx;
        canvasCy = cy;
      }
    }
  }

  // 7. Slide master layout r:id checks
  for (const [partName, xml] of xmlParts) {
    if (!/^ppt\/slideMasters\/slideMaster\d+\.xml$/i.test(partName)) continue;
    const relsXml = xmlParts.get(partRelsPath(partName));
    if (!relsXml) continue;
    const relIds = new Set(parseRelationships(relsXml).map((r) => r.id));
    for (const match of xml.matchAll(/<p:sldLayoutId\b[^>]*>/g)) {
      const rId = extractAttribute(match[0], "r:id");
      if (!rId || !relIds.has(rId)) {
        errors.push({
          code: "PPT_UNRESOLVED_LAYOUT_ID",
          severity: "error",
          part: partName,
          message: `<p:sldLayoutId> references unknown relationship id "${rId ?? ""}".`,
          fix: "Sync <p:sldLayoutIdLst> with the slideMaster .rels file.",
        });
      }
    }
  }

  // 8. DrawingML & pptxgenjs corruption traps across all XML parts
  for (const [partName, xml] of xmlParts) {
    if (!partName.endsWith(".xml")) continue;

    // 8a. Invalid <a:srgbClr val="..."/>
    for (const match of xml.matchAll(/<a:srgbClr\b[^>]*\bval="((?![0-9A-Fa-f]{6}")[^"]*)"/g)) {
      errors.push({
        code: "PPT_INVALID_SRGB_COLOR",
        severity: "error",
        part: partName,
        message: `Invalid <a:srgbClr val="${match[1] ?? ""}"/> (must be 6 hex digits without "#").`,
        fix: 'Pass a 6-digit hex color (e.g. "1E2761") without "#" or alpha digits, and never pass SchemeColor to hex-only options.',
      });
    }

    // 8b. Invalid <a:prstDash val="..."/>
    for (const match of xml.matchAll(/<a:prstDash\b[^>]*\bval="([^"]*)"/g)) {
      const dash = (match[1] ?? "").trim();
      if (!VALID_PRST_DASHES.has(dash)) {
        errors.push({
          code: "PPT_INVALID_DASH_STYLE",
          severity: "error",
          part: partName,
          message: `Invalid <a:prstDash val="${dash}"/> will cause PowerPoint to repair the deck.`,
          fix: `Use one of: ${[...VALID_PRST_DASHES].join(", ")}.`,
        });
      }
    }

    // 8c. Negative shadow distance
    if (/<a:outerShdw\b[^>]*\bdist="-/.test(xml)) {
      errors.push({
        code: "PPT_NEGATIVE_SHADOW_OFFSET",
        severity: "error",
        part: partName,
        message: "Negative shadow offset/dist in <a:outerShdw> corrupts the file in PowerPoint.",
        fix: "Use a non-negative shadow offset (>= 0) and adjust angle (e.g. 270 for upward shadow).",
      });
    }

    // 8d. Chart-specific OOXML traps
    if (/^ppt\/charts\/chart\d+\.xml$/i.test(partName)) {
      if (xml.includes('<c:crossesAt val="autoZero"/>')) {
        errors.push({
          code: "PPT_CHART_AUTOZERO_CROSSES_AT",
          severity: "error",
          part: partName,
          message: 'Chart contains invalid <c:crossesAt val="autoZero"/> (should be <c:crosses val="autoZero"/>).',
          fix: 'Run "engineer-cli ppt theme" to auto-mend <c:crossesAt val="autoZero"/> or avoid valAxisCrossesAt: 0.',
        });
      }

      // Stacked bar/col with outEnd data labels corrupts PowerPoint
      for (const barMatch of xml.matchAll(/<c:bar(?:3D)?Chart\b[^>]*>([\s\S]*?)<\/c:bar(?:3D)?Chart>/g)) {
        const body = barMatch[1] ?? "";
        const isStacked =
          /<c:grouping\b[^>]*\bval="(?:stacked|percentStacked)"/.test(body);
        if (isStacked && /<c:dLblPos\b[^>]*\bval="outEnd"/.test(body)) {
          errors.push({
            code: "PPT_STACKED_BAR_OUTEND_LABEL",
            severity: "error",
            part: partName,
            message: 'Stacked bar/column chart uses dataLabelPosition="outEnd", which corrupts the file in PowerPoint.',
            fix: 'Use dataLabelPosition "ctr", "inEnd", or "inBase" on stacked bar/column charts.',
          });
        }
      }

      // Undeclared chart axis IDs (combo chart secondary axis footgun):
      // PowerPoint discards an axis-bearing chart group if fewer than 2 of its
      // <c:axId> entries resolve to declared axes (pptxgenjs emits an extra
      // unused 3D serAx id on 2D barChart, which PowerPoint tolerates as long
      // as 2 live axes match).
      const declaredAxes = new Set<string>();
      for (const axMatch of xml.matchAll(
        /<c:(?:catAx|valAx|dateAx|serAx)\b[^>]*>([\s\S]*?)<\/c:(?:catAx|valAx|dateAx|serAx)>/g,
      )) {
        const idTag = /<c:axId\b[^>]*>/.exec(axMatch[1] ?? "");
        const val = idTag ? extractAttribute(idTag[0], "val") : undefined;
        if (val) declaredAxes.add(val);
      }
      const axisChartRe =
        /<c:(barChart|lineChart|areaChart|scatterChart|bubbleChart|radarChart|stockChart|bar3DChart|line3DChart|area3DChart|surfaceChart|surface3DChart)\b[^>]*>([\s\S]*?)<\/c:\1>/g;
      for (const groupMatch of xml.matchAll(axisChartRe)) {
        const chartKind = groupMatch[1] ?? "chart";
        const groupBody = groupMatch[2] ?? "";
        const refIds: string[] = [];
        for (const refMatch of groupBody.matchAll(/<c:axId\b[^>]*>/g)) {
          const refVal = extractAttribute(refMatch[0], "val");
          if (refVal) refIds.push(refVal);
        }
        const liveCount = refIds.filter((id) => declaredAxes.has(id)).length;
        if (liveCount < 2) {
          const missing = refIds.filter((id) => !declaredAxes.has(id));
          errors.push({
            code: "PPT_UNDECLARED_CHART_AXIS",
            severity: "error",
            part: partName,
            message: `<c:${chartKind}> resolves only ${String(liveCount)} declared axis/axes (unresolved: ${missing.join(", ") || "none"}).`,
            fix: "For combo charts with secondary axes, supply both valAxes and catAxes (two entries each).",
          });
        }
      }
    }

    // 8e. Slide-level relationship ID checks & off-canvas bounds warning
    if (/^ppt\/slides\/slide\d+\.xml$/i.test(partName)) {
      const slideRelsXml = xmlParts.get(partRelsPath(partName));
      const slideRelIds = new Set(
        slideRelsXml ? parseRelationships(slideRelsXml).map((r) => r.id) : [],
      );

      for (const refMatch of xml.matchAll(/<(?:a:blip|c:chart)\b[^>]*>/g)) {
        const rId =
          extractAttribute(refMatch[0], "r:embed") ??
          extractAttribute(refMatch[0], "r:id");
        if (rId && !slideRelIds.has(rId)) {
          errors.push({
            code: "PPT_UNRESOLVED_SLIDE_REF",
            severity: "error",
            part: partName,
            message: `Element ${refMatch[0].slice(0, 32)} references missing relationship "${rId}".`,
            fix: "Ensure the referenced media/chart relationship exists in the slide's .rels file.",
          });
        }
      }

      // Off-canvas bounding box check (only direct shape xfrms outside grpSp chOff)
      if (canvasCx !== null && canvasCy !== null) {
        const xfrmRe = /<a:xfrm\b[^>]*>[\s\S]*?<a:off\b([^>]*)>[\s\S]*?<a:ext\b([^>]*)>[\s\S]*?<\/a:xfrm>/g;
        let offCanvasCount = 0;
        for (const m of xml.matchAll(xfrmRe)) {
          const offAttrs = m[1] ?? "";
          const extAttrs = m[2] ?? "";
          const x = Number.parseInt(extractAttribute(`<a:off ${offAttrs}>`, "x") ?? "0", 10);
          const y = Number.parseInt(extractAttribute(`<a:off ${offAttrs}>`, "y") ?? "0", 10);
          const cx = Number.parseInt(extractAttribute(`<a:ext ${extAttrs}>`, "cx") ?? "0", 10);
          const cy = Number.parseInt(extractAttribute(`<a:ext ${extAttrs}>`, "cy") ?? "0", 10);
          if (
            x < -BOUNDS_TOLERANCE_EMU ||
            y < -BOUNDS_TOLERANCE_EMU ||
            x + cx > canvasCx + BOUNDS_TOLERANCE_EMU ||
            y + cy > canvasCy + BOUNDS_TOLERANCE_EMU
          ) {
            offCanvasCount += 1;
          }
        }
        if (offCanvasCount > 0) {
          warnings.push({
            code: "PPT_OFF_CANVAS_SHAPE",
            severity: "warning",
            part: partName,
            message: `${String(offCanvasCount)} shape(s) extend outside the slide canvas bounds.`,
            fix: 'Check pres.layout dimensions (LAYOUT_16x9 is 10"×5.625", LAYOUT_WIDE is 13.333"×7.5") and keep shapes inside margins.',
          });
        }
      }
    }
  }

  // 9. Content_Types coverage check for slides and charts
  const ctXml = xmlParts.get("[Content_Types].xml");
  if (ctXml) {
    const overrides = new Set<string>();
    for (const match of ctXml.matchAll(/<Override\b[^>]*>/g)) {
      const partName = extractAttribute(match[0], "PartName");
      if (partName) overrides.add(partName.replace(/^\//, ""));
    }
    for (const file of existingFiles) {
      if (
        /^ppt\/slides\/slide\d+\.xml$/i.test(file) ||
        /^ppt\/charts\/chart\d+\.xml$/i.test(file)
      ) {
        if (!overrides.has(file)) {
          errors.push({
            code: "PPT_MISSING_CONTENT_TYPE",
            severity: "error",
            part: "[Content_Types].xml",
            message: `Missing <Override PartName="/${file}"/> entry in [Content_Types].xml.`,
            fix: "Register every slide and chart XML part in [Content_Types].xml.",
          });
        }
      }
    }
  }

  // 10. Placeholder text residue warning (via pure-TS inspect when core parts exist)
  if (errors.every((e) => e.code !== "PPT_MISSING_CORE_PART" && e.code !== "PPT_MALFORMED_XML")) {
    try {
      const inspected = await inspectPptxBuffer(buffer, displayPath);
      for (const hit of inspected.placeholderMatches) {
        warnings.push({
          code: "PPT_PLACEHOLDER_TEXT",
          severity: "warning",
          part: `ppt/slides/slide${String(hit.slide)}.xml`,
          message: `Slide ${String(hit.slide)} contains leftover placeholder text: ${JSON.stringify(hit.match)}.`,
          fix: "Replace or remove placeholder copy before delivering the presentation.",
        });
      }
    } catch {
      // Structural errors already reported above.
    }
  }

  return {
    valid: errors.length === 0,
    file: displayPath,
    slideCount,
    errorCount: errors.length,
    warningCount: warnings.length,
    errors,
    warnings,
  };
}

export async function validatePptxFile(filePath: string): Promise<ValidateResult> {
  const resolved = resolve(filePath);
  const buffer = await readFile(resolved);
  return validatePptxBuffer(buffer, resolved);
}

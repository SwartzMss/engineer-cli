/**
 * Declarative PowerPoint `.pptx` builder backed by `pptxgenjs` + pure-TS OOXML
 * theme injection and validation.
 *
 * Designed to eliminate common pptxgenjs footguns:
 * - Always creates a fresh PptxGenJS instance and fresh option objects per call.
 * - Sets `isTextBox: true` on non-placeholder text calls.
 * - Escapes XML-unsafe characters in `company` to prevent `docProps/app.xml` errors.
 * - Clamps stacked bar/column `dataLabelPosition` to `"ctr"` (never `"outEnd"`).
 * - Writes real 12-slot theme colors into `ppt/theme/theme1.xml`, mends
 *   `<c:crossesAt val="autoZero"/>`, strips ZIP directory entries, and validates
 *   the generated package before saving to disk.
 */

import { access, mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, isAbsolute, resolve } from "node:path";
import JSZip from "jszip";
import type PptxGenJSModule from "pptxgenjs";
import { planStandard, type LayoutReport } from "./standard/plan.js";
import { verifyStandard } from "./standard/verify.js";
import { loadTemplate, type TemplateReport } from "./standard/template.js";
import { isStandard } from "./standard/schema.js";
import { applyThemeToZip, xmlEscape } from "./ooxml.js";
import {
  deckSpecSchema,
  type BulletItem,
  type CustomElement,
  type DeckSpec,
  type SlideSpec,
} from "./schema.js";
import { resolveTheme, type CustomThemeInput, type PptTheme } from "./themes.js";
import { validatePptxBuffer, type ValidateResult } from "./validate.js";

type PptxGenInstance = InstanceType<typeof PptxGenJSModule.default>;
type PptxSlide = PptxGenJSModule.default.Slide;
type PptxTextProps = PptxGenJSModule.default.TextProps;
type PptxTextPropsOptions = PptxGenJSModule.default.TextPropsOptions;
type PptxShapeProps = PptxGenJSModule.default.ShapeProps;
type PptxTableRow = PptxGenJSModule.default.TableRow;
type PptxTableProps = PptxGenJSModule.default.TableProps;
type PptxChartOpts = PptxGenJSModule.default.IChartOpts;
type PptxChartName = PptxGenJSModule.default.CHART_NAME;
type PptxShapeName = PptxGenJSModule.default.SHAPE_NAME;

const require = createRequire(import.meta.url);

function createPptxGen(): PptxGenInstance {
  // pptxgenjs@4.0.1 exposes `"import": "./dist/pptxgen.es.js"` without `"type": "module"`,
  // which throws SyntaxError on Node 18.x (no automatic module syntax detection).
  // Resolving via createRequire loads `"require": "./dist/pptxgen.cjs.js"` cleanly on Node 18+.
  const loaded = require("pptxgenjs") as
    | (new () => PptxGenInstance)
    | { default: new () => PptxGenInstance };
  const Ctor = typeof loaded === "function" ? loaded : loaded.default;
  return new Ctor();
}

interface CanvasMetrics {
  readonly layoutName: string;
  readonly width: number;
  readonly height: number;
  readonly marginX: number;
  readonly marginTop: number;
  readonly marginBottom: number;
  readonly contentWidth: number;
  readonly headerY: number;
  readonly contentTop: number;
  readonly contentHeight: number;
  readonly footerY: number;
  readonly scale: number;
}

const LAYOUT_DIMENSIONS: Record<
  NonNullable<DeckSpec["layout"]>,
  { layoutName: string; width: number; height: number }
> = {
  "16x9": { layoutName: "LAYOUT_16x9", width: 10, height: 5.625 },
  wide: { layoutName: "LAYOUT_WIDE", width: 13.333, height: 7.5 },
  "16x10": { layoutName: "LAYOUT_16x10", width: 10, height: 6.25 },
  "4x3": { layoutName: "LAYOUT_4x3", width: 10, height: 7.5 },
};

function createMetrics(layout: NonNullable<DeckSpec["layout"]>): CanvasMetrics {
  const dim = LAYOUT_DIMENSIONS[layout];
  const scale = dim.width / 10;
  const marginX = 0.55 * scale;
  const marginTop = 0.45 * scale;
  const marginBottom = 0.42 * scale;
  const headerY = marginTop;
  const contentTop = headerY + 0.92 * scale;
  const footerY = dim.height - 0.34 * scale;
  const contentHeight = Math.max(2.5, footerY - contentTop - 0.16 * scale);
  return {
    layoutName: dim.layoutName,
    width: dim.width,
    height: dim.height,
    marginX,
    marginTop,
    marginBottom,
    contentWidth: dim.width - marginX * 2,
    headerY,
    contentTop,
    contentHeight,
    footerY,
    scale,
  };
}

function pt(base: number, metrics: CanvasMetrics): number {
  return Math.round(base * (metrics.scale > 1.15 ? 1.18 : 1));
}

function resolveAssetPath(assetPath: string, baseDir: string): string {
  return isAbsolute(assetPath) ? assetPath : resolve(baseDir, assetPath);
}

async function assertImageExists(fullPath: string): Promise<void> {
  try {
    await access(fullPath);
  } catch {
    throw new Error(`Referenced image file not found: ${fullPath}`);
  }
}

function buildBulletRuns(
  items: readonly BulletItem[],
  theme: PptTheme,
  metrics: CanvasMetrics,
  darkBg = false,
  fontSizeBase = 14,
): PptxTextProps[] {
  const runs: PptxTextProps[] = [];
  const primaryColor = darkBg ? theme.colors.lt1 : theme.colors.dk1;
  const mutedColor = darkBg ? theme.surfaces.darkMutedText : theme.surfaces.mutedText;
  const size = pt(fontSizeBase, metrics);

  items.forEach((item, idx) => {
    const isLast = idx === items.length - 1;
    if (typeof item === "string") {
      runs.push({
        text: item,
        options: {
          bullet: true,
          fontFace: theme.bodyFontFace,
          fontSize: size,
          color: primaryColor,
          paraSpaceAfter: Math.round(6 * metrics.scale),
          breakLine: !isLast,
        },
      });
    } else if (item.detail) {
      runs.push({
        text: `${item.heading} `,
        options: {
          bullet: true,
          bold: true,
          fontFace: theme.bodyFontFace,
          fontSize: size,
          color: primaryColor,
          paraSpaceAfter: Math.round(6 * metrics.scale),
          breakLine: false,
        },
      });
      runs.push({
        text: item.detail,
        options: {
          fontFace: theme.bodyFontFace,
          fontSize: size,
          color: mutedColor,
          paraSpaceAfter: Math.round(6 * metrics.scale),
          breakLine: !isLast,
        },
      });
    } else {
      runs.push({
        text: item.heading,
        options: {
          bullet: true,
          bold: true,
          fontFace: theme.bodyFontFace,
          fontSize: size,
          color: primaryColor,
          paraSpaceAfter: Math.round(6 * metrics.scale),
          breakLine: !isLast,
        },
      });
    }
  });

  return runs;
}

function addSlideHeader(
  slide: PptxSlide,
  title: string,
  subtitle: string | undefined,
  theme: PptTheme,
  metrics: CanvasMetrics,
  dark = false,
): number {
  const titleColor = dark ? theme.colors.lt1 : theme.colors.dk1;
  const subColor = dark ? theme.surfaces.darkMutedText : theme.surfaces.mutedText;
  const isWide = metrics.width > 12;
  const headerY = isWide ? 0.34 : metrics.headerY;
  const titleH = isWide ? 0.86 : 0.46 * metrics.scale;
  const titleFont = isWide ? 30 : pt(24, metrics);

  slide.addText(title, {
    x: metrics.marginX,
    y: headerY,
    w: metrics.contentWidth,
    h: titleH,
    fontFace: theme.headFontFace,
    fontSize: titleFont,
    bold: true,
    color: titleColor,
    margin: 0,
    valign: isWide ? "middle" : "top",
    isTextBox: true,
    objectName: "slide-title",
  });

  if (subtitle) {
    slide.addText(subtitle, {
      x: metrics.marginX,
      y: isWide ? 1.21 : headerY + 0.48 * metrics.scale,
      w: metrics.contentWidth,
      h: 0.34 * (isWide ? 1 : metrics.scale),
      fontFace: theme.bodyFontFace,
      fontSize: isWide ? 14 : pt(12, metrics),
      color: subColor,
      margin: 0,
      valign: "top",
      isTextBox: true,
      objectName: "slide-subtitle",
    });
    return isWide ? 1.65 : metrics.contentTop + 0.04 * metrics.scale;
  }

  return isWide ? 1.65 : headerY + 0.64 * metrics.scale;
}

function addSlideFooter(
  slide: PptxSlide,
  deck: DeckSpec,
  slideNum: number,
  totalSlides: number,
  theme: PptTheme,
  metrics: CanvasMetrics,
  dark = false,
): void {
  const footerColor = dark ? theme.surfaces.darkMutedText : theme.surfaces.mutedText;
  if (deck.footer) {
    slide.addText(deck.footer, {
      x: metrics.marginX,
      y: metrics.footerY,
      w: metrics.contentWidth * 0.78,
      h: 0.24 * metrics.scale,
      fontFace: theme.bodyFontFace,
      fontSize: pt(9.5, metrics),
      color: footerColor,
      margin: 0,
      valign: "bottom",
      isTextBox: true,
      objectName: "slide-footer",
    });
  }
  if (deck.showSlideNumbers !== false) {
    slide.addText(`${String(slideNum)} / ${String(totalSlides)}`, {
      x: metrics.width - metrics.marginX - 0.9 * metrics.scale,
      y: metrics.footerY,
      w: 0.9 * metrics.scale,
      h: 0.24 * metrics.scale,
      fontFace: theme.bodyFontFace,
      fontSize: pt(9.5, metrics),
      color: footerColor,
      align: "right",
      margin: 0,
      valign: "bottom",
      isTextBox: true,
      objectName: "slide-number",
    });
  }
}

function addCardBox(
  slide: PptxSlide,
  x: number,
  y: number,
  w: number,
  h: number,
  fill: string,
  borderColor: string,
  objectName: string,
): void {
  slide.addShape("roundRect", {
    x,
    y,
    w,
    h,
    rectRadius: 0.08,
    fill: { color: fill },
    line: { color: borderColor, width: 1 },
    objectName,
  });
}

function mapChartType(
  pres: PptxGenInstance,
  chartType: Extract<SlideSpec, { type: "chart" }>["chartType"],
): PptxChartName {
  switch (chartType) {
    case "bar":
    case "col":
      return pres.ChartType.bar;
    case "line":
      return pres.ChartType.line;
    case "area":
      return pres.ChartType.area;
    case "pie":
      return pres.ChartType.pie;
    case "doughnut":
      return pres.ChartType.doughnut;
    case "scatter":
      return pres.ChartType.scatter;
    case "radar":
      return pres.ChartType.radar;
  }
}

function mapCustomShape(
  pres: PptxGenInstance,
  shape: Extract<CustomElement, { kind: "shape" }>["shape"],
): PptxShapeName {
  switch (shape) {
    case "rect":
      return pres.ShapeType.rect;
    case "roundRect":
      return pres.ShapeType.roundRect;
    case "ellipse":
      return pres.ShapeType.ellipse;
    case "triangle":
      return pres.ShapeType.triangle;
    case "rightArrow":
      return pres.ShapeType.rightArrow;
    case "line":
      return pres.ShapeType.line;
  }
}

async function renderSlide(
  pres: PptxGenInstance,
  deck: DeckSpec,
  spec: SlideSpec,
  slideIndex: number,
  theme: PptTheme,
  metrics: CanvasMetrics,
  baseDir: string,
  sectionTitle: string | undefined,
): Promise<void> {
  const slide = pres.addSlide(sectionTitle ? { sectionTitle } : undefined);
  const slideNum = slideIndex + 1;
  const totalSlides = deck.slides.length;

  if (spec.notes && spec.notes.trim() !== "") {
    slide.addNotes(spec.notes);
  }

  switch (spec.type) {
    case "cover": {
      const isDark = (spec.variant ?? "dark") === "dark";
      slide.background = { color: isDark ? theme.surfaces.darkBg : theme.surfaces.lightBg };

      const hasImage = spec.image !== undefined;
      const textW = hasImage ? metrics.contentWidth * 0.56 : metrics.contentWidth * 0.88;
      let cursorY = metrics.height * 0.22;

      if (spec.tag) {
        slide.addText(spec.tag.toUpperCase(), {
          x: metrics.marginX,
          y: cursorY,
          w: textW,
          h: 0.3 * metrics.scale,
          fontFace: theme.bodyFontFace,
          fontSize: pt(11, metrics),
          bold: true,
          charSpacing: 1.5,
          color: isDark ? theme.surfaces.darkMutedText : theme.colors.accent1,
          margin: 0,
          isTextBox: true,
          objectName: "cover-tag",
        });
        cursorY += 0.38 * metrics.scale;
      }

      const titleLines = Math.max(1, Math.min(3, Math.ceil(spec.title.length / (hasImage ? 14 : 22))));
      const titleH = (0.58 + (titleLines - 1) * 0.48) * metrics.scale;
      slide.addText(spec.title, {
        x: metrics.marginX,
        y: cursorY,
        w: textW,
        h: titleH,
        fontFace: theme.headFontFace,
        fontSize: pt(36, metrics),
        bold: true,
        color: isDark ? theme.colors.lt1 : theme.colors.dk1,
        margin: 0,
        valign: "top",
        isTextBox: true,
        objectName: "cover-title",
      });
      cursorY += titleH + 0.16 * metrics.scale;

      if (spec.subtitle) {
        slide.addText(spec.subtitle, {
          x: metrics.marginX,
          y: cursorY,
          w: textW,
          h: 0.85 * metrics.scale,
          fontFace: theme.bodyFontFace,
          fontSize: pt(16, metrics),
          color: isDark ? theme.surfaces.darkMutedText : theme.surfaces.mutedText,
          margin: 0,
          valign: "top",
          isTextBox: true,
          objectName: "cover-subtitle",
        });
      }

      if (spec.meta) {
        slide.addText(spec.meta, {
          x: metrics.marginX,
          y: metrics.height - 0.72 * metrics.scale,
          w: textW,
          h: 0.35 * metrics.scale,
          fontFace: theme.bodyFontFace,
          fontSize: pt(11, metrics),
          color: isDark ? theme.surfaces.darkMutedText : theme.surfaces.mutedText,
          margin: 0,
          isTextBox: true,
          objectName: "cover-meta",
        });
      }

      if (spec.image) {
        const imgPath = resolveAssetPath(spec.image.path, baseDir);
        await assertImageExists(imgPath);
        const imgX = metrics.marginX + metrics.contentWidth * 0.6;
        const imgW = metrics.contentWidth * 0.4;
        const imgH = metrics.height - metrics.marginTop * 2;
        slide.addImage({
          path: imgPath,
          altText: spec.image.alt ?? spec.title,
          x: imgX,
          y: metrics.marginTop,
          w: imgW,
          h: imgH,
          sizing: {
            type: spec.image.fit ?? "cover",
            w: imgW,
            h: imgH,
          },
          objectName: "cover-image",
        });
      }
      break;
    }

    case "section": {
      const isDark = (spec.variant ?? "dark") === "dark";
      slide.background = { color: isDark ? theme.surfaces.darkBg : theme.colors.lt2 };

      let cursorY = metrics.height * 0.3;
      if (spec.label) {
        slide.addText(spec.label.toUpperCase(), {
          x: metrics.marginX,
          y: cursorY,
          w: metrics.contentWidth,
          h: 0.36 * metrics.scale,
          fontFace: theme.bodyFontFace,
          fontSize: pt(13, metrics),
          bold: true,
          charSpacing: 2,
          color: isDark ? theme.surfaces.darkMutedText : theme.colors.accent1,
          margin: 0,
          isTextBox: true,
          objectName: "section-label",
        });
        cursorY += 0.44 * metrics.scale;
      }

      const secTitleLines = Math.max(1, Math.min(2, Math.ceil(spec.title.length / 22)));
      const secTitleH = (0.62 + (secTitleLines - 1) * 0.46) * metrics.scale;
      slide.addText(spec.title, {
        x: metrics.marginX,
        y: cursorY,
        w: metrics.contentWidth * 0.9,
        h: secTitleH,
        fontFace: theme.headFontFace,
        fontSize: pt(34, metrics),
        bold: true,
        color: isDark ? theme.colors.lt1 : theme.colors.dk1,
        margin: 0,
        isTextBox: true,
        objectName: "section-title",
      });

      if (spec.subtitle) {
        slide.addText(spec.subtitle, {
          x: metrics.marginX,
          y: cursorY + secTitleH + 0.14 * metrics.scale,
          w: metrics.contentWidth * 0.82,
          h: 0.7 * metrics.scale,
          fontFace: theme.bodyFontFace,
          fontSize: pt(15, metrics),
          color: isDark ? theme.surfaces.darkMutedText : theme.surfaces.mutedText,
          margin: 0,
          isTextBox: true,
          objectName: "section-subtitle",
        });
      }
      addSlideFooter(slide, deck, slideNum, totalSlides, theme, metrics, isDark);
      break;
    }

    case "bullets": {
      slide.background = { color: theme.surfaces.lightBg };
      const top = addSlideHeader(slide, spec.title, spec.subtitle, theme, metrics, false);
      const availH = metrics.footerY - top - 0.16 * metrics.scale;
      const hasRightPanel = spec.callout !== undefined || spec.image !== undefined;
      const gap = 0.35 * metrics.scale;
      const leftW = hasRightPanel ? metrics.contentWidth * 0.58 : metrics.contentWidth;

      slide.addText(buildBulletRuns(spec.items, theme, metrics, false, 14), {
        x: metrics.marginX,
        y: top,
        w: leftW,
        h: availH,
        margin: 0,
        valign: "top",
        isTextBox: true,
        objectName: "bullets-body",
      });

      if (spec.image) {
        const imgPath = resolveAssetPath(spec.image.path, baseDir);
        await assertImageExists(imgPath);
        const rightX = metrics.marginX + leftW + gap;
        const rightW = metrics.contentWidth - leftW - gap;
        slide.addImage({
          path: imgPath,
          altText: spec.image.alt ?? spec.title,
          x: rightX,
          y: top,
          w: rightW,
          h: availH,
          sizing: { type: spec.image.fit ?? "contain", w: rightW, h: availH },
          objectName: "bullets-image",
        });
      } else if (spec.callout) {
        const rightX = metrics.marginX + leftW + gap;
        const rightW = metrics.contentWidth - leftW - gap;
        addCardBox(
          slide,
          rightX,
          top,
          rightW,
          availH,
          theme.surfaces.cardBg,
          theme.surfaces.cardBorder,
          "bullets-callout-card",
        );

        const pad = 0.24 * metrics.scale;
        let cy = top + pad;

        if (spec.callout.label) {
          slide.addText(spec.callout.label.toUpperCase(), {
            x: rightX + pad,
            y: cy,
            w: rightW - pad * 2,
            h: 0.26 * metrics.scale,
            fontFace: theme.bodyFontFace,
            fontSize: pt(10, metrics),
            bold: true,
            charSpacing: 1.2,
            color: theme.colors.accent1,
            margin: 0,
            isTextBox: true,
            objectName: "callout-label",
          });
          cy += 0.3 * metrics.scale;
        }
        if (spec.callout.value) {
          slide.addText(spec.callout.value, {
            x: rightX + pad,
            y: cy,
            w: rightW - pad * 2,
            h: 0.78 * metrics.scale,
            fontFace: theme.headFontFace,
            fontSize: pt(38, metrics),
            bold: true,
            color: theme.colors.accent1,
            margin: 0,
            isTextBox: true,
            objectName: "callout-value",
          });
          cy += 0.82 * metrics.scale;
        }
        if (spec.callout.heading) {
          slide.addText(spec.callout.heading, {
            x: rightX + pad,
            y: cy,
            w: rightW - pad * 2,
            h: 0.36 * metrics.scale,
            fontFace: theme.headFontFace,
            fontSize: pt(16, metrics),
            bold: true,
            color: theme.colors.dk1,
            margin: 0,
            isTextBox: true,
            objectName: "callout-heading",
          });
          cy += 0.4 * metrics.scale;
        }
        if (spec.callout.text) {
          slide.addText(spec.callout.text, {
            x: rightX + pad,
            y: cy,
            w: rightW - pad * 2,
            h: Math.max(0.5, top + availH - cy - pad),
            fontFace: theme.bodyFontFace,
            fontSize: pt(13, metrics),
            color: theme.surfaces.mutedText,
            margin: 0,
            valign: "top",
            isTextBox: true,
            objectName: "callout-text",
          });
        } else if (spec.callout.items && spec.callout.items.length > 0) {
          slide.addText(buildBulletRuns(spec.callout.items, theme, metrics, false, 13), {
            x: rightX + pad,
            y: cy,
            w: rightW - pad * 2,
            h: Math.max(0.5, top + availH - cy - pad),
            margin: 0,
            valign: "top",
            isTextBox: true,
            objectName: "callout-items",
          });
        }
      }

      addSlideFooter(slide, deck, slideNum, totalSlides, theme, metrics, false);
      break;
    }

    case "two-column": {
      slide.background = { color: theme.surfaces.lightBg };
      const top = addSlideHeader(slide, spec.title, spec.subtitle, theme, metrics, false);
      const availH = metrics.footerY - top - 0.16 * metrics.scale;
      const gap = 0.32 * metrics.scale;
      const colW = (metrics.contentWidth - gap) / 2;
      const pad = 0.24 * metrics.scale;

      const columns = [
        { col: spec.left, x: metrics.marginX, tag: "left" },
        { col: spec.right, x: metrics.marginX + colW + gap, tag: "right" },
      ];

      for (const { col, x, tag } of columns) {
        const isAccent = col.tone === "accent";
        const cardFill = isAccent ? theme.surfaces.darkBg : theme.surfaces.cardBg;
        const border = isAccent ? theme.surfaces.darkBg : theme.surfaces.cardBorder;
        addCardBox(slide, x, top, colW, availH, cardFill, border, `col-${tag}-card`);

        slide.addText(col.heading, {
          x: x + pad,
          y: top + pad,
          w: colW - pad * 2,
          h: 0.4 * metrics.scale,
          fontFace: theme.headFontFace,
          fontSize: pt(17, metrics),
          bold: true,
          color: isAccent ? theme.colors.lt1 : theme.colors.accent1,
          margin: 0,
          isTextBox: true,
          objectName: `col-${tag}-heading`,
        });

        let bodyY = top + pad + 0.46 * metrics.scale;
        if (col.body) {
          const bodyH = col.items && col.items.length > 0 ? 0.65 * metrics.scale : availH - (bodyY - top) - pad;
          slide.addText(col.body, {
            x: x + pad,
            y: bodyY,
            w: colW - pad * 2,
            h: Math.max(0.4, bodyH),
            fontFace: theme.bodyFontFace,
            fontSize: pt(13.5, metrics),
            color: isAccent ? theme.surfaces.darkMutedText : theme.colors.dk1,
            margin: 0,
            valign: "top",
            isTextBox: true,
            objectName: `col-${tag}-body`,
          });
          bodyY += bodyH + 0.1 * metrics.scale;
        }

        if (col.items && col.items.length > 0) {
          slide.addText(buildBulletRuns(col.items, theme, metrics, isAccent, 13.5), {
            x: x + pad,
            y: bodyY,
            w: colW - pad * 2,
            h: Math.max(0.4, top + availH - bodyY - pad),
            margin: 0,
            valign: "top",
            isTextBox: true,
            objectName: `col-${tag}-items`,
          });
        }
      }

      addSlideFooter(slide, deck, slideNum, totalSlides, theme, metrics, false);
      break;
    }

    case "cards": {
      slide.background = { color: theme.surfaces.lightBg };
      const top = addSlideHeader(slide, spec.title, spec.subtitle, theme, metrics, false);
      const availH = metrics.footerY - top - 0.16 * metrics.scale;
      const count = spec.cards.length;
      const cols = spec.columns ?? (count <= 3 ? count : count === 4 ? 2 : 3);
      const rows = Math.ceil(count / cols);
      const gapX = 0.24 * metrics.scale;
      const gapY = 0.22 * metrics.scale;
      const cardW = (metrics.contentWidth - gapX * (cols - 1)) / cols;
      const cardH = (availH - gapY * (rows - 1)) / rows;
      const pad = 0.18 * metrics.scale;

      spec.cards.forEach((card, idx) => {
        const colIdx = idx % cols;
        const rowIdx = Math.floor(idx / cols);
        const x = metrics.marginX + colIdx * (cardW + gapX);
        const y = top + rowIdx * (cardH + gapY);

        addCardBox(
          slide,
          x,
          y,
          cardW,
          cardH,
          theme.surfaces.cardBg,
          theme.surfaces.cardBorder,
          `card-${String(idx + 1)}`,
        );

        let cy = y + pad;
        if (card.badge) {
          slide.addText(card.badge.toUpperCase(), {
            x: x + pad,
            y: cy,
            w: cardW - pad * 2,
            h: 0.22 * metrics.scale,
            fontFace: theme.bodyFontFace,
            fontSize: pt(9.5, metrics),
            bold: true,
            charSpacing: 1,
            color: theme.colors.accent2,
            margin: 0,
            isTextBox: true,
            objectName: `card-${String(idx + 1)}-badge`,
          });
          cy += 0.24 * metrics.scale;
        }
        if (card.stat) {
          slide.addText(card.stat, {
            x: x + pad,
            y: cy,
            w: cardW - pad * 2,
            h: 0.48 * metrics.scale,
            fontFace: theme.headFontFace,
            fontSize: pt(26, metrics),
            bold: true,
            color: theme.colors.accent1,
            margin: 0,
            isTextBox: true,
            objectName: `card-${String(idx + 1)}-stat`,
          });
          cy += 0.5 * metrics.scale;
        }
        slide.addText(card.heading, {
          x: x + pad,
          y: cy,
          w: cardW - pad * 2,
          h: 0.34 * metrics.scale,
          fontFace: theme.headFontFace,
          fontSize: pt(15, metrics),
          bold: true,
          color: theme.colors.dk1,
          margin: 0,
          isTextBox: true,
          objectName: `card-${String(idx + 1)}-heading`,
        });
        cy += 0.36 * metrics.scale;

        slide.addText(card.body, {
          x: x + pad,
          y: cy,
          w: cardW - pad * 2,
          h: Math.max(0.3, y + cardH - cy - pad),
          fontFace: theme.bodyFontFace,
          fontSize: pt(12.5, metrics),
          color: theme.surfaces.mutedText,
          margin: 0,
          valign: "top",
          isTextBox: true,
          objectName: `card-${String(idx + 1)}-body`,
        });
      });

      addSlideFooter(slide, deck, slideNum, totalSlides, theme, metrics, false);
      break;
    }

    case "metrics": {
      slide.background = { color: theme.surfaces.lightBg };
      const top = addSlideHeader(slide, spec.title, spec.subtitle, theme, metrics, false);
      const takeawayH = spec.takeaway ? 0.72 * metrics.scale : 0;
      const cardsH = metrics.footerY - top - takeawayH - 0.24 * metrics.scale;
      const count = spec.metrics.length;
      const gap = 0.26 * metrics.scale;
      const cardW = (metrics.contentWidth - gap * (count - 1)) / count;
      const pad = 0.22 * metrics.scale;

      spec.metrics.forEach((metric, idx) => {
        const x = metrics.marginX + idx * (cardW + gap);
        const isAccent = metric.accent === true;
        const fill = isAccent ? theme.surfaces.darkBg : theme.surfaces.cardBg;
        const border = isAccent ? theme.surfaces.darkBg : theme.surfaces.cardBorder;
        addCardBox(slide, x, top, cardW, cardsH, fill, border, `metric-${String(idx + 1)}`);

        slide.addText(metric.value, {
          x: x + pad,
          y: top + 0.32 * metrics.scale,
          w: cardW - pad * 2,
          h: 0.9 * metrics.scale,
          fontFace: theme.headFontFace,
          fontSize: pt(40, metrics),
          bold: true,
          color: isAccent ? theme.colors.lt1 : theme.colors.accent1,
          margin: 0,
          isTextBox: true,
          objectName: `metric-${String(idx + 1)}-value`,
        });

        slide.addText(metric.label, {
          x: x + pad,
          y: top + 1.28 * metrics.scale,
          w: cardW - pad * 2,
          h: 0.36 * metrics.scale,
          fontFace: theme.headFontFace,
          fontSize: pt(15, metrics),
          bold: true,
          color: isAccent ? theme.colors.lt1 : theme.colors.dk1,
          margin: 0,
          isTextBox: true,
          objectName: `metric-${String(idx + 1)}-label`,
        });

        if (metric.detail) {
          slide.addText(metric.detail, {
            x: x + pad,
            y: top + 1.72 * metrics.scale,
            w: cardW - pad * 2,
            h: Math.max(0.4, cardsH - 1.9 * metrics.scale),
            fontFace: theme.bodyFontFace,
            fontSize: pt(12.5, metrics),
            color: isAccent ? theme.surfaces.darkMutedText : theme.surfaces.mutedText,
            margin: 0,
            valign: "top",
            isTextBox: true,
            objectName: `metric-${String(idx + 1)}-detail`,
          });
        }
      });

      if (spec.takeaway) {
        const ty = top + cardsH + 0.14 * metrics.scale;
        slide.addText(spec.takeaway, {
          x: metrics.marginX,
          y: ty,
          w: metrics.contentWidth,
          h: takeawayH,
          fontFace: theme.bodyFontFace,
          fontSize: pt(13.5, metrics),
          bold: true,
          color: theme.colors.dk2,
          margin: 0,
          valign: "middle",
          isTextBox: true,
          objectName: "metrics-takeaway",
        });
      }

      addSlideFooter(slide, deck, slideNum, totalSlides, theme, metrics, false);
      break;
    }

    case "timeline": {
      slide.background = { color: theme.surfaces.lightBg };
      const top = addSlideHeader(slide, spec.title, spec.subtitle, theme, metrics, false);
      const count = spec.steps.length;
      const gap = 0.2 * metrics.scale;
      const stepW = (metrics.contentWidth - gap * (count - 1)) / count;
      const circleSize = 0.44 * metrics.scale;
      const circleY = top + 0.2 * metrics.scale;
      const lineY = circleY + circleSize / 2;

      // Connecting horizontal line behind step circles
      if (count > 1) {
        const startX = metrics.marginX + stepW / 2;
        const endX = metrics.marginX + (count - 1) * (stepW + gap) + stepW / 2;
        slide.addShape("line", {
          x: startX,
          y: lineY,
          w: endX - startX,
          h: 0,
          line: { color: theme.surfaces.cardBorder, width: 2 },
          objectName: "timeline-connector",
        });
      }

      const cardY = circleY + circleSize + 0.26 * metrics.scale;
      const cardH = metrics.footerY - cardY - 0.18 * metrics.scale;
      const pad = 0.15 * metrics.scale;

      spec.steps.forEach((step, idx) => {
        const x = metrics.marginX + idx * (stepW + gap);
        const cx = x + stepW / 2 - circleSize / 2;
        const label = step.step ?? String(idx + 1).padStart(2, "0");

        slide.addShape("ellipse", {
          x: cx,
          y: circleY,
          w: circleSize,
          h: circleSize,
          fill: { color: theme.colors.accent1 },
          line: { color: theme.colors.accent1, width: 0 },
          objectName: `timeline-node-${String(idx + 1)}`,
        });

        slide.addText(label, {
          x: cx,
          y: circleY,
          w: circleSize,
          h: circleSize,
          fontFace: theme.headFontFace,
          fontSize: pt(12, metrics),
          bold: true,
          color: theme.colors.lt1,
          align: "center",
          valign: "middle",
          margin: 0,
          isTextBox: true,
          objectName: `timeline-num-${String(idx + 1)}`,
        });

        addCardBox(
          slide,
          x,
          cardY,
          stepW,
          cardH,
          theme.surfaces.cardBg,
          theme.surfaces.cardBorder,
          `timeline-card-${String(idx + 1)}`,
        );

        let cy = cardY + pad;
        if (step.date) {
          slide.addText(step.date, {
            x: x + pad,
            y: cy,
            w: stepW - pad * 2,
            h: 0.24 * metrics.scale,
            fontFace: theme.bodyFontFace,
            fontSize: pt(10, metrics),
            bold: true,
            color: theme.colors.accent2,
            margin: 0,
            isTextBox: true,
            objectName: `timeline-date-${String(idx + 1)}`,
          });
          cy += 0.26 * metrics.scale;
        }

        slide.addText(step.heading, {
          x: x + pad,
          y: cy,
          w: stepW - pad * 2,
          h: 0.44 * metrics.scale,
          fontFace: theme.headFontFace,
          fontSize: pt(14, metrics),
          bold: true,
          color: theme.colors.dk1,
          margin: 0,
          valign: "top",
          isTextBox: true,
          objectName: `timeline-heading-${String(idx + 1)}`,
        });
        cy += 0.46 * metrics.scale;

        if (step.detail) {
          slide.addText(step.detail, {
            x: x + pad,
            y: cy,
            w: stepW - pad * 2,
            h: Math.max(0.3, cardY + cardH - cy - pad),
            fontFace: theme.bodyFontFace,
            fontSize: pt(12, metrics),
            color: theme.surfaces.mutedText,
            margin: 0,
            valign: "top",
            isTextBox: true,
            objectName: `timeline-detail-${String(idx + 1)}`,
          });
        }
      });

      addSlideFooter(slide, deck, slideNum, totalSlides, theme, metrics, false);
      break;
    }

    case "table": {
      slide.background = { color: theme.surfaces.lightBg };
      const top = addSlideHeader(slide, spec.title, spec.subtitle, theme, metrics, false);
      const captionH = spec.caption ? 0.34 * metrics.scale : 0;
      const tableH = metrics.footerY - top - captionH - 0.16 * metrics.scale;

      const headerRow: PptxTableRow = spec.headers.map((text) => ({
        text,
        options: {
          bold: true,
          color: theme.colors.lt1,
          fill: { color: theme.colors.accent1 },
          fontFace: theme.headFontFace,
          fontSize: pt(12.5, metrics),
          valign: "middle",
        },
      }));

      const dataRows: PptxTableRow[] = spec.rows.map((row, rowIdx) =>
        spec.headers.map((_, colIdx) => {
          const val = row[colIdx];
          return {
            text: val === undefined ? "" : String(val),
            options: {
              color: theme.colors.dk1,
              fill: { color: rowIdx % 2 === 1 ? theme.surfaces.cardBg : theme.colors.lt1 },
              fontFace: theme.bodyFontFace,
              fontSize: pt(12, metrics),
              valign: "middle",
            },
          };
        }),
      );

      const tableOptions: PptxTableProps = {
        x: metrics.marginX,
        y: top,
        w: metrics.contentWidth,
        h: Math.min(tableH, (spec.rows.length + 1) * 0.42 * metrics.scale),
        border: { type: "solid", pt: 0.75, color: theme.surfaces.cardBorder },
        margin: [0.06, 0.1, 0.06, 0.1],
      };
      if (spec.columnWidths && spec.columnWidths.length === spec.headers.length) {
        const total = spec.columnWidths.reduce((sum, n) => sum + n, 0);
        tableOptions.colW = spec.columnWidths.map(
          (w) => (w / total) * metrics.contentWidth,
        );
      }

      slide.addTable([headerRow, ...dataRows], tableOptions);

      if (spec.caption) {
        slide.addText(spec.caption, {
          x: metrics.marginX,
          y: metrics.footerY - captionH - 0.06 * metrics.scale,
          w: metrics.contentWidth,
          h: captionH,
          fontFace: theme.bodyFontFace,
          fontSize: pt(10.5, metrics),
          color: theme.surfaces.mutedText,
          margin: 0,
          valign: "bottom",
          isTextBox: true,
          objectName: "table-caption",
        });
      }

      addSlideFooter(slide, deck, slideNum, totalSlides, theme, metrics, false);
      break;
    }

    case "chart": {
      slide.background = { color: theme.surfaces.lightBg };
      const top = addSlideHeader(slide, spec.title, spec.subtitle, theme, metrics, false);
      const captionH = spec.caption ? 0.3 * metrics.scale : 0;
      const availH = metrics.footerY - top - captionH - 0.16 * metrics.scale;
      const hasCommentary = spec.commentary !== undefined;
      const gap = 0.3 * metrics.scale;
      const chartW = hasCommentary ? metrics.contentWidth * 0.65 : metrics.contentWidth;

      const paletteColors = [
        theme.colors.accent1,
        theme.colors.accent2,
        theme.colors.accent3,
        theme.colors.accent4,
        theme.colors.accent5,
        theme.colors.accent6,
      ];

      const chartColors = spec.series.map(
        (s, idx) => s.color ?? paletteColors[idx % paletteColors.length]!,
      );

      const isScatter = spec.chartType === "scatter";
      const isBarOrCol = spec.chartType === "bar" || spec.chartType === "col";
      const isStacked =
        isBarOrCol &&
        (spec.barGrouping === "stacked" || spec.barGrouping === "percentStacked");

      const chartData = isScatter
        ? [
            {
              name: "X-Axis",
              values:
                spec.series[0]?.xValues ??
                spec.series[0]!.values.map((_, i) => i + 1),
            },
            ...spec.series.map((s) => ({
              name: s.name,
              values: s.values,
            })),
          ]
        : spec.series.map((s) => ({
            name: s.name,
            labels:
              spec.categories && spec.categories.length === s.values.length
                ? spec.categories
                : s.values.map((_, i) => `Item ${String(i + 1)}`),
            values: s.values,
          }));

      const chartOptions: PptxChartOpts = {
        x: metrics.marginX,
        y: top,
        w: chartW,
        h: availH,
        showTitle: Boolean(spec.chartTitle),
        title: spec.chartTitle ?? "",
        titleColor: theme.colors.dk1,
        titleFontFace: theme.headFontFace,
        titleFontSize: pt(14, metrics),
        showLegend: spec.showLegend ?? spec.series.length > 1,
        legendPos: "b",
        legendColor: theme.surfaces.mutedText,
        legendFontFace: theme.bodyFontFace,
        legendFontSize: pt(10, metrics),
        showValue: spec.showValues ?? (spec.chartType !== "scatter" && spec.chartType !== "radar"),
        // PowerPoint rejects dataLabelPosition="outEnd" on stacked bar/column charts.
        dataLabelPosition: isStacked ? "ctr" : "outEnd",
        dataLabelColor: isStacked ? theme.colors.lt1 : theme.colors.dk1,
        dataLabelFontFace: theme.bodyFontFace,
        dataLabelFontSize: pt(10, metrics),
        chartColors,
        catAxisLabelColor: theme.surfaces.mutedText,
        catAxisLabelFontFace: theme.bodyFontFace,
        catAxisLabelFontSize: pt(10, metrics),
        valAxisLabelColor: theme.surfaces.mutedText,
        valAxisLabelFontFace: theme.bodyFontFace,
        valAxisLabelFontSize: pt(10, metrics),
        valGridLine: { color: theme.surfaces.cardBorder, size: 0.75, style: "solid" },
        catGridLine: { style: "none" },
      };

      if (spec.chartType === "bar") {
        chartOptions.barDir = "bar";
        chartOptions.barGrouping = spec.barGrouping ?? "clustered";
      } else if (spec.chartType === "col") {
        chartOptions.barDir = "col";
        chartOptions.barGrouping = spec.barGrouping ?? "clustered";
      } else if (spec.chartType === "pie" || spec.chartType === "doughnut") {
        chartOptions.showPercent = true;
        chartOptions.showValue = spec.showValues ?? false;
        chartOptions.dataLabelPosition = "bestFit";
        if (spec.series.length === 1) {
          const sliceCount = spec.series[0]!.values.length;
          chartOptions.chartColors = Array.from(
            { length: sliceCount },
            (_, i) => paletteColors[i % paletteColors.length]!,
          );
        }
      }

      slide.addChart(mapChartType(pres, spec.chartType), chartData, chartOptions);

      if (spec.commentary) {
        const rx = metrics.marginX + chartW + gap;
        const rw = metrics.contentWidth - chartW - gap;
        const pad = 0.2 * metrics.scale;
        addCardBox(
          slide,
          rx,
          top,
          rw,
          availH,
          theme.surfaces.cardBg,
          theme.surfaces.cardBorder,
          "chart-commentary-card",
        );

        let cy = top + pad;
        if (spec.commentary.heading) {
          slide.addText(spec.commentary.heading, {
            x: rx + pad,
            y: cy,
            w: rw - pad * 2,
            h: 0.36 * metrics.scale,
            fontFace: theme.headFontFace,
            fontSize: pt(15, metrics),
            bold: true,
            color: theme.colors.accent1,
            margin: 0,
            isTextBox: true,
            objectName: "chart-commentary-heading",
          });
          cy += 0.4 * metrics.scale;
        }
        if (spec.commentary.body) {
          slide.addText(spec.commentary.body, {
            x: rx + pad,
            y: cy,
            w: rw - pad * 2,
            h: Math.max(0.4, top + availH - cy - pad),
            fontFace: theme.bodyFontFace,
            fontSize: pt(13, metrics),
            color: theme.colors.dk1,
            margin: 0,
            valign: "top",
            isTextBox: true,
            objectName: "chart-commentary-body",
          });
        } else if (spec.commentary.items && spec.commentary.items.length > 0) {
          slide.addText(buildBulletRuns(spec.commentary.items, theme, metrics, false, 13), {
            x: rx + pad,
            y: cy,
            w: rw - pad * 2,
            h: Math.max(0.4, top + availH - cy - pad),
            margin: 0,
            valign: "top",
            isTextBox: true,
            objectName: "chart-commentary-items",
          });
        }
      }

      if (spec.caption) {
        slide.addText(spec.caption, {
          x: metrics.marginX,
          y: metrics.footerY - captionH - 0.04 * metrics.scale,
          w: metrics.contentWidth,
          h: captionH,
          fontFace: theme.bodyFontFace,
          fontSize: pt(10, metrics),
          color: theme.surfaces.mutedText,
          margin: 0,
          valign: "bottom",
          isTextBox: true,
          objectName: "chart-caption",
        });
      }

      addSlideFooter(slide, deck, slideNum, totalSlides, theme, metrics, false);
      break;
    }

    case "image": {
      slide.background = { color: theme.surfaces.lightBg };
      const top = addSlideHeader(slide, spec.title, spec.subtitle, theme, metrics, false);
      const captionH = spec.caption ? 0.34 * metrics.scale : 0;
      const availH = metrics.footerY - top - captionH - 0.16 * metrics.scale;
      const imgPath = resolveAssetPath(spec.image.path, baseDir);
      await assertImageExists(imgPath);

      const layout = spec.layout ?? (spec.items && spec.items.length > 0 ? "right" : "full");
      if (layout === "full") {
        slide.addImage({
          path: imgPath,
          altText: spec.image.alt ?? spec.title,
          x: metrics.marginX,
          y: top,
          w: metrics.contentWidth,
          h: availH,
          sizing: {
            type: spec.image.fit ?? "contain",
            w: metrics.contentWidth,
            h: availH,
          },
          objectName: "slide-image",
        });
      } else {
        const gap = 0.32 * metrics.scale;
        const imgW = metrics.contentWidth * 0.56;
        const textW = metrics.contentWidth - imgW - gap;
        const imgX = layout === "left" ? metrics.marginX : metrics.marginX + textW + gap;
        const textX = layout === "left" ? metrics.marginX + imgW + gap : metrics.marginX;

        slide.addImage({
          path: imgPath,
          altText: spec.image.alt ?? spec.title,
          x: imgX,
          y: top,
          w: imgW,
          h: availH,
          sizing: { type: spec.image.fit ?? "contain", w: imgW, h: availH },
          objectName: "slide-image",
        });

        if (spec.items && spec.items.length > 0) {
          slide.addText(buildBulletRuns(spec.items, theme, metrics, false, 14), {
            x: textX,
            y: top,
            w: textW,
            h: availH,
            margin: 0,
            valign: "top",
            isTextBox: true,
            objectName: "image-slide-items",
          });
        }
      }

      if (spec.caption) {
        slide.addText(spec.caption, {
          x: metrics.marginX,
          y: metrics.footerY - captionH - 0.06 * metrics.scale,
          w: metrics.contentWidth,
          h: captionH,
          fontFace: theme.bodyFontFace,
          fontSize: pt(10.5, metrics),
          color: theme.surfaces.mutedText,
          margin: 0,
          valign: "bottom",
          isTextBox: true,
          objectName: "image-caption",
        });
      }

      addSlideFooter(slide, deck, slideNum, totalSlides, theme, metrics, false);
      break;
    }

    case "closing": {
      const isDark = (spec.variant ?? "dark") === "dark";
      slide.background = { color: isDark ? theme.surfaces.darkBg : theme.colors.lt2 };

      let cursorY = metrics.height * 0.2;
      slide.addText(spec.title, {
        x: metrics.marginX,
        y: cursorY,
        w: metrics.contentWidth,
        h: 0.9 * metrics.scale,
        fontFace: theme.headFontFace,
        fontSize: pt(34, metrics),
        bold: true,
        color: isDark ? theme.colors.lt1 : theme.colors.dk1,
        margin: 0,
        isTextBox: true,
        objectName: "closing-title",
      });
      cursorY += 0.96 * metrics.scale;

      if (spec.subtitle) {
        slide.addText(spec.subtitle, {
          x: metrics.marginX,
          y: cursorY,
          w: metrics.contentWidth * 0.85,
          h: 0.55 * metrics.scale,
          fontFace: theme.bodyFontFace,
          fontSize: pt(16, metrics),
          color: isDark ? theme.surfaces.darkMutedText : theme.surfaces.mutedText,
          margin: 0,
          isTextBox: true,
          objectName: "closing-subtitle",
        });
        cursorY += 0.64 * metrics.scale;
      }

      if (spec.nextSteps && spec.nextSteps.length > 0) {
        slide.addText(buildBulletRuns(spec.nextSteps, theme, metrics, isDark, 14), {
          x: metrics.marginX,
          y: cursorY,
          w: metrics.contentWidth * 0.85,
          h: Math.max(0.8, metrics.footerY - cursorY - 0.5 * metrics.scale),
          margin: 0,
          valign: "top",
          isTextBox: true,
          objectName: "closing-next-steps",
        });
      }

      if (spec.contact) {
        slide.addText(spec.contact, {
          x: metrics.marginX,
          y: metrics.footerY - 0.34 * metrics.scale,
          w: metrics.contentWidth,
          h: 0.3 * metrics.scale,
          fontFace: theme.bodyFontFace,
          fontSize: pt(11.5, metrics),
          color: isDark ? theme.surfaces.darkMutedText : theme.colors.accent1,
          margin: 0,
          isTextBox: true,
          objectName: "closing-contact",
        });
      }

      addSlideFooter(slide, deck, slideNum, totalSlides, theme, metrics, isDark);
      break;
    }

    case "custom": {
      const bg = spec.background ?? "light";
      const bgHex =
        bg === "dark"
          ? theme.surfaces.darkBg
          : bg === "light"
            ? theme.surfaces.lightBg
            : bg.toUpperCase();
      const isDark = bg === "dark";
      slide.background = { color: bgHex };

      if (spec.title) {
        addSlideHeader(slide, spec.title, undefined, theme, metrics, isDark);
      }

      for (const [elIdx, el] of spec.elements.entries()) {
        const objName = `custom-${el.kind}-${String(elIdx + 1)}`;
        if (el.kind === "text") {
          const textOpts: PptxTextPropsOptions = {
            x: el.x,
            y: el.y,
            w: el.w,
            h: el.h,
            fontFace: el.fontFace ?? theme.bodyFontFace,
            fontSize: el.fontSize ?? pt(14, metrics),
            color: el.color?.toUpperCase() ?? (isDark ? theme.colors.lt1 : theme.colors.dk1),
            margin: el.margin ?? 0,
            isTextBox: true,
            objectName: objName,
          };
          if (el.bold !== undefined) textOpts.bold = el.bold;
          if (el.italic !== undefined) textOpts.italic = el.italic;
          if (el.fill !== undefined) textOpts.fill = { color: el.fill.toUpperCase() };
          if (el.align !== undefined) textOpts.align = el.align;
          if (el.valign !== undefined) textOpts.valign = el.valign;
          if (el.bullet !== undefined) textOpts.bullet = el.bullet;
          slide.addText(el.text, textOpts);
        } else if (el.kind === "shape") {
          const shapeOpts: PptxShapeProps = {
            x: el.x,
            y: el.y,
            w: el.w,
            h: el.h,
            objectName: objName,
          };
          if (el.fill !== undefined) {
            shapeOpts.fill =
              el.transparency !== undefined
                ? { color: el.fill.toUpperCase(), transparency: el.transparency }
                : { color: el.fill.toUpperCase() };
          }
          if (el.lineColor !== undefined || el.lineWidth !== undefined) {
            shapeOpts.line = {
              color: el.lineColor?.toUpperCase() ?? theme.surfaces.cardBorder,
              width: el.lineWidth ?? 1,
            };
          }
          if (el.shape === "roundRect" && el.rectRadius !== undefined) {
            shapeOpts.rectRadius = el.rectRadius;
          }
          if (el.text !== undefined) {
            const textOpts: PptxTextPropsOptions = {
              ...shapeOpts,
              shape: mapCustomShape(pres, el.shape),
              fontFace: theme.bodyFontFace,
              fontSize: el.fontSize ?? pt(14, metrics),
              color: el.textColor?.toUpperCase() ?? theme.colors.dk1,
              align: el.align ?? "center",
              valign: "middle",
            };
            if (el.bold !== undefined) textOpts.bold = el.bold;
            slide.addText(el.text, textOpts);
          } else {
            slide.addShape(mapCustomShape(pres, el.shape), shapeOpts);
          }
        } else if (el.kind === "image") {
          const imgPath = resolveAssetPath(el.path, baseDir);
          await assertImageExists(imgPath);
          slide.addImage({
            path: imgPath,
            altText: el.alt ?? objName,
            x: el.x,
            y: el.y,
            w: el.w,
            h: el.h,
            sizing: { type: el.fit ?? "contain", w: el.w, h: el.h },
            objectName: objName,
          });
        } else if (el.kind === "table") {
          const fs = el.fontSize ?? pt(12, metrics);
          const headerRow: PptxTableRow = el.headers.map((text) => ({
            text,
            options: {
              bold: true,
              color: theme.colors.lt1,
              fill: { color: theme.colors.accent1 },
              fontFace: theme.headFontFace,
              fontSize: fs,
            },
          }));
          const bodyRows: PptxTableRow[] = el.rows.map((row, rowIdx) =>
            el.headers.map((_, colIdx) => ({
              text: row[colIdx] === undefined ? "" : String(row[colIdx]),
              options: {
                color: theme.colors.dk1,
                fill: { color: rowIdx % 2 === 1 ? theme.surfaces.cardBg : theme.colors.lt1 },
                fontFace: theme.bodyFontFace,
                fontSize: fs,
              },
            })),
          );
          slide.addTable([headerRow, ...bodyRows], {
            x: el.x,
            y: el.y,
            w: el.w,
            border: { type: "solid", pt: 0.75, color: theme.surfaces.cardBorder },
          });
        }
      }

      addSlideFooter(slide, deck, slideNum, totalSlides, theme, metrics, isDark);
      break;
    }
  }
}

export interface BuildDeckOptions {
  readonly outPath: string;
  readonly baseDir: string;
  readonly templatePath?: string;
  readonly themeOverride?: string | CustomThemeInput;
}

export interface BuildDeckResult {
  readonly outputPath: string;
  readonly slideCount: number;
  readonly layout: string;
  readonly theme: {
    readonly id: string;
    readonly name: string;
    readonly headFontFace: string;
    readonly bodyFontFace: string;
  };
  readonly byteLength: number;
  readonly mendedAutoZeroCount: number;
  readonly strippedDirectoryEntries: number;
  readonly validation: ValidateResult;
  readonly templateReport?: TemplateReport;
  readonly layoutReport?: LayoutReport;
}

async function templateStep<T>(step: () => Promise<T>) {
  try {
    return await step();
  } catch (error) {
    throw new Error("Invalid PPT template: " + (error instanceof Error ? error.message : String(error)));
  }
}

export async function buildDeckFromSpec(
  rawSpec: unknown,
  options: BuildDeckOptions,
): Promise<BuildDeckResult> {
  const fixed = isStandard(rawSpec);
  const template = options.templatePath !== undefined
    ? await templateStep(async () => {
        if (!fixed || options.themeOverride !== undefined ||
            (rawSpec && typeof rawSpec === "object" && "theme" in rawSpec)) {
          throw new Error("Templates require layout_id slides without theme or --theme.");
        }
        return loadTemplate(options.templatePath!, options.outPath);
      })
    : undefined;
  const standard = fixed ? planStandard(rawSpec, options.themeOverride, template?.theme) : undefined;
  const parsed = deckSpecSchema.safeParse(standard?.deck ?? rawSpec);
  if (!parsed.success) {
    const details = parsed.error.issues
      .slice(0, 6)
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid deck specification: ${details}`);
  }

  const deck = parsed.data;
  const layoutKey = deck.layout ?? "16x9";
  const metrics = createMetrics(layoutKey);
  const theme = standard?.theme ?? resolveTheme(
    options.themeOverride ?? (deck.theme as string | CustomThemeInput | undefined),
  );

  // Always instantiate a fresh PptxGenJS per output file.
  const pres = createPptxGen();
  pres.layout = metrics.layoutName;
  pres.title = deck.title;
  if (deck.author) pres.author = deck.author;
  if (deck.subject) pres.subject = deck.subject;
  // pptxgenjs writes pres.company into docProps/app.xml unescaped.
  if (deck.company) pres.company = xmlEscape(deck.company);
  pres.theme = {
    headFontFace: theme.headFontFace,
    bodyFontFace: theme.bodyFontFace,
  };

  const declaredSections = new Set<string>();
  let currentSection: string | undefined;

  for (const [index, slideSpec] of deck.slides.entries()) {
    if (slideSpec.section) {
      currentSection = slideSpec.section;
      if (!declaredSections.has(currentSection)) {
        pres.addSection({ title: currentSection });
        declaredSections.add(currentSection);
      }
    }
    await renderSlide(
      pres,
      deck,
      slideSpec,
      index,
      theme,
      metrics,
      options.baseDir,
      currentSection,
    );
  }

  const rawOutput = await pres.write({ outputType: "nodebuffer" });
  const rawBuffer = Buffer.isBuffer(rawOutput)
    ? rawOutput
    : Buffer.from(rawOutput as Uint8Array);

  const zip = await JSZip.loadAsync(rawBuffer);
  const themeApplied = await applyThemeToZip(zip, theme);
  const templateReport = template && standard
    ? await templateStep(() => template.apply(zip, standard.report)) : undefined;
  const finalBuffer = await zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
  });

  const resolvedOut = resolve(options.outPath);
  const validation = await validatePptxBuffer(finalBuffer, resolvedOut);
  if (!validation.valid) {
    const first = validation.errors[0];
    throw new Error(
      `Generated deck failed OOXML validation (${String(validation.errorCount)} error(s)): ${first?.message ?? "unknown error"}`,
    );
  }

  if (standard && validation.warnings.some(w => w.code === "PPT_OFF_CANVAS_SHAPE")) {
    throw new Error("Standard slide extends outside the canvas.");
  }
  if (standard) await verifyStandard(finalBuffer, resolvedOut, deck);
  await mkdir(dirname(resolvedOut), { recursive: true });
  await writeFile(resolvedOut, finalBuffer);

  return {
    outputPath: resolvedOut,
    slideCount: deck.slides.length,
    layout: layoutKey,
    theme: {
      id: theme.id,
      name: theme.name,
      headFontFace: theme.headFontFace,
      bodyFontFace: theme.bodyFontFace,
    },
    byteLength: finalBuffer.byteLength,
    mendedAutoZeroCount: themeApplied.mendedAutoZeroCount,
    strippedDirectoryEntries: themeApplied.strippedDirectoryEntries,
    validation,
    ...(templateReport ? { templateReport } : {}),
    ...(standard ? { layoutReport: standard.report } : {}),
  };
}

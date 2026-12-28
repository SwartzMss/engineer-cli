/**
 * Zero-dependency, offline interactive HTML/SVG slide preview & style-board
 * mockup renderer for the multi-stage PPT workflow.
 *
 * Uses the exact same layout plan, coordinates, typography, and theme tokens
 * as `ppt build` so users can visually review style directions (Stage 2) and
 * full-deck pacing/density (Stage 4–5) with one click, without requiring
 * LibreOffice, PowerPoint, Python, or external network access.
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, extname, isAbsolute, resolve } from "node:path";
import {
  deckSpecSchema,
  type BulletItem,
  type CustomElement,
  type DeckSpec,
  type SlideSpec,
} from "./schema.js";
import { planStandard, type LayoutReport } from "./standard/plan.js";
import { isStandard } from "./standard/schema.js";
import { inspectTemplate, type TemplateInspectResult } from "./standard/template.js";
import {
  BUILTIN_THEMES,
  resolveTheme,
  type CustomThemeInput,
  type PptTheme,
} from "./themes.js";

const PX_PER_INCH = 96;
const PT_TO_PX = 96 / 72;

const IMAGE_MIMES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".bmp": "image/bmp",
};

const LAYOUT_DIM: Record<NonNullable<DeckSpec["layout"]>, { width: number; height: number }> = {
  "16x9": { width: 10, height: 5.625 },
  wide: { width: 13.333, height: 7.5 },
  "16x10": { width: 10, height: 6.25 },
  "4x3": { width: 10, height: 7.5 },
};

function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeInlineJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function px(inches: number): number {
  return Math.round(inches * PX_PER_INCH * 100) / 100;
}

function fontPx(ptVal: number): number {
  return Math.round(ptVal * PT_TO_PX * 100) / 100;
}

function cssFont(face: string): string {
  const safe = face.replace(/["'<>]/g, "");
  return `"${safe}", "Microsoft YaHei", "PingFang SC", "Noto Sans SC", system-ui, -apple-system, sans-serif`;
}

function hex(color: string): string {
  return `#${color.replace(/^#/, "")}`;
}

async function loadImageDataUri(assetPath: string, baseDir: string): Promise<string | null> {
  const full = isAbsolute(assetPath) ? assetPath : resolve(baseDir, assetPath);
  const mime = IMAGE_MIMES[extname(full).toLowerCase()];
  if (!mime) return null;
  try {
    const bytes = await readFile(full);
    return `data:${mime};base64,${bytes.toString("base64")}`;
  } catch {
    return null;
  }
}

function renderForeignText(opts: {
  x: number;
  y: number;
  w: number;
  h: number;
  html: string;
  fontFace: string;
  fontSizePt: number;
  color: string;
  bold?: boolean | undefined;
  italic?: boolean | undefined;
  align?: "left" | "center" | "right" | "justify" | undefined;
  valign?: "top" | "middle" | "bottom" | undefined;
  fill?: string | undefined;
  charSpacing?: number | undefined;
  padding?: number | undefined;
}): string {
  const justify =
    opts.align === "center"
      ? "center"
      : opts.align === "right"
        ? "flex-end"
        : "flex-start";
  const alignItems =
    opts.valign === "middle"
      ? "center"
      : opts.valign === "bottom"
        ? "flex-end"
        : "flex-start";
  const bgStyle = opts.fill ? `background:${hex(opts.fill)};` : "";
  const letterSpacing = opts.charSpacing ? `letter-spacing:${opts.charSpacing}px;` : "";
  const pad = opts.padding ?? 0;

  return `<foreignObject x="${px(opts.x)}" y="${px(opts.y)}" width="${px(opts.w)}" height="${px(opts.h)}">
    <div xmlns="http://www.w3.org/1999/xhtml" style="box-sizing:border-box;width:100%;height:100%;display:flex;align-items:${alignItems};justify-content:${justify};padding:${pad}px;${bgStyle}font-family:${esc(cssFont(opts.fontFace))};font-size:${fontPx(opts.fontSizePt)}px;font-weight:${opts.bold ? 700 : 400};font-style:${opts.italic ? "italic" : "normal"};color:${hex(opts.color)};text-align:${opts.align ?? "left"};line-height:1.38;${letterSpacing}overflow:hidden;word-break:break-word;overflow-wrap:anywhere;">
      <div style="width:100%;">${opts.html}</div>
    </div>
  </foreignObject>`;
}

function renderBulletsHtml(
  items: readonly BulletItem[],
  primaryColor: string,
  mutedColor: string,
  accentColor: string,
): string {
  const rows = items.map((item) => {
    const content =
      typeof item === "string"
        ? esc(item)
        : `<strong style="color:${hex(primaryColor)};font-weight:700;">${esc(item.heading)}</strong>${item.detail ? ` <span style="color:${hex(mutedColor)};">${esc(item.detail)}</span>` : ""}`;
    return `<div style="display:flex;align-items:flex-start;gap:10px;margin-bottom:8px;"><span style="color:${hex(accentColor)};font-weight:700;line-height:1.38;">•</span><span style="flex:1;">${content}</span></div>`;
  });
  return rows.join("");
}

function renderImageSvg(
  dataUri: string | null,
  alt: string,
  x: number,
  y: number,
  w: number,
  h: number,
  fit: "contain" | "cover",
  theme: PptTheme,
): string {
  const rx = px(x), ry = px(y), rw = px(w), rh = px(h);
  if (!dataUri) {
    return `<g>
      <rect x="${rx}" y="${ry}" width="${rw}" height="${rh}" rx="8" fill="${hex(theme.surfaces.cardBg)}" stroke="${hex(theme.surfaces.cardBorder)}" stroke-width="1.5" stroke-dasharray="6 4"/>
      ${renderForeignText({
        x, y, w, h,
        html: `<div style="opacity:0.7;">[图片占位：${esc(alt)}]</div>`,
        fontFace: theme.bodyFontFace,
        fontSizePt: 13,
        color: theme.surfaces.mutedText,
        align: "center",
        valign: "middle",
      })}
    </g>`;
  }
  const preserve = fit === "cover" ? "xMidYMid slice" : "xMidYMid meet";
  const clipId = `clip-${Math.round(rx)}-${Math.round(ry)}-${Math.round(rw)}`;
  return `<defs><clipPath id="${clipId}"><rect x="${rx}" y="${ry}" width="${rw}" height="${rh}" rx="6"/></clipPath></defs>
    <image href="${dataUri}" x="${rx}" y="${ry}" width="${rw}" height="${rh}" preserveAspectRatio="${preserve}" clip-path="url(#${clipId})"/>`;
}

function renderChartSvg(
  spec: Extract<SlideSpec, { type: "chart" }>,
  x: number,
  y: number,
  w: number,
  h: number,
  theme: PptTheme,
): string {
  const rx = px(x), ry = px(y), rw = px(w), rh = px(h);
  const palette = [
    theme.colors.accent1,
    theme.colors.accent2,
    theme.colors.accent3,
    theme.colors.accent4,
    theme.colors.accent5,
    theme.colors.accent6,
  ];
  const colors = spec.series.map((s, i) => s.color ?? palette[i % palette.length]!);
  const categories = spec.categories ?? spec.series[0]!.values.map((_, i) => `Item ${i + 1}`);
  const showLegend = spec.showLegend ?? (spec.series.length > 1 || spec.chartType === "pie" || spec.chartType === "doughnut");
  const showValues = spec.showValues ?? (spec.chartType !== "scatter" && spec.chartType !== "radar");

  const parts: string[] = [];
  parts.push(`<rect x="${rx}" y="${ry}" width="${rw}" height="${rh}" rx="10" fill="${hex(theme.surfaces.lightBg)}" stroke="${hex(theme.surfaces.cardBorder)}" stroke-width="1"/>`);

  const titleOffset = spec.chartTitle ? 32 : 12;
  if (spec.chartTitle) {
    parts.push(`<text x="${rx + rw / 2}" y="${ry + 24}" text-anchor="middle" font-family="${esc(cssFont(theme.headFontFace))}" font-size="16" font-weight="700" fill="${hex(theme.colors.dk1)}">${esc(spec.chartTitle)}</text>`);
  }

  const legendH = showLegend ? 32 : 8;
  const padLeft = spec.chartType === "bar" ? 96 : 54;
  const padRight = 24;
  const padTop = titleOffset + 14;
  const padBottom = legendH + 34;
  const plotX = rx + padLeft;
  const plotY = ry + padTop;
  const plotW = Math.max(80, rw - padLeft - padRight);
  const plotH = Math.max(80, rh - padTop - padBottom);

  const isPie = spec.chartType === "pie" || spec.chartType === "doughnut";
  const isStacked = spec.barGrouping === "stacked" || spec.barGrouping === "percentStacked";

  if (isPie) {
    const values = spec.series[0]!.values.map(v => Math.max(0, v));
    const total = values.reduce((a, b) => a + b, 0) || 1;
    const cx = rx + rw / 2;
    const cy = ry + titleOffset + (rh - titleOffset - legendH) / 2;
    const r = Math.max(36, Math.min(rw - 48, rh - titleOffset - legendH - 36) * 0.42);
    const innerR = spec.chartType === "doughnut" ? r * 0.54 : 0;
    let angle = -Math.PI / 2;
    values.forEach((v, i) => {
      const frac = v / total;
      const next = angle + frac * Math.PI * 2;
      const large = frac > 0.5 ? 1 : 0;
      const x1 = cx + Math.cos(angle) * r, y1 = cy + Math.sin(angle) * r;
      const x2 = cx + Math.cos(next) * r, y2 = cy + Math.sin(next) * r;
      const sliceColor = palette[i % palette.length]!;
      if (innerR > 0) {
        const ix1 = cx + Math.cos(next) * innerR, iy1 = cy + Math.sin(next) * innerR;
        const ix2 = cx + Math.cos(angle) * innerR, iy2 = cy + Math.sin(angle) * innerR;
        const d = `M ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2} L ${ix1} ${iy1} A ${innerR} ${innerR} 0 ${large} 0 ${ix2} ${iy2} Z`;
        parts.push(`<path d="${d}" fill="${hex(sliceColor)}" stroke="#FFFFFF" stroke-width="2"/>`);
      } else {
        const d = `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2} Z`;
        parts.push(`<path d="${d}" fill="${hex(sliceColor)}" stroke="#FFFFFF" stroke-width="2"/>`);
      }
      if (frac >= 0.06) {
        const mid = (angle + next) / 2;
        const lr = innerR > 0 ? (r + innerR) / 2 : r * 0.66;
        const lx = cx + Math.cos(mid) * lr;
        const ly = cy + Math.sin(mid) * lr + 4;
        parts.push(`<text x="${lx}" y="${ly}" text-anchor="middle" font-family="${esc(cssFont(theme.bodyFontFace))}" font-size="12" font-weight="700" fill="#FFFFFF">${Math.round(frac * 100)}%</text>`);
      }
      angle = next;
    });

    if (showLegend) {
      const items = categories.map((cat, i) => ({ label: cat, color: palette[i % palette.length]! }));
      const itemW = Math.min(130, (rw - 32) / Math.max(1, items.length));
      const startX = rx + (rw - itemW * items.length) / 2;
      const ly = ry + rh - 14;
      items.forEach((it, i) => {
        const lx = startX + i * itemW;
        parts.push(`<rect x="${lx}" y="${ly - 9}" width="10" height="10" rx="2" fill="${hex(it.color)}"/>`);
        parts.push(`<text x="${lx + 14}" y="${ly}" font-family="${esc(cssFont(theme.bodyFontFace))}" font-size="12" fill="${hex(theme.surfaces.mutedText)}">${esc(it.label.slice(0, 12))}</text>`);
      });
    }
    return parts.join("");
  }

  // Cartesian chart (col, bar, line, area, scatter/radar fallback)
  let maxVal = 0;
  if (isStacked) {
    for (let c = 0; c < categories.length; c++) {
      const sum = spec.series.reduce((acc, s) => acc + Math.max(0, s.values[c] ?? 0), 0);
      if (sum > maxVal) maxVal = sum;
    }
    if (spec.barGrouping === "percentStacked") maxVal = 100;
  } else {
    for (const s of spec.series) {
      for (const v of s.values) {
        if (v > maxVal) maxVal = v;
      }
    }
  }
  maxVal = maxVal <= 0 ? 10 : maxVal * 1.15;

  // Gridlines & axis ticks
  const ticks = 4;
  if (spec.chartType === "bar") {
    for (let t = 0; t <= ticks; t++) {
      const gx = plotX + (plotW * t) / ticks;
      const tv = Math.round((maxVal * t) / ticks);
      parts.push(`<line x1="${gx}" y1="${plotY}" x2="${gx}" y2="${plotY + plotH}" stroke="${hex(theme.surfaces.cardBorder)}" stroke-width="1"/>`);
      parts.push(`<text x="${gx}" y="${plotY + plotH + 16}" text-anchor="middle" font-family="${esc(cssFont(theme.bodyFontFace))}" font-size="11" fill="${hex(theme.surfaces.mutedText)}">${tv}</text>`);
    }
    const groupH = plotH / Math.max(1, categories.length);
    categories.forEach((cat, cIdx) => {
      const gy = plotY + cIdx * groupH;
      parts.push(`<text x="${plotX - 10}" y="${gy + groupH / 2 + 4}" text-anchor="end" font-family="${esc(cssFont(theme.bodyFontFace))}" font-size="12" fill="${hex(theme.colors.dk1)}">${esc(cat)}</text>`);
      if (isStacked) {
        const barH = Math.min(28, groupH * 0.62);
        const by = gy + (groupH - barH) / 2;
        const catTotal = spec.series.reduce((a, s) => a + Math.max(0, s.values[cIdx] ?? 0), 0) || 1;
        let offsetX = plotX;
        spec.series.forEach((s, sIdx) => {
          const raw = Math.max(0, s.values[cIdx] ?? 0);
          const v = spec.barGrouping === "percentStacked" ? (raw / catTotal) * 100 : raw;
          const bw = (v / maxVal) * plotW;
          parts.push(`<rect x="${offsetX}" y="${by}" width="${Math.max(1, bw)}" height="${barH}" rx="2" fill="${hex(colors[sIdx]!)}"/>`);
          if (showValues && bw > 26) {
            parts.push(`<text x="${offsetX + bw / 2}" y="${by + barH / 2 + 4}" text-anchor="middle" font-family="${esc(cssFont(theme.bodyFontFace))}" font-size="11" font-weight="600" fill="#FFFFFF">${spec.barGrouping === "percentStacked" ? `${Math.round(v)}%` : raw}</text>`);
          }
          offsetX += bw;
        });
      } else {
        const barH = Math.min(22, (groupH * 0.72) / spec.series.length);
        const totalBarsH = barH * spec.series.length + 3 * (spec.series.length - 1);
        const startY = gy + (groupH - totalBarsH) / 2;
        spec.series.forEach((s, sIdx) => {
          const v = Math.max(0, s.values[cIdx] ?? 0);
          const bw = (v / maxVal) * plotW;
          const by = startY + sIdx * (barH + 3);
          parts.push(`<rect x="${plotX}" y="${by}" width="${Math.max(1, bw)}" height="${barH}" rx="3" fill="${hex(colors[sIdx]!)}"/>`);
          if (showValues) {
            parts.push(`<text x="${plotX + bw + 6}" y="${by + barH / 2 + 4}" font-family="${esc(cssFont(theme.bodyFontFace))}" font-size="11" font-weight="600" fill="${hex(theme.colors.dk1)}">${v}</text>`);
          }
        });
      }
    });
  } else {
    // Vertical axes (col, line, area)
    for (let t = 0; t <= ticks; t++) {
      const gy = plotY + plotH - (plotH * t) / ticks;
      const tv = Math.round((maxVal * t) / ticks);
      parts.push(`<line x1="${plotX}" y1="${gy}" x2="${plotX + plotW}" y2="${gy}" stroke="${hex(theme.surfaces.cardBorder)}" stroke-width="1"/>`);
      parts.push(`<text x="${plotX - 8}" y="${gy + 4}" text-anchor="end" font-family="${esc(cssFont(theme.bodyFontFace))}" font-size="11" fill="${hex(theme.surfaces.mutedText)}">${tv}</text>`);
    }
    const groupW = plotW / Math.max(1, categories.length);
    categories.forEach((cat, cIdx) => {
      const cx = plotX + cIdx * groupW + groupW / 2;
      parts.push(`<text x="${cx}" y="${plotY + plotH + 18}" text-anchor="middle" font-family="${esc(cssFont(theme.bodyFontFace))}" font-size="12" fill="${hex(theme.colors.dk1)}">${esc(cat)}</text>`);
    });

    if (spec.chartType === "line" || spec.chartType === "area") {
      spec.series.forEach((s, sIdx) => {
        const pts = s.values.map((v, cIdx) => ({
          x: plotX + cIdx * groupW + groupW / 2,
          y: plotY + plotH - (Math.max(0, v) / maxVal) * plotH,
          v,
        }));
        const linePath = pts.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`).join(" ");
        if (spec.chartType === "area" && pts.length > 0) {
          const areaPath = `${linePath} L ${pts[pts.length - 1]!.x} ${plotY + plotH} L ${pts[0]!.x} ${plotY + plotH} Z`;
          parts.push(`<path d="${areaPath}" fill="${hex(colors[sIdx]!)}" fill-opacity="0.16"/>`);
        }
        parts.push(`<path d="${linePath}" fill="none" stroke="${hex(colors[sIdx]!)}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`);
        pts.forEach((p) => {
          parts.push(`<circle cx="${p.x}" cy="${p.y}" r="4.5" fill="${hex(colors[sIdx]!)}" stroke="#FFFFFF" stroke-width="2"/>`);
          if (showValues) {
            parts.push(`<text x="${p.x}" y="${p.y - 10}" text-anchor="middle" font-family="${esc(cssFont(theme.bodyFontFace))}" font-size="11" font-weight="600" fill="${hex(theme.colors.dk1)}">${p.v}</text>`);
          }
        });
      });
    } else {
      // col chart
      categories.forEach((_, cIdx) => {
        const gx = plotX + cIdx * groupW;
        if (isStacked) {
          const barW = Math.min(48, groupW * 0.56);
          const bx = gx + (groupW - barW) / 2;
          const catTotal = spec.series.reduce((a, s) => a + Math.max(0, s.values[cIdx] ?? 0), 0) || 1;
          let bottomY = plotY + plotH;
          spec.series.forEach((s, sIdx) => {
            const raw = Math.max(0, s.values[cIdx] ?? 0);
            const v = spec.barGrouping === "percentStacked" ? (raw / catTotal) * 100 : raw;
            const bh = (v / maxVal) * plotH;
            const by = bottomY - bh;
            parts.push(`<rect x="${bx}" y="${by}" width="${barW}" height="${Math.max(1, bh)}" rx="2" fill="${hex(colors[sIdx]!)}"/>`);
            if (showValues && bh > 18) {
              parts.push(`<text x="${bx + barW / 2}" y="${by + bh / 2 + 4}" text-anchor="middle" font-family="${esc(cssFont(theme.bodyFontFace))}" font-size="11" font-weight="600" fill="#FFFFFF">${spec.barGrouping === "percentStacked" ? `${Math.round(v)}%` : raw}</text>`);
            }
            bottomY = by;
          });
        } else {
          const barW = Math.min(34, (groupW * 0.68) / spec.series.length);
          const totalW = barW * spec.series.length + 4 * (spec.series.length - 1);
          const startX = gx + (groupW - totalW) / 2;
          spec.series.forEach((s, sIdx) => {
            const v = Math.max(0, s.values[cIdx] ?? 0);
            const bh = (v / maxVal) * plotH;
            const bx = startX + sIdx * (barW + 4);
            const by = plotY + plotH - bh;
            parts.push(`<rect x="${bx}" y="${by}" width="${barW}" height="${Math.max(1, bh)}" rx="3" fill="${hex(colors[sIdx]!)}"/>`);
            if (showValues) {
              parts.push(`<text x="${bx + barW / 2}" y="${by - 6}" text-anchor="middle" font-family="${esc(cssFont(theme.bodyFontFace))}" font-size="11" font-weight="600" fill="${hex(theme.colors.dk1)}">${v}</text>`);
            }
          });
        }
      });
    }
  }

  if (showLegend) {
    const itemW = Math.min(150, (rw - 32) / Math.max(1, spec.series.length));
    const startX = rx + (rw - itemW * spec.series.length) / 2;
    const ly = ry + rh - 12;
    spec.series.forEach((s, i) => {
      const lx = startX + i * itemW;
      parts.push(`<rect x="${lx}" y="${ly - 9}" width="10" height="10" rx="2" fill="${hex(colors[i]!)}"/>`);
      parts.push(`<text x="${lx + 15}" y="${ly}" font-family="${esc(cssFont(theme.bodyFontFace))}" font-size="12" fill="${hex(theme.surfaces.mutedText)}">${esc(s.name)}</text>`);
    });
  }

  return parts.join("");
}

function renderTableSvg(
  headers: readonly string[],
  rows: readonly (readonly (string | number)[])[],
  x: number,
  y: number,
  w: number,
  h: number,
  theme: PptTheme,
  columnWidths?: readonly number[],
  fontSizePt = 12.5,
): string {
  const totalRatio = columnWidths && columnWidths.length === headers.length
    ? columnWidths.reduce((a, b) => a + b, 0)
    : headers.length;
  const colSpecs = headers.map((_, i) => {
    const pct = columnWidths && columnWidths.length === headers.length
      ? ((columnWidths[i]! / totalRatio) * 100).toFixed(2)
      : (100 / headers.length).toFixed(2);
    return `<col style="width:${pct}%;"/>`;
  }).join("");

  const ths = headers
    .map(
      (hdr) =>
        `<th style="background:${hex(theme.colors.accent1)};color:${hex(theme.colors.lt1)};font-family:${esc(cssFont(theme.headFontFace))};font-weight:700;text-align:left;padding:10px 12px;border:1px solid ${hex(theme.surfaces.cardBorder)};font-size:${fontPx(fontSizePt)}px;">${esc(hdr)}</th>`,
    )
    .join("");

  const trs = rows
    .map((row, rIdx) => {
      const bg = rIdx % 2 === 1 ? theme.surfaces.cardBg : theme.colors.lt1;
      const tds = headers
        .map((_, cIdx) => {
          const val = row[cIdx] === undefined ? "" : String(row[cIdx]);
          return `<td style="background:${hex(bg)};color:${hex(theme.colors.dk1)};padding:9px 12px;border:1px solid ${hex(theme.surfaces.cardBorder)};font-size:${fontPx(fontSizePt - 0.5)}px;vertical-align:middle;">${esc(val)}</td>`;
        })
        .join("");
      return `<tr>${tds}</tr>`;
    })
    .join("");

  return `<foreignObject x="${px(x)}" y="${px(y)}" width="${px(w)}" height="${px(h)}">
    <div xmlns="http://www.w3.org/1999/xhtml" style="width:100%;height:100%;overflow:hidden;font-family:${esc(cssFont(theme.bodyFontFace))};">
      <table style="width:100%;border-collapse:collapse;table-layout:fixed;border-radius:6px;overflow:hidden;">
        <colgroup>${colSpecs}</colgroup>
        <thead><tr>${ths}</tr></thead>
        <tbody>${trs}</tbody>
      </table>
    </div>
  </foreignObject>`;
}

function renderCustomElement(
  el: CustomElement,
  theme: PptTheme,
  isDark: boolean,
  imageMap: Map<string, string | null>,
): string {
  if (el.kind === "shape") {
    const rx = px(el.x), ry = px(el.y), rw = px(el.w), rh = px(el.h);
    const fill = el.fill ? hex(el.fill) : "none";
    const fillOpacity = el.transparency !== undefined ? Math.max(0, Math.min(1, 1 - el.transparency / 100)) : 1;
    const stroke = el.lineColor && (el.lineWidth ?? 1) > 0 ? hex(el.lineColor) : "none";
    const sw = el.lineWidth ?? 1;
    let shapeSvg = "";
    if (el.shape === "ellipse") {
      shapeSvg = `<ellipse cx="${rx + rw / 2}" cy="${ry + rh / 2}" rx="${rw / 2}" ry="${rh / 2}" fill="${fill}" fill-opacity="${fillOpacity}" stroke="${stroke}" stroke-width="${sw}"/>`;
    } else if (el.shape === "line") {
      shapeSvg = `<line x1="${rx}" y1="${ry}" x2="${rx + rw}" y2="${ry + rh}" stroke="${stroke === "none" ? hex(theme.surfaces.cardBorder) : stroke}" stroke-width="${Math.max(1, sw)}"/>`;
    } else if (el.shape === "triangle") {
      shapeSvg = `<polygon points="${rx + rw / 2},${ry} ${rx + rw},${ry + rh} ${rx},${ry + rh}" fill="${fill}" fill-opacity="${fillOpacity}" stroke="${stroke}" stroke-width="${sw}"/>`;
    } else if (el.shape === "rightArrow") {
      const shaft = rw * 0.65;
      const pts = `${rx},${ry + rh * 0.25} ${rx + shaft},${ry + rh * 0.25} ${rx + shaft},${ry} ${rx + rw},${ry + rh * 0.5} ${rx + shaft},${ry + rh} ${rx + shaft},${ry + rh * 0.75} ${rx},${ry + rh * 0.75}`;
      shapeSvg = `<polygon points="${pts}" fill="${fill}" fill-opacity="${fillOpacity}" stroke="${stroke}" stroke-width="${sw}"/>`;
    } else {
      const radius = el.shape === "roundRect" ? Math.min(rw, rh) * (el.rectRadius ?? 0.08) : 0;
      shapeSvg = `<rect x="${rx}" y="${ry}" width="${rw}" height="${rh}" rx="${radius}" fill="${fill}" fill-opacity="${fillOpacity}" stroke="${stroke}" stroke-width="${sw}"/>`;
    }
    if (el.text) {
      shapeSvg += renderForeignText({
        x: el.x, y: el.y, w: el.w, h: el.h,
        html: esc(el.text),
        fontFace: theme.bodyFontFace,
        fontSizePt: el.fontSize ?? 14,
        color: el.textColor ?? theme.colors.dk1,
        bold: el.bold,
        align: el.align ?? "center",
        valign: "middle",
        padding: 6,
      });
    }
    return shapeSvg;
  }

  if (el.kind === "text") {
    return renderForeignText({
      x: el.x, y: el.y, w: el.w, h: el.h,
      html: esc(el.text).replace(/\n/g, "<br/>"),
      fontFace: el.fontFace ?? (el.bold ? theme.headFontFace : theme.bodyFontFace),
      fontSizePt: el.fontSize ?? 14,
      color: el.color ?? (isDark ? theme.colors.lt1 : theme.colors.dk1),
      bold: el.bold,
      italic: el.italic,
      align: el.align ?? "left",
      valign: el.valign ?? "top",
      fill: el.fill,
    });
  }

  if (el.kind === "image") {
    return renderImageSvg(
      imageMap.get(el.path) ?? null,
      el.alt ?? el.path,
      el.x, el.y, el.w, el.h,
      el.fit ?? "contain",
      theme,
    );
  }

  return renderTableSvg(el.headers, el.rows, el.x, el.y, el.w, 4.5, theme, undefined, el.fontSize ?? 12);
}

async function renderSlideToSvg(
  slide: SlideSpec,
  deck: DeckSpec,
  theme: PptTheme,
  slideNum: number,
  totalSlides: number,
  baseDir: string,
): Promise<string> {
  const layoutKey = deck.layout ?? "16x9";
  const dim = LAYOUT_DIM[layoutKey];
  const scale = dim.width / 10;
  const isWide = dim.width > 12;
  const marginX = 0.55 * scale;
  const marginTop = 0.45 * scale;
  const contentW = dim.width - marginX * 2;
  const footerY = dim.height - 0.34 * scale;
  const ptScale = (base: number) => Math.round(base * (scale > 1.15 ? 1.18 : 1));
  const svgW = px(dim.width);
  const svgH = px(dim.height);

  // Preload referenced local images on this slide
  const imageMap = new Map<string, string | null>();
  const imagePaths: string[] = [];
  if (slide.type === "custom") {
    for (const el of slide.elements) {
      if (el.kind === "image") imagePaths.push(el.path);
    }
  } else if (slide.type === "cover" || slide.type === "bullets" || slide.type === "image") {
    if (slide.image) imagePaths.push(slide.image.path);
  }
  await Promise.all(
    imagePaths.map(async (p) => {
      if (!imageMap.has(p)) imageMap.set(p, await loadImageDataUri(p, baseDir));
    }),
  );

  const layers: string[] = [];
  let bgHex = theme.surfaces.lightBg;
  let darkFooter = false;

  const addHeader = (title: string, subtitle?: string, dark = false): number => {
    const hY = isWide ? 0.34 : marginTop;
    const hH = isWide ? 0.86 : 0.46 * scale;
    layers.push(
      renderForeignText({
        x: marginX,
        y: hY,
        w: contentW,
        h: hH,
        html: esc(title),
        fontFace: theme.headFontFace,
        fontSizePt: isWide ? 30 : ptScale(24),
        color: dark ? theme.colors.lt1 : theme.colors.dk1,
        bold: true,
        valign: isWide ? "middle" : "top",
      }),
    );
    if (subtitle) {
      layers.push(
        renderForeignText({
          x: marginX,
          y: isWide ? 1.21 : hY + 0.48 * scale,
          w: contentW,
          h: 0.34 * (isWide ? 1 : scale),
          html: esc(subtitle),
          fontFace: theme.bodyFontFace,
          fontSizePt: isWide ? 14 : ptScale(12),
          color: dark ? theme.surfaces.darkMutedText : theme.surfaces.mutedText,
          valign: "top",
        }),
      );
    }
    return isWide ? 1.65 : (subtitle ? hY + 0.96 * scale : hY + 0.64 * scale);
  };

  const addFooter = (dark: boolean) => {
    const color = dark ? theme.surfaces.darkMutedText : theme.surfaces.mutedText;
    if (deck.footer) {
      layers.push(
        renderForeignText({
          x: marginX,
          y: footerY,
          w: contentW * 0.78,
          h: 0.24 * scale,
          html: esc(deck.footer),
          fontFace: theme.bodyFontFace,
          fontSizePt: ptScale(9.5),
          color,
          valign: "bottom",
        }),
      );
    }
    if (deck.showSlideNumbers !== false) {
      layers.push(
        renderForeignText({
          x: dim.width - marginX - 0.9 * scale,
          y: footerY,
          w: 0.9 * scale,
          h: 0.24 * scale,
          html: `${slideNum} / ${totalSlides}`,
          fontFace: theme.bodyFontFace,
          fontSizePt: ptScale(9.5),
          color,
          align: "right",
          valign: "bottom",
        }),
      );
    }
  };

  switch (slide.type) {
    case "custom": {
      const bg = slide.background ?? "light";
      bgHex = bg === "dark" ? theme.surfaces.darkBg : bg === "light" ? theme.surfaces.lightBg : bg;
      darkFooter = bg === "dark";
      if (slide.title) addHeader(slide.title, undefined, darkFooter);
      for (const el of slide.elements) {
        layers.push(renderCustomElement(el, theme, darkFooter, imageMap));
      }
      addFooter(darkFooter);
      break;
    }

    case "cover": {
      const isDark = (slide.variant ?? "dark") === "dark";
      bgHex = isDark ? theme.surfaces.darkBg : theme.surfaces.lightBg;
      const textW = slide.image ? contentW * 0.56 : contentW * 0.88;
      let cy = dim.height * 0.22;
      if (slide.tag) {
        layers.push(renderForeignText({
          x: marginX, y: cy, w: textW, h: 0.3 * scale,
          html: esc(slide.tag.toUpperCase()),
          fontFace: theme.bodyFontFace, fontSizePt: ptScale(11),
          color: isDark ? theme.surfaces.darkMutedText : theme.colors.accent1,
          bold: true, charSpacing: 1.5,
        }));
        cy += 0.38 * scale;
      }
      const titleLines = Math.max(1, Math.min(3, Math.ceil(slide.title.length / (slide.image ? 14 : 22))));
      const titleH = (0.58 + (titleLines - 1) * 0.48) * scale;
      layers.push(renderForeignText({
        x: marginX, y: cy, w: textW, h: titleH,
        html: esc(slide.title), fontFace: theme.headFontFace, fontSizePt: ptScale(36),
        color: isDark ? theme.colors.lt1 : theme.colors.dk1, bold: true,
      }));
      cy += titleH + 0.16 * scale;
      if (slide.subtitle) {
        layers.push(renderForeignText({
          x: marginX, y: cy, w: textW, h: 0.85 * scale,
          html: esc(slide.subtitle), fontFace: theme.bodyFontFace, fontSizePt: ptScale(16),
          color: isDark ? theme.surfaces.darkMutedText : theme.surfaces.mutedText,
        }));
      }
      if (slide.meta) {
        layers.push(renderForeignText({
          x: marginX, y: dim.height - 0.72 * scale, w: textW, h: 0.35 * scale,
          html: esc(slide.meta), fontFace: theme.bodyFontFace, fontSizePt: ptScale(11),
          color: isDark ? theme.surfaces.darkMutedText : theme.surfaces.mutedText,
        }));
      }
      if (slide.image) {
        layers.push(renderImageSvg(
          imageMap.get(slide.image.path) ?? null,
          slide.image.alt ?? slide.title,
          marginX + contentW * 0.6, marginTop, contentW * 0.4, dim.height - marginTop * 2,
          slide.image.fit ?? "cover", theme,
        ));
      }
      break;
    }

    case "section": {
      const isDark = (slide.variant ?? "dark") === "dark";
      bgHex = isDark ? theme.surfaces.darkBg : theme.colors.lt2;
      darkFooter = isDark;
      let cy = dim.height * 0.3;
      if (slide.label) {
        layers.push(renderForeignText({
          x: marginX, y: cy, w: contentW, h: 0.36 * scale,
          html: esc(slide.label.toUpperCase()), fontFace: theme.bodyFontFace, fontSizePt: ptScale(13),
          color: isDark ? theme.surfaces.darkMutedText : theme.colors.accent1, bold: true, charSpacing: 2,
        }));
        cy += 0.44 * scale;
      }
      const secH = (0.62 + (Math.max(1, Math.min(2, Math.ceil(slide.title.length / 22))) - 1) * 0.46) * scale;
      layers.push(renderForeignText({
        x: marginX, y: cy, w: contentW * 0.9, h: secH,
        html: esc(slide.title), fontFace: theme.headFontFace, fontSizePt: ptScale(34),
        color: isDark ? theme.colors.lt1 : theme.colors.dk1, bold: true,
      }));
      if (slide.subtitle) {
        layers.push(renderForeignText({
          x: marginX, y: cy + secH + 0.14 * scale, w: contentW * 0.82, h: 0.7 * scale,
          html: esc(slide.subtitle), fontFace: theme.bodyFontFace, fontSizePt: ptScale(15),
          color: isDark ? theme.surfaces.darkMutedText : theme.surfaces.mutedText,
        }));
      }
      addFooter(darkFooter);
      break;
    }

    case "bullets": {
      const top = addHeader(slide.title, slide.subtitle, false);
      const availH = footerY - top - 0.16 * scale;
      const hasRight = slide.callout !== undefined || slide.image !== undefined;
      const gap = 0.35 * scale;
      const leftW = hasRight ? contentW * 0.58 : contentW;
      layers.push(renderForeignText({
        x: marginX, y: top, w: leftW, h: availH,
        html: renderBulletsHtml(slide.items, theme.colors.dk1, theme.surfaces.mutedText, theme.colors.accent1),
        fontFace: theme.bodyFontFace, fontSizePt: ptScale(14), color: theme.colors.dk1,
      }));
      if (slide.image) {
        const rx = marginX + leftW + gap, rw = contentW - leftW - gap;
        layers.push(renderImageSvg(imageMap.get(slide.image.path) ?? null, slide.image.alt ?? slide.title, rx, top, rw, availH, slide.image.fit ?? "contain", theme));
      } else if (slide.callout) {
        const rx = marginX + leftW + gap, rw = contentW - leftW - gap, pad = 0.24 * scale;
        layers.push(`<rect x="${px(rx)}" y="${px(top)}" width="${px(rw)}" height="${px(availH)}" rx="10" fill="${hex(theme.surfaces.cardBg)}" stroke="${hex(theme.surfaces.cardBorder)}" stroke-width="1"/>`);
        const calloutHtml = [
          slide.callout.label ? `<div style="font-size:${fontPx(ptScale(10))}px;font-weight:700;color:${hex(theme.colors.accent1)};letter-spacing:1.2px;margin-bottom:6px;">${esc(slide.callout.label.toUpperCase())}</div>` : "",
          slide.callout.value ? `<div style="font-size:${fontPx(ptScale(36))}px;font-weight:700;color:${hex(theme.colors.accent1)};line-height:1.1;margin-bottom:8px;">${esc(slide.callout.value)}</div>` : "",
          slide.callout.heading ? `<div style="font-size:${fontPx(ptScale(16))}px;font-weight:700;color:${hex(theme.colors.dk1)};margin-bottom:8px;">${esc(slide.callout.heading)}</div>` : "",
          slide.callout.text ? `<div style="color:${hex(theme.surfaces.mutedText)};">${esc(slide.callout.text)}</div>` : "",
          slide.callout.items ? renderBulletsHtml(slide.callout.items, theme.colors.dk1, theme.surfaces.mutedText, theme.colors.accent1) : "",
        ].join("");
        layers.push(renderForeignText({
          x: rx + pad, y: top + pad, w: rw - pad * 2, h: availH - pad * 2,
          html: calloutHtml, fontFace: theme.bodyFontFace, fontSizePt: ptScale(13), color: theme.colors.dk1,
        }));
      }
      addFooter(false);
      break;
    }

    case "two-column": {
      const top = addHeader(slide.title, slide.subtitle, false);
      const availH = footerY - top - 0.16 * scale;
      const gap = 0.32 * scale, colW = (contentW - gap) / 2, pad = 0.24 * scale;
      for (const [idx, col] of [slide.left, slide.right].entries()) {
        const cx = marginX + idx * (colW + gap);
        const isAcc = col.tone === "accent";
        layers.push(`<rect x="${px(cx)}" y="${px(top)}" width="${px(colW)}" height="${px(availH)}" rx="10" fill="${hex(isAcc ? theme.surfaces.darkBg : theme.surfaces.cardBg)}" stroke="${hex(isAcc ? theme.surfaces.darkBg : theme.surfaces.cardBorder)}" stroke-width="1"/>`);
        const html = [
          `<div style="font-size:${fontPx(ptScale(17))}px;font-weight:700;color:${hex(isAcc ? theme.colors.lt1 : theme.colors.accent1)};margin-bottom:12px;">${esc(col.heading)}</div>`,
          col.body ? `<div style="margin-bottom:10px;color:${hex(isAcc ? theme.surfaces.darkMutedText : theme.colors.dk1)};">${esc(col.body)}</div>` : "",
          col.items ? renderBulletsHtml(col.items, isAcc ? theme.colors.lt1 : theme.colors.dk1, isAcc ? theme.surfaces.darkMutedText : theme.surfaces.mutedText, isAcc ? theme.colors.accent2 : theme.colors.accent1) : "",
        ].join("");
        layers.push(renderForeignText({
          x: cx + pad, y: top + pad, w: colW - pad * 2, h: availH - pad * 2,
          html, fontFace: theme.bodyFontFace, fontSizePt: ptScale(13.5), color: isAcc ? theme.colors.lt1 : theme.colors.dk1,
        }));
      }
      addFooter(false);
      break;
    }

    case "cards": {
      const top = addHeader(slide.title, slide.subtitle, false);
      const availH = footerY - top - 0.16 * scale;
      const count = slide.cards.length;
      const cols = slide.columns ?? (count <= 3 ? count : count === 4 ? 2 : 3);
      const rows = Math.ceil(count / cols);
      const gapX = 0.24 * scale, gapY = 0.22 * scale;
      const cw = (contentW - gapX * (cols - 1)) / cols;
      const ch = (availH - gapY * (rows - 1)) / rows;
      const pad = 0.18 * scale;
      slide.cards.forEach((card, idx) => {
        const cx = marginX + (idx % cols) * (cw + gapX);
        const cy = top + Math.floor(idx / cols) * (ch + gapY);
        layers.push(`<rect x="${px(cx)}" y="${px(cy)}" width="${px(cw)}" height="${px(ch)}" rx="10" fill="${hex(theme.surfaces.cardBg)}" stroke="${hex(theme.surfaces.cardBorder)}" stroke-width="1"/>`);
        const html = [
          card.badge ? `<div style="font-size:${fontPx(ptScale(9.5))}px;font-weight:700;color:${hex(theme.colors.accent2)};letter-spacing:1px;margin-bottom:4px;">${esc(card.badge.toUpperCase())}</div>` : "",
          card.stat ? `<div style="font-size:${fontPx(ptScale(24))}px;font-weight:700;color:${hex(theme.colors.accent1)};margin-bottom:4px;">${esc(card.stat)}</div>` : "",
          `<div style="font-size:${fontPx(ptScale(15))}px;font-weight:700;color:${hex(theme.colors.dk1)};margin-bottom:6px;">${esc(card.heading)}</div>`,
          `<div style="color:${hex(theme.surfaces.mutedText)};">${esc(card.body)}</div>`,
        ].join("");
        layers.push(renderForeignText({
          x: cx + pad, y: cy + pad, w: cw - pad * 2, h: ch - pad * 2,
          html, fontFace: theme.bodyFontFace, fontSizePt: ptScale(12.5), color: theme.colors.dk1,
        }));
      });
      addFooter(false);
      break;
    }

    case "metrics": {
      const top = addHeader(slide.title, slide.subtitle, false);
      const takeawayH = slide.takeaway ? 0.72 * scale : 0;
      const cardsH = footerY - top - takeawayH - 0.24 * scale;
      const count = slide.metrics.length, gap = 0.26 * scale;
      const cw = (contentW - gap * (count - 1)) / count, pad = 0.22 * scale;
      slide.metrics.forEach((m, idx) => {
        const cx = marginX + idx * (cw + gap);
        const acc = m.accent === true;
        layers.push(`<rect x="${px(cx)}" y="${px(top)}" width="${px(cw)}" height="${px(cardsH)}" rx="10" fill="${hex(acc ? theme.surfaces.darkBg : theme.surfaces.cardBg)}" stroke="${hex(acc ? theme.surfaces.darkBg : theme.surfaces.cardBorder)}" stroke-width="1"/>`);
        const html = [
          `<div style="font-size:${fontPx(ptScale(38))}px;font-weight:700;color:${hex(acc ? theme.colors.lt1 : theme.colors.accent1)};line-height:1.15;margin-bottom:12px;">${esc(m.value)}</div>`,
          `<div style="font-size:${fontPx(ptScale(15))}px;font-weight:700;color:${hex(acc ? theme.colors.lt1 : theme.colors.dk1)};margin-bottom:8px;">${esc(m.label)}</div>`,
          m.detail ? `<div style="color:${hex(acc ? theme.surfaces.darkMutedText : theme.surfaces.mutedText)};">${esc(m.detail)}</div>` : "",
        ].join("");
        layers.push(renderForeignText({
          x: cx + pad, y: top + pad, w: cw - pad * 2, h: cardsH - pad * 2,
          html, fontFace: theme.bodyFontFace, fontSizePt: ptScale(12.5), color: theme.colors.dk1,
        }));
      });
      if (slide.takeaway) {
        layers.push(renderForeignText({
          x: marginX, y: top + cardsH + 0.14 * scale, w: contentW, h: takeawayH,
          html: esc(slide.takeaway), fontFace: theme.bodyFontFace, fontSizePt: ptScale(13.5),
          color: theme.colors.dk2, bold: true, valign: "middle",
        }));
      }
      addFooter(false);
      break;
    }

    case "timeline": {
      const top = addHeader(slide.title, slide.subtitle, false);
      const count = slide.steps.length, gap = 0.2 * scale;
      const stepW = (contentW - gap * (count - 1)) / count;
      const cSize = 0.44 * scale, cY = top + 0.2 * scale, lineY = cY + cSize / 2;
      if (count > 1) {
        const sx = marginX + stepW / 2, ex = marginX + (count - 1) * (stepW + gap) + stepW / 2;
        layers.push(`<line x1="${px(sx)}" y1="${px(lineY)}" x2="${px(ex)}" y2="${px(lineY)}" stroke="${hex(theme.surfaces.cardBorder)}" stroke-width="2.5"/>`);
      }
      const cardY = cY + cSize + 0.26 * scale, cardH = footerY - cardY - 0.18 * scale, pad = 0.15 * scale;
      slide.steps.forEach((s, idx) => {
        const sx = marginX + idx * (stepW + gap);
        const cx = sx + stepW / 2;
        const lbl = s.step ?? String(idx + 1).padStart(2, "0");
        layers.push(`<circle cx="${px(cx)}" cy="${px(lineY)}" r="${px(cSize / 2)}" fill="${hex(theme.colors.accent1)}"/>`);
        layers.push(`<text x="${px(cx)}" y="${px(lineY) + 5}" text-anchor="middle" font-family="${esc(cssFont(theme.headFontFace))}" font-size="${fontPx(ptScale(12))}" font-weight="700" fill="${hex(theme.colors.lt1)}">${esc(lbl)}</text>`);
        layers.push(`<rect x="${px(sx)}" y="${px(cardY)}" width="${px(stepW)}" height="${px(cardH)}" rx="10" fill="${hex(theme.surfaces.cardBg)}" stroke="${hex(theme.surfaces.cardBorder)}" stroke-width="1"/>`);
        const html = [
          s.date ? `<div style="font-size:${fontPx(ptScale(10))}px;font-weight:700;color:${hex(theme.colors.accent2)};margin-bottom:4px;">${esc(s.date)}</div>` : "",
          `<div style="font-size:${fontPx(ptScale(14))}px;font-weight:700;color:${hex(theme.colors.dk1)};margin-bottom:6px;">${esc(s.heading)}</div>`,
          s.detail ? `<div style="color:${hex(theme.surfaces.mutedText)};">${esc(s.detail)}</div>` : "",
        ].join("");
        layers.push(renderForeignText({
          x: sx + pad, y: cardY + pad, w: stepW - pad * 2, h: cardH - pad * 2,
          html, fontFace: theme.bodyFontFace, fontSizePt: ptScale(12), color: theme.colors.dk1,
        }));
      });
      addFooter(false);
      break;
    }

    case "table": {
      const top = addHeader(slide.title, slide.subtitle, false);
      const captionH = slide.caption ? 0.34 * scale : 0;
      const tableH = footerY - top - captionH - 0.16 * scale;
      layers.push(renderTableSvg(slide.headers, slide.rows, marginX, top, contentW, tableH, theme, slide.columnWidths, ptScale(12.5)));
      if (slide.caption) {
        layers.push(renderForeignText({
          x: marginX, y: footerY - captionH - 0.06 * scale, w: contentW, h: captionH,
          html: esc(slide.caption), fontFace: theme.bodyFontFace, fontSizePt: ptScale(10.5),
          color: theme.surfaces.mutedText, valign: "bottom",
        }));
      }
      addFooter(false);
      break;
    }

    case "chart": {
      const top = addHeader(slide.title, slide.subtitle, false);
      const captionH = slide.caption ? 0.3 * scale : 0;
      const availH = footerY - top - captionH - 0.16 * scale;
      const hasCom = slide.commentary !== undefined;
      const gap = 0.3 * scale;
      const chartW = hasCom ? contentW * 0.65 : contentW;
      layers.push(renderChartSvg(slide, marginX, top, chartW, availH, theme));
      if (slide.commentary) {
        const rx = marginX + chartW + gap, rw = contentW - chartW - gap, pad = 0.2 * scale;
        layers.push(`<rect x="${px(rx)}" y="${px(top)}" width="${px(rw)}" height="${px(availH)}" rx="10" fill="${hex(theme.surfaces.cardBg)}" stroke="${hex(theme.surfaces.cardBorder)}" stroke-width="1"/>`);
        const html = [
          slide.commentary.heading ? `<div style="font-size:${fontPx(ptScale(15))}px;font-weight:700;color:${hex(theme.colors.accent1)};margin-bottom:10px;">${esc(slide.commentary.heading)}</div>` : "",
          slide.commentary.body ? `<div>${esc(slide.commentary.body)}</div>` : "",
          slide.commentary.items ? renderBulletsHtml(slide.commentary.items, theme.colors.dk1, theme.surfaces.mutedText, theme.colors.accent1) : "",
        ].join("");
        layers.push(renderForeignText({
          x: rx + pad, y: top + pad, w: rw - pad * 2, h: availH - pad * 2,
          html, fontFace: theme.bodyFontFace, fontSizePt: ptScale(13), color: theme.colors.dk1,
        }));
      }
      if (slide.caption) {
        layers.push(renderForeignText({
          x: marginX, y: footerY - captionH - 0.04 * scale, w: contentW, h: captionH,
          html: esc(slide.caption), fontFace: theme.bodyFontFace, fontSizePt: ptScale(10),
          color: theme.surfaces.mutedText, valign: "bottom",
        }));
      }
      addFooter(false);
      break;
    }

    case "image": {
      const top = addHeader(slide.title, slide.subtitle, false);
      const captionH = slide.caption ? 0.34 * scale : 0;
      const availH = footerY - top - captionH - 0.16 * scale;
      const layout = slide.layout ?? (slide.items && slide.items.length > 0 ? "right" : "full");
      const uri = imageMap.get(slide.image.path) ?? null;
      if (layout === "full") {
        layers.push(renderImageSvg(uri, slide.image.alt ?? slide.title, marginX, top, contentW, availH, slide.image.fit ?? "contain", theme));
      } else {
        const gap = 0.32 * scale, imgW = contentW * 0.56, textW = contentW - imgW - gap;
        const imgX = layout === "left" ? marginX : marginX + textW + gap;
        const textX = layout === "left" ? marginX + imgW + gap : marginX;
        layers.push(renderImageSvg(uri, slide.image.alt ?? slide.title, imgX, top, imgW, availH, slide.image.fit ?? "contain", theme));
        if (slide.items && slide.items.length > 0) {
          layers.push(renderForeignText({
            x: textX, y: top, w: textW, h: availH,
            html: renderBulletsHtml(slide.items, theme.colors.dk1, theme.surfaces.mutedText, theme.colors.accent1),
            fontFace: theme.bodyFontFace, fontSizePt: ptScale(14), color: theme.colors.dk1,
          }));
        }
      }
      if (slide.caption) {
        layers.push(renderForeignText({
          x: marginX, y: footerY - captionH - 0.06 * scale, w: contentW, h: captionH,
          html: esc(slide.caption), fontFace: theme.bodyFontFace, fontSizePt: ptScale(10.5),
          color: theme.surfaces.mutedText, valign: "bottom",
        }));
      }
      addFooter(false);
      break;
    }

    case "closing": {
      const isDark = (slide.variant ?? "dark") === "dark";
      bgHex = isDark ? theme.surfaces.darkBg : theme.colors.lt2;
      darkFooter = isDark;
      let cy = dim.height * 0.2;
      layers.push(renderForeignText({
        x: marginX, y: cy, w: contentW, h: 0.9 * scale,
        html: esc(slide.title), fontFace: theme.headFontFace, fontSizePt: ptScale(34),
        color: isDark ? theme.colors.lt1 : theme.colors.dk1, bold: true,
      }));
      cy += 0.96 * scale;
      if (slide.subtitle) {
        layers.push(renderForeignText({
          x: marginX, y: cy, w: contentW * 0.85, h: 0.55 * scale,
          html: esc(slide.subtitle), fontFace: theme.bodyFontFace, fontSizePt: ptScale(16),
          color: isDark ? theme.surfaces.darkMutedText : theme.surfaces.mutedText,
        }));
        cy += 0.64 * scale;
      }
      if (slide.nextSteps && slide.nextSteps.length > 0) {
        layers.push(renderForeignText({
          x: marginX, y: cy, w: contentW * 0.85, h: Math.max(0.8, footerY - cy - 0.5 * scale),
          html: renderBulletsHtml(slide.nextSteps, isDark ? theme.colors.lt1 : theme.colors.dk1, isDark ? theme.surfaces.darkMutedText : theme.surfaces.mutedText, isDark ? theme.colors.accent2 : theme.colors.accent1),
          fontFace: theme.bodyFontFace, fontSizePt: ptScale(14), color: isDark ? theme.colors.lt1 : theme.colors.dk1,
        }));
      }
      if (slide.contact) {
        layers.push(renderForeignText({
          x: marginX, y: footerY - 0.34 * scale, w: contentW, h: 0.3 * scale,
          html: esc(slide.contact), fontFace: theme.bodyFontFace, fontSizePt: ptScale(11.5),
          color: isDark ? theme.surfaces.darkMutedText : theme.colors.accent1,
        }));
      }
      addFooter(darkFooter);
      break;
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${svgW} ${svgH}" width="100%" style="display:block;aspect-ratio:${dim.width}/${dim.height};background:${hex(bgHex)};">
    <rect x="0" y="0" width="${svgW}" height="${svgH}" fill="${hex(bgHex)}"/>
    ${layers.join("\n")}
  </svg>`;
}

function planAnyDeck(
  rawSpec: unknown,
  themeOverride?: string | CustomThemeInput,
  brandTheme?: PptTheme,
): { deck: DeckSpec; theme: PptTheme; layoutReport: LayoutReport | undefined } {
  const fixed = isStandard(rawSpec);
  const standard = fixed ? planStandard(rawSpec, themeOverride, brandTheme) : undefined;
  const parsed = deckSpecSchema.safeParse(standard?.deck ?? rawSpec);
  if (!parsed.success) {
    const details = parsed.error.issues
      .slice(0, 6)
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid deck specification: ${details}`);
  }
  const deck = parsed.data;
  const theme =
    standard?.theme ??
    resolveTheme(themeOverride ?? (deck.theme as string | CustomThemeInput | undefined));
  return { deck, theme, layoutReport: standard?.report };
}

function slideLabel(slide: SlideSpec, reportEntry?: LayoutReport["pages"][number]): string {
  if (reportEntry) return reportEntry.layout;
  return slide.type;
}

function slideTitle(slide: SlideSpec, index: number): string {
  if ("title" in slide && slide.title) return slide.title;
  if (slide.type === "custom") {
    const firstText = slide.elements.find((e) => e.kind === "text");
    if (firstText && firstText.kind === "text") return firstText.text.slice(0, 32);
  }
  return `第 ${index + 1} 页`;
}

export interface PreviewDeckOptions {
  readonly outPath: string;
  readonly baseDir: string;
  readonly templatePath?: string;
  readonly themeOverride?: string | CustomThemeInput;
}

export interface PreviewDeckResult {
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
  readonly layoutReport?: LayoutReport;
  readonly templateInfo?: {
    readonly master: string;
    readonly layoutCount: number;
    readonly themeName: string;
  };
}

export async function renderDeckPreview(
  rawSpec: unknown,
  options: PreviewDeckOptions,
): Promise<PreviewDeckResult> {
  let templateInfo: TemplateInspectResult | undefined;
  let brandTheme: PptTheme | undefined;
  if (options.templatePath) {
    templateInfo = await inspectTemplate(options.templatePath);
    brandTheme = templateInfo.extractedTheme;
  }

  const { deck, theme, layoutReport } = planAnyDeck(rawSpec, options.themeOverride, brandTheme);
  const total = deck.slides.length;
  const renderedSlides = await Promise.all(
    deck.slides.map(async (slide, i) => ({
      index: i + 1,
      title: slideTitle(slide, i),
      layout: slideLabel(slide, layoutReport?.pages[i]),
      source: layoutReport?.pages[i]?.source ?? i + 1,
      notes: slide.notes ?? "",
      svg: await renderSlideToSvg(slide, deck, theme, i + 1, total, options.baseDir),
    })),
  );

  const swatches = [
    theme.surfaces.darkBg,
    theme.colors.accent1,
    theme.colors.accent2,
    theme.colors.accent3,
    theme.surfaces.cardBg,
  ]
    .map((c) => `<span class="swatch" style="background:${hex(c)}" title="#${c}"></span>`)
    .join("");

  const dataJson = safeInlineJson(renderedSlides);
  const layoutSummary = layoutReport
    ? `自动拆页 +${layoutReport.slidesSplit} · 缩字槽位 ${layoutReport.fontReduced}`
    : `自定义 ${deck.layout ?? "16x9"}`;

  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>${esc(deck.title)} — PPT 交互预览</title>
<style>
  :root { --bg:#0f172a; --panel:#1e293b; --panel2:#0b1220; --line:#334155; --ink:#f8fafc; --muted:#94a3b8; --accent:#38bdf8; }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--bg); color:var(--ink); font-family:"Microsoft YaHei","PingFang SC",system-ui,sans-serif; min-height:100vh; display:flex; flex-direction:column; }
  header { display:flex; align-items:center; justify-content:space-between; gap:16px; padding:12px 20px; background:var(--panel2); border-bottom:1px solid var(--line); flex-wrap:wrap; }
  .title-wrap { display:flex; align-items:center; gap:12px; min-width:0; }
  .title-wrap h1 { font-size:16px; margin:0; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:44vw; }
  .pill { font-size:12px; padding:3px 10px; border-radius:999px; background:#1e293b; color:#cbd5e1; border:1px solid var(--line); white-space:nowrap; }
  .swatches { display:inline-flex; gap:4px; align-items:center; }
  .swatch { width:12px; height:12px; border-radius:3px; border:1px solid rgba(255,255,255,0.25); display:inline-block; }
  .controls { display:flex; align-items:center; gap:8px; }
  button { background:var(--panel); color:var(--ink); border:1px solid var(--line); border-radius:8px; padding:6px 12px; font-size:13px; cursor:pointer; }
  button:hover { border-color:var(--accent); }
  button.active { background:#0284c7; border-color:#0284c7; color:#fff; }
  main { flex:1; display:flex; flex-direction:column; padding:20px; max-width:1440px; width:100%; margin:0 auto; gap:16px; }
  .stage-wrap { display:grid; grid-template-columns:minmax(0,1fr) 300px; gap:18px; align-items:start; }
  @media (max-width:980px) { .stage-wrap { grid-template-columns:1fr; } }
  .canvas-frame { background:#020617; border-radius:14px; padding:12px; border:1px solid var(--line); box-shadow:0 24px 60px rgba(0,0,0,0.45); }
  .canvas-inner { border-radius:8px; overflow:hidden; background:#fff; }
  .side-panel { background:var(--panel); border:1px solid var(--line); border-radius:12px; padding:16px; display:flex; flex-direction:column; gap:12px; }
  .meta-row { display:flex; justify-content:space-between; font-size:12px; color:var(--muted); border-bottom:1px solid var(--line); padding-bottom:8px; }
  .notes-box { font-size:13px; line-height:1.6; color:#e2e8f0; white-space:pre-wrap; min-height:90px; background:var(--panel2); border-radius:8px; padding:10px 12px; border:1px solid var(--line); }
  .nav-bar { display:flex; align-items:center; justify-content:space-between; gap:10px; }
  .filmstrip { display:flex; gap:10px; overflow-x:auto; padding:8px 2px 6px; }
  .thumb { flex:0 0 180px; background:var(--panel); border:2px solid transparent; border-radius:8px; padding:6px; cursor:pointer; transition:border-color .15s; }
  .thumb.active { border-color:var(--accent); }
  .thumb-frame { border-radius:4px; overflow:hidden; pointer-events:none; }
  .thumb-cap { font-size:11px; color:var(--muted); margin-top:5px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .grid-view { display:none; grid-template-columns:repeat(auto-fill,minmax(360px,1fr)); gap:18px; }
  .grid-card { background:var(--panel); border:1px solid var(--line); border-radius:12px; padding:10px; cursor:pointer; transition:transform .15s,border-color .15s; }
  .grid-card:hover { transform:translateY(-2px); border-color:var(--accent); }
  .grid-head { display:flex; justify-content:space-between; align-items:center; margin-top:8px; font-size:12px; color:var(--muted); gap:8px; }
  .grid-title { color:var(--ink); font-weight:600; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .badge { font-size:11px; padding:2px 7px; border-radius:999px; background:var(--panel2); border:1px solid var(--line); color:#cbd5e1; white-space:nowrap; }
  body.mode-grid .stage-mode { display:none; }
  body.mode-grid .grid-view { display:grid; }
</style>
</head>
<body>
<header>
  <div class="title-wrap">
    <h1>${esc(deck.title)}</h1>
    <span class="pill">${total} 页</span>
    <span class="pill">${esc(theme.name)} (${esc(theme.id)})</span>
    <span class="swatches">${swatches}</span>
    <span class="pill">${esc(layoutSummary)}</span>
  </div>
  <div class="controls">
    <button id="btn-single" class="active" type="button">单页精看</button>
    <button id="btn-grid" type="button">总览网格 (G)</button>
  </div>
</header>
<main>
  <section class="stage-mode">
    <div class="stage-wrap">
      <div class="canvas-frame"><div id="stage" class="canvas-inner"></div></div>
      <aside class="side-panel">
        <div class="nav-bar">
          <button id="btn-prev" type="button">← 上一页</button>
          <span id="counter" style="font-size:13px;font-weight:700;">1 / ${total}</span>
          <button id="btn-next" type="button">下一页 →</button>
        </div>
        <div class="meta-row"><span>当前版式</span><strong id="meta-layout" style="color:#f8fafc;"></strong></div>
        <div class="meta-row"><span>对应源 JSON 页</span><strong id="meta-source" style="color:#f8fafc;"></strong></div>
        <div class="meta-row"><span>字体组合</span><strong style="color:#f8fafc;">${esc(theme.headFontFace)} / ${esc(theme.bodyFontFace)}</strong></div>
        <div>
          <div style="font-size:12px;color:var(--muted);margin-bottom:6px;">演讲者备注 (Notes)</div>
          <div id="meta-notes" class="notes-box"></div>
        </div>
        <div style="font-size:12px;color:var(--muted);line-height:1.5;">
          验收提示：切换到「总览网格」可一眼检查整套节奏与信息密度；如需调整单页，直接告知页码（如“第 3 页改双栏对比”）。
        </div>
      </aside>
    </div>
    <div id="filmstrip" class="filmstrip"></div>
  </section>
  <section id="grid" class="grid-view"></section>
</main>
<script>
const SLIDES = ${dataJson};
let cur = 0;
function escHtml(s) {
  return String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
}
const stage = document.getElementById("stage");
const counter = document.getElementById("counter");
const metaLayout = document.getElementById("meta-layout");
const metaSource = document.getElementById("meta-source");
const metaNotes = document.getElementById("meta-notes");
const filmstrip = document.getElementById("filmstrip");
const grid = document.getElementById("grid");

function renderAll() {
  filmstrip.innerHTML = SLIDES.map((s, i) =>
    '<div class="thumb" data-idx="' + i + '"><div class="thumb-frame">' + s.svg + '</div><div class="thumb-cap">' + s.index + '. ' + escHtml(s.title) + '</div></div>'
  ).join("");
  grid.innerHTML = SLIDES.map((s, i) =>
    '<div class="grid-card" data-idx="' + i + '"><div class="thumb-frame">' + s.svg + '</div><div class="grid-head"><span class="grid-title">' + s.index + '. ' + escHtml(s.title) + '</span><span class="badge">' + escHtml(s.layout) + '</span></div></div>'
  ).join("");
  filmstrip.querySelectorAll(".thumb").forEach(el => el.addEventListener("click", () => select(Number(el.dataset.idx))));
  grid.querySelectorAll(".grid-card").forEach(el => el.addEventListener("click", () => { select(Number(el.dataset.idx)); setMode("single"); }));
  select(0);
}

function select(i) {
  cur = Math.max(0, Math.min(SLIDES.length - 1, i));
  const s = SLIDES[cur];
  stage.innerHTML = s.svg;
  counter.textContent = s.index + " / " + SLIDES.length;
  metaLayout.textContent = s.layout;
  metaSource.textContent = "slides[" + (s.source - 1) + "] (第 " + s.source + " 页)";
  metaNotes.textContent = s.notes || "（本页暂无演讲者备注）";
  filmstrip.querySelectorAll(".thumb").forEach((el, idx) => el.classList.toggle("active", idx === cur));
  const activeThumb = filmstrip.children[cur];
  if (activeThumb) activeThumb.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
}

function setMode(mode) {
  document.body.classList.toggle("mode-grid", mode === "grid");
  document.getElementById("btn-single").classList.toggle("active", mode === "single");
  document.getElementById("btn-grid").classList.toggle("active", mode === "grid");
}

document.getElementById("btn-prev").addEventListener("click", () => select(cur - 1));
document.getElementById("btn-next").addEventListener("click", () => select(cur + 1));
document.getElementById("btn-single").addEventListener("click", () => setMode("single"));
document.getElementById("btn-grid").addEventListener("click", () => setMode("grid"));
window.addEventListener("keydown", (e) => {
  if (e.key === "ArrowLeft") select(cur - 1);
  else if (e.key === "ArrowRight") select(cur + 1);
  else if (e.key === "g" || e.key === "G") setMode(document.body.classList.contains("mode-grid") ? "single" : "grid");
});
renderAll();
</script>
</body>
</html>`;

  const resolvedOut = resolve(options.outPath);
  await mkdir(dirname(resolvedOut), { recursive: true });
  const buf = Buffer.from(html, "utf8");
  await writeFile(resolvedOut, buf);

  return {
    outputPath: resolvedOut,
    slideCount: total,
    layout: deck.layout ?? "16x9",
    theme: {
      id: theme.id,
      name: theme.name,
      headFontFace: theme.headFontFace,
      bodyFontFace: theme.bodyFontFace,
    },
    byteLength: buf.byteLength,
    ...(layoutReport ? { layoutReport } : {}),
    ...(templateInfo
      ? {
          templateInfo: {
            master: templateInfo.master,
            layoutCount: templateInfo.layouts.length,
            themeName: templateInfo.extractedTheme.name,
          },
        }
      : {}),
  };
}

function pickSampleIndices(slides: readonly Record<string, unknown>[], requested?: readonly number[]): number[] {
  if (requested && requested.length > 0) {
    const valid = requested
      .map((n) => n - 1)
      .filter((i) => Number.isInteger(i) && i >= 0 && i < slides.length);
    if (valid.length > 0) return [...new Set(valid)].slice(0, 4);
  }
  if (slides.length <= 3) return slides.map((_, i) => i);

  const kindOf = (s: Record<string, unknown>) => String(s.layout_id ?? s.type ?? "");
  const picked: number[] = [];
  const add = (idx: number) => {
    if (idx >= 0 && idx < slides.length && !picked.includes(idx)) picked.push(idx);
  };

  // 1. Cover or first slide
  const coverIdx = slides.findIndex((s) => kindOf(s) === "cover");
  add(coverIdx >= 0 ? coverIdx : 0);

  // 2. Structural content slide
  const structKinds = new Set(["cards", "layers", "matrix", "comparison", "timeline", "bullets", "two-column", "agenda"]);
  const structIdx = slides.findIndex((s, i) => !picked.includes(i) && structKinds.has(kindOf(s)));
  if (structIdx >= 0) add(structIdx);

  // 3. Data / visual slide
  const dataKinds = new Set(["chart", "metrics", "table", "image-text", "image"]);
  const dataIdx = slides.findIndex((s, i) => !picked.includes(i) && dataKinds.has(kindOf(s)));
  if (dataIdx >= 0) add(dataIdx);

  // Fill up to 3 distinct slides
  for (let i = 0; i < slides.length && picked.length < 3; i++) add(i);
  return picked.sort((a, b) => a - b);
}

const DEFAULT_MOCKUP_THEMES = ["midnight-executive", "teal-trust", "warm-terracotta"] as const;

export interface StyleMockupOptions {
  readonly outPath: string;
  readonly baseDir: string;
  readonly themes?: readonly string[];
  readonly templatePath?: string;
  readonly sampleSlides?: readonly number[];
}

export interface StyleMockupDirection {
  readonly label: string;
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly headFontFace: string;
  readonly bodyFontFace: string;
  readonly slideCount: number;
  readonly palette: readonly string[];
}

export interface StyleMockupResult {
  readonly outputPath: string;
  readonly sampleSlides: number[];
  readonly directions: StyleMockupDirection[];
  readonly byteLength: number;
}

export async function renderStyleMockup(
  rawSpec: unknown,
  options: StyleMockupOptions,
): Promise<StyleMockupResult> {
  if (!rawSpec || typeof rawSpec !== "object" || !("slides" in rawSpec) || !Array.isArray((rawSpec as { slides: unknown }).slides)) {
    throw new Error("Invalid deck specification: slides array is required.");
  }
  const sourceObj = rawSpec as Record<string, unknown> & { slides: Record<string, unknown>[] };
  const sampleIndices = pickSampleIndices(sourceObj.slides, options.sampleSlides);
  const subsetSpec = {
    ...sourceObj,
    slides: sampleIndices.map((i) => sourceObj.slides[i]!),
  };
  const labels = ["方案 A", "方案 B", "方案 C", "方案 D"];

  const renderedDirections: {
    meta: StyleMockupDirection;
    slides: { index: number; title: string; layout: string; svg: string }[];
  }[] = [];

  if (options.templatePath) {
    const templateInfo = await inspectTemplate(options.templatePath);
    const { deck, theme, layoutReport } = planAnyDeck(subsetSpec, undefined, templateInfo.extractedTheme);
    const slides = await Promise.all(
      deck.slides.map(async (s, i) => ({
        index: i + 1,
        title: slideTitle(s, i),
        layout: slideLabel(s, layoutReport?.pages[i]),
        svg: await renderSlideToSvg(s, deck, theme, i + 1, deck.slides.length, options.baseDir),
      })),
    );
    renderedDirections.push({
      meta: {
        label: "企业模板适配",
        id: theme.id,
        name: theme.name,
        description: `提取自母版 ${templateInfo.master}（${templateInfo.layouts.length} 个版式）`,
        headFontFace: theme.headFontFace,
        bodyFontFace: theme.bodyFontFace,
        slideCount: slides.length,
        palette: [theme.surfaces.darkBg, theme.colors.accent1, theme.colors.accent2, theme.colors.accent3, theme.surfaces.cardBg],
      },
      slides,
    });
  } else {
    const requestedThemes =
      options.themes && options.themes.length > 0
        ? [...options.themes].slice(0, 4)
        : [...DEFAULT_MOCKUP_THEMES];

    for (const [dIdx, themeId] of requestedThemes.entries()) {
      const builtin = BUILTIN_THEMES.find((t) => t.id === themeId.trim().toLowerCase());
      if (!builtin) {
        throw new Error(
          `Unknown theme preset "${themeId}". Choose from: ${BUILTIN_THEMES.map((t) => t.id).join(", ")}.`,
        );
      }
      const { deck, theme, layoutReport } = planAnyDeck(subsetSpec, builtin.id);
      const slides = await Promise.all(
        deck.slides.map(async (s, i) => ({
          index: i + 1,
          title: slideTitle(s, i),
          layout: slideLabel(s, layoutReport?.pages[i]),
          svg: await renderSlideToSvg(s, deck, theme, i + 1, deck.slides.length, options.baseDir),
        })),
      );
      renderedDirections.push({
        meta: {
          label: labels[dIdx] ?? `方案 ${dIdx + 1}`,
          id: theme.id,
          name: theme.name,
          description: builtin.description,
          headFontFace: theme.headFontFace,
          bodyFontFace: theme.bodyFontFace,
          slideCount: slides.length,
          palette: [theme.surfaces.darkBg, theme.colors.accent1, theme.colors.accent2, theme.colors.accent3, theme.surfaces.cardBg],
        },
        slides,
      });
    }
  }

  const deckTitle = typeof sourceObj.title === "string" ? sourceObj.title : "PPT 视觉样张";
  const boardData = safeInlineJson(renderedDirections);
  const slideTabCount = Math.max(...renderedDirections.map((d) => d.slides.length), 1);

  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>${esc(deckTitle)} — 风格效果图样张对比</title>
<style>
  :root { --bg:#0b1120; --card:#151e32; --line:#27344f; --ink:#f8fafc; --muted:#94a3b8; --accent:#38bdf8; }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--bg); color:var(--ink); font-family:"Microsoft YaHei","PingFang SC",system-ui,sans-serif; min-height:100vh; }
  header { padding:18px 28px; border-bottom:1px solid var(--line); background:#0f172a; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:14px; }
  h1 { margin:0; font-size:18px; }
  .sub { font-size:13px; color:var(--muted); margin-top:4px; }
  .controls { display:flex; gap:8px; flex-wrap:wrap; }
  button { background:var(--card); color:var(--ink); border:1px solid var(--line); border-radius:8px; padding:7px 14px; font-size:13px; cursor:pointer; }
  button:hover { border-color:var(--accent); }
  button.active { background:#0284c7; border-color:#0284c7; color:#fff; }
  main { max-width:1480px; margin:0 auto; padding:24px; display:flex; flex-direction:column; gap:24px; }
  .dir-card { background:var(--card); border:1px solid var(--line); border-radius:16px; padding:20px; display:flex; flex-direction:column; gap:16px; }
  .dir-head { display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px; }
  .dir-title { display:flex; align-items:center; gap:10px; flex-wrap:wrap; }
  .tag { background:#0284c7; color:#fff; font-size:12px; font-weight:700; padding:3px 10px; border-radius:999px; }
  .code { font-family:ui-monospace,Consolas,monospace; font-size:12px; background:#0b1120; border:1px solid var(--line); padding:3px 9px; border-radius:6px; color:#7dd3fc; }
  .swatches { display:inline-flex; gap:5px; }
  .swatch { width:18px; height:18px; border-radius:5px; border:1px solid rgba(255,255,255,0.22); }
  .desc { font-size:13px; color:var(--muted); }
  .slides-row { display:grid; grid-template-columns:repeat(auto-fit,minmax(320px,1fr)); gap:16px; }
  .slide-tile { background:#0b1120; border:1px solid var(--line); border-radius:10px; padding:8px; cursor:zoom-in; transition:transform .15s,border-color .15s; }
  .slide-tile:hover { transform:translateY(-2px); border-color:var(--accent); }
  .slide-frame { border-radius:6px; overflow:hidden; }
  .slide-meta { display:flex; justify-content:space-between; font-size:12px; color:var(--muted); margin-top:7px; padding:0 2px; }
  .compare-bar { display:none; gap:8px; align-items:center; }
  .compare-grid { display:none; grid-template-columns:repeat(auto-fit,minmax(380px,1fr)); gap:18px; }
  body.mode-compare .by-direction { display:none; }
  body.mode-compare .compare-bar { display:flex; }
  body.mode-compare .compare-grid { display:grid; }
  .lightbox { position:fixed; inset:0; background:rgba(2,6,23,0.88); display:none; align-items:center; justify-content:center; padding:28px; z-index:99; }
  .lightbox.open { display:flex; }
  .lightbox-inner { width:min(1240px,94vw); background:#0f172a; border:1px solid var(--line); border-radius:14px; padding:16px; display:flex; flex-direction:column; gap:10px; }
  .lightbox-head { display:flex; justify-content:space-between; align-items:center; font-size:14px; }
</style>
</head>
<body>
<header>
  <div>
    <h1>${esc(deckTitle)} · 视觉风格效果图样张</h1>
    <div class="sub">先确认视觉气质、配色对比和信息密度，选定方案后再批量生成完整可编辑 .pptx（点击任意页面可放大细看）</div>
  </div>
  <div class="controls">
    <button id="btn-dir" class="active" type="button">按方案总览</button>
    <button id="btn-cmp" type="button">同页横向对比</button>
  </div>
</header>
<main>
  <div id="compare-bar" class="compare-bar"></div>
  <section id="by-direction" class="by-direction" style="display:flex;flex-direction:column;gap:22px;"></section>
  <section id="compare-grid" class="compare-grid"></section>
</main>
<div id="lightbox" class="lightbox">
  <div class="lightbox-inner">
    <div class="lightbox-head">
      <strong id="lb-title"></strong>
      <button id="lb-close" type="button">关闭 (Esc)</button>
    </div>
    <div id="lb-body" style="border-radius:8px;overflow:hidden;"></div>
  </div>
</div>
<script>
const DIRECTIONS = ${boardData};
const SLIDE_TABS = ${slideTabCount};
let activeSlide = 0;

function escHtml(s) {
  return String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
}

function swatchHtml(palette) {
  return '<span class="swatches">' + palette.map(c => '<span class="swatch" style="background:#' + escHtml(c) + '" title="#' + escHtml(c) + '"></span>').join("") + '</span>';
}

function openLightbox(title, svg) {
  document.getElementById("lb-title").textContent = title;
  document.getElementById("lb-body").innerHTML = svg;
  document.getElementById("lightbox").classList.add("open");
}

function renderByDirection() {
  const root = document.getElementById("by-direction");
  root.innerHTML = DIRECTIONS.map((d, di) => {
    const tiles = d.slides.map((s, si) =>
      '<div class="slide-tile" data-di="' + di + '" data-si="' + si + '"><div class="slide-frame">' + s.svg + '</div><div class="slide-meta"><span>' + s.index + '. ' + escHtml(s.title) + '</span><span>' + escHtml(s.layout) + '</span></div></div>'
    ).join("");
    return '<article class="dir-card">'
      + '<div class="dir-head"><div class="dir-title"><span class="tag">' + escHtml(d.meta.label) + '</span><strong>' + escHtml(d.meta.name) + '</strong><span class="code">' + escHtml(d.meta.id) + '</span>' + swatchHtml(d.meta.palette) + '</div><span class="desc">' + escHtml(d.meta.headFontFace) + ' / ' + escHtml(d.meta.bodyFontFace) + '</span></div>'
      + '<div class="desc">' + escHtml(d.meta.description) + '</div>'
      + '<div class="slides-row">' + tiles + '</div>'
      + '</article>';
  }).join("");
  root.querySelectorAll(".slide-tile").forEach(el => {
    el.addEventListener("click", () => {
      const d = DIRECTIONS[Number(el.dataset.di)];
      const s = d.slides[Number(el.dataset.si)];
      openLightbox(d.meta.label + " · " + d.meta.name + " — " + s.title, s.svg);
    });
  });
}

function renderCompare() {
  const bar = document.getElementById("compare-bar");
  bar.innerHTML = '<span style="font-size:13px;color:var(--muted);">对比页码：</span>' + Array.from({ length: SLIDE_TABS }, (_, i) => {
    const sampleTitle = DIRECTIONS[0]?.slides[i]?.title || ("样张 " + (i + 1));
    return '<button type="button" class="' + (i === activeSlide ? "active" : "") + '" data-tab="' + i + '">样张 ' + (i + 1) + '：' + escHtml(sampleTitle) + '</button>';
  }).join("");
  bar.querySelectorAll("button").forEach(btn => btn.addEventListener("click", () => {
    activeSlide = Number(btn.dataset.tab);
    renderCompare();
  }));
  const grid = document.getElementById("compare-grid");
  grid.innerHTML = DIRECTIONS.map((d, di) => {
    const s = d.slides[activeSlide] || d.slides[d.slides.length - 1];
    return '<div class="dir-card" style="padding:14px;"><div class="dir-head"><div class="dir-title"><span class="tag">' + escHtml(d.meta.label) + '</span><strong>' + escHtml(d.meta.name) + '</strong><span class="code">' + escHtml(d.meta.id) + '</span></div>' + swatchHtml(d.meta.palette) + '</div>'
      + '<div class="slide-tile" data-di="' + di + '"><div class="slide-frame">' + s.svg + '</div><div class="slide-meta"><span>' + escHtml(s.title) + '</span><span>' + escHtml(s.layout) + '</span></div></div></div>';
  }).join("");
  grid.querySelectorAll(".slide-tile").forEach(el => {
    el.addEventListener("click", () => {
      const d = DIRECTIONS[Number(el.dataset.di)];
      const s = d.slides[activeSlide] || d.slides[d.slides.length - 1];
      openLightbox(d.meta.label + " · " + d.meta.name + " — " + s.title, s.svg);
    });
  });
}

function setMode(m) {
  document.body.classList.toggle("mode-compare", m === "compare");
  document.getElementById("btn-dir").classList.toggle("active", m === "dir");
  document.getElementById("btn-cmp").classList.toggle("active", m === "compare");
  if (m === "compare") renderCompare();
}

document.getElementById("btn-dir").addEventListener("click", () => setMode("dir"));
document.getElementById("btn-cmp").addEventListener("click", () => setMode("compare"));
document.getElementById("lb-close").addEventListener("click", () => document.getElementById("lightbox").classList.remove("open"));
document.getElementById("lightbox").addEventListener("click", (e) => { if (e.target.id === "lightbox") e.currentTarget.classList.remove("open"); });
window.addEventListener("keydown", (e) => { if (e.key === "Escape") document.getElementById("lightbox").classList.remove("open"); });
renderByDirection();
</script>
</body>
</html>`;

  const resolvedOut = resolve(options.outPath);
  await mkdir(dirname(resolvedOut), { recursive: true });
  const buf = Buffer.from(html, "utf8");
  await writeFile(resolvedOut, buf);

  return {
    outputPath: resolvedOut,
    sampleSlides: sampleIndices.map((i) => i + 1),
    directions: renderedDirections.map((d) => d.meta),
    byteLength: buf.byteLength,
  };
}

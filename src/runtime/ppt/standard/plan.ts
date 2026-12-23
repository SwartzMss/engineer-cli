import type { DeckSpec, SlideSpec } from "../schema.js";
import { resolveTheme, type PptTheme } from "../themes.js";
import { Canvas, CapacityError } from "./fit.js";
import { palette, standardSchema, type StandardSlide } from "./schema.js";

type Collection = Extract<StandardSlide, { items: unknown[] }>;
const capacity = { agenda: 6, bullets: 5, "image-text": 4, cards: 4, timeline: 5, comparison: 2, metrics: 3 };
const number = (n: number) => String(n).padStart(2, "0");

function drawItems(c: Canvas, spec: Collection, start: number, count: number, theme: PptTheme, rows: boolean) {
  const id = spec.layout_id;
  const { dk1, accent1 } = theme.colors;
  const { cardBg, darkBg } = theme.surfaces;
  const image = id === "image-text";
  if (image) c.image({ x: 0.72, y: 1.65, w: 5.85, h: 5.1 }, spec.path, spec.alt ?? spec.title);
  const columns = rows ? 1 : count === 4 ? 2 : count;
  const width = (11.88 - (columns - 1) * 0.24) / columns;
  const height = (5.1 - (Math.ceil(count / columns) - 1) * 0.2) / Math.ceil(count / columns);
  if (id === "timeline") {
    c.rect({ x: 0.72, y: 1.65, w: 0.035, h: 5.1 }, accent1);
  }
  for (let i = 0; i < count; i++) {
    const index = start + i;
    const field = `items[${index}]`;
    const item = spec.items[index]!;
    const label = number(index + 1);
    const y = 1.65 + Math.floor(i / columns) * (height + 0.2);
    const x = 0.72 + (i % columns) * (width + 0.24);
    if (typeof item === "string") {
      const left = image ? 6.94 : x;
      c.rect({ x: left, y, w: 0.05, h: height }, accent1);
      c.text(field, label, { x: left + 0.2, y, w: 0.62, h: height }, 18, 15, accent1, true);
      c.text(field, item, { x: left + 0.95, y, w: 11.65 - left, h: height },
        id === "agenda" ? 22 : 19, 15, dk1, id === "agenda");
    } else if (rows) {
      c.rect({ x, y, w: width, h: height }, cardBg);
      if (id === "timeline") {
        c.rect({ x: x - 0.05, y: y + height / 2 - 0.07, w: 0.14, h: 0.14 }, accent1);
      }
      c.text(field, label, { x: x + 0.18, y, w: 0.6, h: height }, 18, 15, accent1, true);
      c.text(field + ".title", item.title, { x: x + 1, y, w: 3.1, h: height }, 19, 17, darkBg, true);
      c.text(field + ".body", item.body, { x: x + 4.4, y, w: 7.26, h: height }, 18, 15, dk1);
    } else {
      const compact = count === 4;
      const head = compact ? 0.78 : 1.45;
      c.rect({ x, y, w: width, h: height }, cardBg);
      c.rect({ x, y, w: width, h: 0.06 }, accent1);
      c.text(field + ".title", item.title,
        { x: x + 0.24, y: y + 0.12, w: width - 0.48, h: head },
        id === "metrics" ? 32 : 22, 17, darkBg, true);
      c.text(field + ".body", item.body,
        { x: x + 0.24, y: y + head + 0.2, w: width - 0.48, h: height - head - 0.32 },
        18, 15, dk1, false, "top");
    }
  }
}

function page(spec: Exclude<StandardSlide, { layout_id: "chart" }>, theme: PptTheme,
  start: number, count: number, rows: boolean) {
  const c = new Canvas();
  const dark = !("items" in spec);
  if (dark) {
    if (spec.layout_id === "section") {
      c.rect({ x: 0.52, y: 2.1, w: 0.07, h: spec.subtitle ? 3.5 : 1.7 }, theme.colors.accent3);
    } else {
      c.rect({ x: 0.87, y: spec.layout_id === "cover" ? 1.74 : 5.98, w: 1.28, h: 0.08 }, theme.colors.accent3);
    }
    c.text("title", spec.title, { x: 0.85, y: 1.97, w: 11.6, h: 2 }, 40, 32, theme.colors.lt1, true);
    if (spec.subtitle) c.text("subtitle", spec.subtitle,
      { x: 0.87, y: 4.14, w: 11.5, h: 1.58 }, 22, 16, theme.surfaces.darkMutedText);
  } else {
    c.text("title", spec.title, { x: 0.72, y: 0.3, w: 11.88, h: 0.92 }, 30, 24, theme.colors.dk1, true);
    c.rect({ x: 0.72, y: 1.3, w: 0.94, h: 0.06 }, theme.colors.accent1);
    drawItems(c, spec, start, count, theme, rows);
  }
  const slide: SlideSpec = {
    type: "custom", background: dark ? "dark" : "light", elements: c.elements,
    notes: start === 0 ? spec.notes : undefined,
  };
  return { slide, reductions: c.reductions };
}

export interface LayoutReport {
  slidesSplit: number;
  fontReduced: number;
  pages: { source: number; layout: string; itemCount: number }[];
}

function invalid(reason: string): never {
  throw new Error("Invalid deck specification: " + reason);
}

export function planStandard(raw: unknown, override: unknown) {
  const parsed = standardSchema.safeParse(raw);
  if (!parsed.success) invalid(parsed.error.issues.slice(0, 5)
    .map(e => e.path.join(".") + ": " + e.message).join("; "));
  const input = parsed.data;
  const selected = palette.safeParse(override ?? input.theme ?? "midnight-executive");
  if (!selected.success) invalid("Use a standard palette: " + palette.options.join(", "));
  const theme = { ...resolveTheme(selected.data), bodyFontFace: "Microsoft YaHei", headFontFace: "Microsoft YaHei" };
  const slides: SlideSpec[] = [];
  const report: LayoutReport = { slidesSplit: 0, fontReduced: 0, pages: [] };
  for (const [index, spec] of input.slides.entries()) {
    const source = index + 1;
    const id = spec.layout_id;
    if (slides.length >= 200) invalid("Exceeded 200 output pages. Split this deck.");
    if (id === "chart") {
      slides.push({ type: "chart", title: spec.title, chartType: spec.chartType,
        categories: spec.categories, series: spec.series, showLegend: true, showValues: false, notes: spec.notes });
      report.pages.push({ source, layout: id, itemCount: spec.categories.length });
      continue;
    }
    const total = "items" in spec ? spec.items.length : 0;
    let start = 0;
    do {
      if (slides.length >= 200) invalid("Exceeded 200 output pages. Split this deck.");
      let count = "items" in spec ? Math.min(capacity[spec.layout_id], total - start) : 0;
      let rows = id === "agenda" || id === "bullets" || id === "image-text" || id === "timeline";
      // Retry an entire page in isolation. Commit only the chosen candidate.
      for (;;) {
        try {
          const result = page(spec, theme, start, count, rows);
          slides.push(result.slide);
          report.fontReduced += result.reductions;
          const layout = count ? `${id}-${rows ? "rows" : "grid"}-${count}` : id;
          report.pages.push({ source, layout, itemCount: count });
          if (start) report.slidesSplit++;
          start += count;
          break;
        } catch (error) {
          if (!(error instanceof CapacityError)) throw error;
          if (id === "cards" && !rows && count > 1) {
            rows = true;
          } else if (count > 1 && id !== "comparison") {
            count--;
            rows = id !== "cards" && id !== "metrics";
          } else {
            invalid(`slides.${index}.${error.message}`);
          }
        }
      }
    } while (start < total);
  }
  const deck: DeckSpec = { title: input.title, layout: "wide", slides };
  return { deck, theme, report };
}

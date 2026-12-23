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
  const { cardBg, darkBg, cardBorder } = theme.surfaces;
  const image = id === "image-text";
  if (image) c.image({ x: 0.72, y: 1.65, w: 5.85, h: 5.1 }, spec.path, spec.alt ?? spec.title);
  const columns = rows ? 1 : count === 4 ? 2 : count;
  const width = (11.88 - (columns - 1) * 0.24) / columns;
  const height = (5.1 - (Math.ceil(count / columns) - 1) * 0.2) / Math.ceil(count / columns);
  if (id === "timeline" && count > 1) {
    c.rect({ x: 0.89, y: 1.65 + height / 2, w: 0.03, h: 5.1 - height }, accent1);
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
      if (i) c.rect({ x: left, y: y - 0.1, w: 12.6 - left, h: 0.015 }, cardBorder);
      c.text(field, label, { x: left, y, w: 0.85, h: height },
        id === "agenda" ? 26 : 19, 15, accent1, true);
      c.text(field, item, { x: left + 0.95, y, w: 11.65 - left, h: height },
        id === "agenda" ? 22 : 19, 15, dk1, id === "agenda");
    } else if (rows) {
      if (id === "timeline") {
        c.rect({ x: x + 0.09, y: y + height / 2 - 0.095, w: 0.19, h: 0.19 }, accent1);
        c.rect({ x: x + 0.72, y, w: width - 0.72, h: height }, cardBg);
      } else {
        c.rect({ x, y, w: width, h: height }, cardBg);
        c.text(field, label, { x: x + 0.18, y, w: 0.6, h: height }, 18, 15, accent1, true);
      }
      c.text(field + ".title", item.title, { x: x + 1, y, w: 3.1, h: height }, 19, 17, darkBg, true);
      c.text(field + ".body", item.body, { x: x + 4.4, y, w: 7.26, h: height }, 18, 15, dk1);
    } else {
      const compact = count === 4;
      const head = compact ? 0.78 : 1.45;
      const contrast = id === "comparison" && i === 1;
      if (id === "metrics") {
        if (i) c.rect({ x: x - 0.12, y, w: 0.02, h: height }, cardBorder);
      } else {
        c.rect({ x, y, w: width, h: height }, cardBg);
        if (contrast) c.rect({ x, y, w: width, h: head + 0.12 }, darkBg);
        else c.rect({ x, y, w: 0.06, h: head + 0.12 }, accent1);
      }
      c.text(field + ".title", item.title,
        { x: x + 0.24, y: y + 0.12, w: width - 0.48, h: head },
        id === "metrics" ? 40 : 22, 17, contrast ? theme.colors.lt1 : darkBg, true);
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
    if (spec.layout_id === "cover") {
      c.rect({ x: 0.85, y: 1.76, w: 11.6, h: 0.025 }, theme.colors.accent3);
      c.rect({ x: 0.85, y: 1.72, w: 1.22, h: 0.1 }, theme.surfaces.darkMutedText);
    } else if (spec.layout_id === "section") {
      c.rect({ x: 0.52, y: 2.1, w: 0.07, h: spec.subtitle ? 3.5 : 1.7 }, theme.colors.accent3);
    } else {
      c.rect({ x: 0.87, y: 5.98, w: 1.28, h: 0.08 }, theme.colors.accent3);
    }
    c.text("title", spec.title, { x: 0.85, y: 1.97, w: 11.6, h: 2 }, 40, 32, theme.colors.lt1, true);
    if (spec.subtitle) c.text("subtitle", spec.subtitle,
      { x: 0.87, y: 3.98, w: 11.5, h: 1.58 }, 22, 16, theme.surfaces.darkMutedText, false, "top");
  } else {
    c.text("title", spec.title, { x: 0.72, y: 0.3, w: 11.88, h: 0.92 }, 30, 24, theme.colors.dk1, true);
    c.rect({ x: 0.72, y: 1.3, w: 11.88, h: 0.02 }, theme.surfaces.cardBorder);
    c.rect({ x: 0.72, y: 1.28, w: 0.94, h: 0.06 }, theme.colors.accent1);
    drawItems(c, spec, start, count, theme, rows);
  }
  if (theme.id === "template") {
    for (const el of c.elements) {
      if (el.kind === "text" && el.bold) el.fontFace = theme.headFontFace;
    }
  }
  const slide: SlideSpec = {
    type: "custom", background: dark ? "dark" : "light", elements: c.elements,
    notes: start === 0 ? spec.notes : undefined,
  };
  return { slide, reductions: c.alignFonts() };
}

type Page = ReturnType<typeof page> & { count: number; rows: boolean };
type Plan = { pages: Page[]; squares: number; reductions: number };

// At most 60 items and 6 possible breaks per start. Minimize page count,
// then variance in item counts, then font reductions. Try larger pages first
// for deterministic ties. An infeasible suffix must not reject other breaks.
function paginate(spec: Collection, theme: PptTheme, index: number): Page[] {
  const id = spec.layout_id;
  const total = spec.items.length;
  const best = new Map<number, Plan>();
  best.set(total, { pages: [], squares: 0, reductions: 0 });
  let reason = "No feasible page layout.";
  const minimum = id === "comparison" ? 2 : 1;
  for (let start = total - minimum; start >= 0; start--) {
    for (let count = Math.min(capacity[id], total - start); count >= minimum; count--) {
      const tail = best.get(start + count);
      if (!tail) continue;
      const current = best.get(start);
      const length = tail.pages.length + 1;
      const squares = tail.squares + count * count;
      if (current && (length > current.pages.length ||
          (length === current.pages.length && squares > current.squares))) continue;

      const variants = id === "cards" && count > 1 ? [false, true] :
        [id !== "cards" && id !== "metrics" && id !== "comparison"];
      for (const rows of variants) {
        try {
          const candidate = page(spec, theme, start, count, rows);
          const reductions = candidate.reductions + tail.reductions;
          if (!current || length < current.pages.length || squares < current.squares ||
              reductions < current.reductions) {
            best.set(start, { pages: [{ ...candidate, count, rows }, ...tail.pages], squares, reductions });
          }
          break;
        } catch (error) {
          if (!(error instanceof CapacityError)) throw error;
          reason = error.message;
        }
      }
    }
  }
  return best.get(0)?.pages ?? invalid(`slides.${index}.${reason}`);
}

export interface LayoutReport {
  slidesSplit: number;
  fontReduced: number;
  pages: { source: number; layout: string; itemCount: number }[];
}

function invalid(reason: string): never {
  throw new Error("Invalid deck specification: " + reason);
}

export function planStandard(raw: unknown, override: unknown, brand?: PptTheme) {
  const parsed = standardSchema.safeParse(raw);
  if (!parsed.success) invalid(parsed.error.issues.slice(0, 5)
    .map(e => e.path.join(".") + ": " + e.message).join("; "));
  const input = parsed.data;
  const selected = palette.safeParse(override ?? input.theme ?? "midnight-executive");
  if (!selected.success) invalid("Use a standard palette: " + palette.options.join(", "));
  const theme = brand ?? { ...resolveTheme(selected.data), bodyFontFace: "Microsoft YaHei", headFontFace: "Microsoft YaHei" };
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
    if (!("items" in spec)) {
      try {
        const result = page(spec, theme, 0, 0, false);
        slides.push(result.slide);
        report.fontReduced += result.reductions;
        report.pages.push({ source, layout: id, itemCount: 0 });
      } catch (error) {
        if (!(error instanceof CapacityError)) throw error;
        invalid(`slides.${index}.${error.message}`);
      }
      continue;
    }
    const pages = paginate(spec, theme, index);
    if (slides.length + pages.length > 200) invalid("Exceeded 200 output pages. Split this deck.");
    report.slidesSplit += pages.length - 1;
    for (const { slide, reductions, count, rows } of pages) {
      slides.push(slide);
      report.fontReduced += reductions;
      const layout = `${id}-${rows ? "rows" : "grid"}-${count}`;
      report.pages.push({ source, layout, itemCount: count });
    }
  }
  const deck: DeckSpec = { title: input.title, layout: "wide", slides, showSlideNumbers: !brand };
  return { deck, theme, report };
}

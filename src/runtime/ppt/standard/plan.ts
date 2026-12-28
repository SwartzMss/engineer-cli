import type { DeckSpec, SlideSpec } from "../schema.js";
import { resolveTheme, type PptTheme } from "../themes.js";
import { Canvas, CapacityError } from "./fit.js";
import { palette, standardSchema, type RichListEntry, type StandardDeck, type StandardSlide } from "./schema.js";

type Collection = Extract<
  StandardSlide,
  { layout_id: "agenda" | "bullets" | "image-text" | "comparison" | "cards" | "timeline" | "metrics" }
>;
const capacity: Record<Collection["layout_id"], number> = {
  agenda: 6,
  bullets: 5,
  "image-text": 4,
  cards: 4,
  timeline: 5,
  comparison: 2,
  metrics: 3,
};
const TABLE_ROWS_PER_PAGE = 7;
const number = (n: number) => String(n).padStart(2, "0");

function hasCjk(value: unknown): boolean {
  if (typeof value === "string") return /[\u3400-\u9FFF\uF900-\uFAFF]/.test(value);
  if (Array.isArray(value)) return value.some(hasCjk);
  if (value && typeof value === "object") return Object.values(value).some(hasCjk);
  return false;
}

function addContentHeader(
  c: Canvas,
  spec: { title: string; subtitle?: string | undefined; source?: string | undefined },
  theme: PptTheme,
  part?: { current: number; total: number },
) {
  const titleW = part ? 11.12 : 11.88;
  c.text("title", spec.title, { x: 0.72, y: 0.3, w: titleW, h: 0.92 }, 30, 24, theme.colors.dk1, true);
  if (part) {
    c.text(
      "continuation",
      `${part.current} / ${part.total}`,
      { x: 11.9, y: 0.42, w: 0.7, h: 0.42 },
      13,
      11,
      theme.surfaces.mutedText,
      true,
      "middle",
      "right",
    );
  }
  if (spec.subtitle) {
    c.text("subtitle", spec.subtitle, { x: 0.72, y: 1.24, w: 11.88, h: 0.34 }, 14, 12, theme.surfaces.mutedText, false, "top");
  }
  if (spec.source) {
    c.caption(spec.source, { x: 0.72, y: 6.78, w: 10.2, h: 0.24 }, theme.surfaces.mutedText, "left", 10);
  }
}

function drawRichListEntry(
  c: Canvas,
  entry: RichListEntry,
  field: string,
  label: string,
  left: number,
  right: number,
  y: number,
  height: number,
  isAgenda: boolean,
  theme: PptTheme,
) {
  const { dk1, accent1, lt1 } = theme.colors;
  const { cardBg, cardBorder, mutedText } = theme.surfaces;
  const totalW = right - left;

  if (isAgenda) {
    c.card({ x: left, y, w: totalW, h: height }, cardBg, cardBorder, 0.08);
    const pillSize = Math.min(0.56, height - 0.14);
    const pillY = y + (height - pillSize) / 2;
    c.pill({ x: left + 0.18, y: pillY, w: 0.66, h: pillSize }, accent1, 0.22);
    c.text(field + ".num", label, { x: left + 0.18, y: pillY, w: 0.66, h: pillSize }, 17, 14, lt1, true, "middle", "center");
    if (typeof entry === "string") {
      c.text(field, entry, { x: left + 1.02, y, w: totalW - 1.2, h: height }, 20, 15, dk1, true);
    } else {
      c.text(field + ".heading", entry.heading, { x: left + 1.02, y: y + 0.08, w: 3.1, h: height - 0.16 }, 18, 15, dk1, true);
      c.text(field + ".detail", entry.detail, { x: left + 4.24, y: y + 0.08, w: totalW - 4.42, h: height - 0.16 }, 16, 13, mutedText);
    }
    return;
  }

  // Clean editorial bullet rows (distinct from agenda cards, no heavy containers)
  c.text(field + ".num", label, { x: left, y, w: 0.62, h: height }, 16, 14, accent1, true);
  if (typeof entry === "string") {
    c.text(field, entry, { x: left + 0.72, y, w: totalW - 0.72, h: height }, 19, 15, dk1, false);
  } else {
    const headH = Math.min(0.38, height * 0.42);
    c.text(field + ".heading", entry.heading, { x: left + 0.72, y: y + 0.06, w: totalW - 0.72, h: headH }, 17, 14, dk1, true, "top");
    c.text(field + ".detail", entry.detail, { x: left + 0.72, y: y + headH + 0.1, w: totalW - 0.72, h: height - headH - 0.16 }, 15, 13, mutedText, false, "top");
  }
}

function drawItems(c: Canvas, spec: Collection, start: number, count: number, theme: PptTheme, rows: boolean) {
  const id = spec.layout_id;
  const { dk1, accent1, accent2, lt1 } = theme.colors;
  const { cardBg, darkBg, cardBorder, mutedText, darkMutedText } = theme.surfaces;
  const isImageText = id === "image-text";
  const imgRight = isImageText && spec.position === "right";
  if (isImageText) {
    const imgX = imgRight ? 6.75 : 0.72;
    c.image({ x: imgX, y: 1.65, w: 5.85, h: 5.1 }, spec.path, spec.alt ?? spec.title);
  }

  const columns = rows ? 1 : count === 4 ? 2 : count;
  const width = (11.88 - (columns - 1) * 0.24) / columns;
  const height = (5.1 - (Math.ceil(count / columns) - 1) * 0.2) / Math.ceil(count / columns);

  if (id === "timeline" && count > 1) {
    c.rect({ x: 0.98, y: 1.65 + height / 2, w: 0.025, h: 5.1 - height }, cardBorder);
  }

  for (let i = 0; i < count; i++) {
    const index = start + i;
    const field = `items[${index}]`;
    const item = spec.items[index]!;
    const label = number(index + 1);
    const y = 1.65 + Math.floor(i / columns) * (height + 0.2);
    const x = 0.72 + (i % columns) * (width + 0.24);

    if (id === "agenda" || id === "bullets" || id === "image-text") {
      const entry = item as RichListEntry;
      const left = isImageText ? (imgRight ? 0.72 : 6.94) : 0.72;
      const right = isImageText ? (imgRight ? 6.38 : 12.6) : 12.6;
      if (id !== "agenda" && i > 0) {
        c.rect({ x: left, y: y - 0.1, w: right - left, h: 0.012 }, cardBorder);
      }
      drawRichListEntry(c, entry, field, label, left, right, y, height, id === "agenda", theme);
      continue;
    }

    if (id === "comparison") {
      const comp = item as Extract<StandardSlide, { layout_id: "comparison" }>["items"][number];
      const contrast = i === 1;
      const fill = contrast ? darkBg : cardBg;
      const border = contrast ? darkBg : cardBorder;
      const titleColor = contrast ? lt1 : accent1;
      const bodyColor = contrast ? darkMutedText : dk1;
      c.card({ x, y, w: width, h: height }, fill, border, 0.08);
      c.text(field + ".title", comp.title, { x: x + 0.28, y: y + 0.22, w: width - 0.56, h: 0.62 }, 22, 17, titleColor, true);
      c.rect({ x: x + 0.28, y: y + 0.9, w: width - 0.56, h: 0.015 }, contrast ? accent2 : cardBorder);
      if ("body" in comp) {
        c.text(field + ".body", comp.body, { x: x + 0.28, y: y + 1.06, w: width - 0.56, h: height - 1.28 }, 18, 15, bodyColor, false, "top");
      } else {
        const listTop = y + 1.06;
        const availH = height - 1.28;
        const rowGap = 0.12;
        const rowH = (availH - rowGap * (comp.items.length - 1)) / comp.items.length;
        comp.items.forEach((line, k) => {
          const ly = listTop + k * (rowH + rowGap);
          c.circle({ x: x + 0.3, y: ly + Math.min(0.14, rowH / 2 - 0.04), w: 0.09, h: 0.09 }, contrast ? accent2 : accent1);
          c.text(
            `${field}.items[${k}]`,
            line,
            { x: x + 0.48, y: ly, w: width - 0.76, h: rowH },
            16,
            13,
            contrast ? lt1 : dk1,
            false,
            "top",
          );
        });
      }
      continue;
    }

    if (id === "metrics") {
      const m = item as Extract<StandardSlide, { layout_id: "metrics" }>["items"][number];
      const spotlight = m.accent === true;
      c.card({ x, y, w: width, h: height }, spotlight ? darkBg : cardBg, spotlight ? darkBg : cardBorder, 0.08);
      c.text(
        field + ".title",
        m.title,
        { x: x + 0.28, y: y + 0.36, w: width - 0.56, h: 1.4 },
        40,
        24,
        spotlight ? lt1 : accent1,
        true,
      );
      if (m.detail) {
        c.text(
          field + ".body",
          m.body,
          { x: x + 0.28, y: y + 1.9, w: width - 0.56, h: 0.72 },
          19,
          15,
          spotlight ? lt1 : dk1,
          true,
          "top",
        );
        c.text(
          field + ".detail",
          m.detail,
          { x: x + 0.28, y: y + 2.74, w: width - 0.56, h: height - 3.0 },
          15,
          13,
          spotlight ? darkMutedText : mutedText,
          false,
          "top",
        );
      } else {
        c.text(
          field + ".body",
          m.body,
          { x: x + 0.28, y: y + 1.92, w: width - 0.56, h: height - 2.18 },
          18,
          15,
          spotlight ? darkMutedText : dk1,
          false,
          "top",
        );
      }
      continue;
    }

    if (id === "timeline") {
      const step = item as Extract<StandardSlide, { layout_id: "timeline" }>["items"][number];
      const badgeSize = Math.min(0.5, height - 0.12);
      const badgeY = y + (height - badgeSize) / 2;
      c.pill({ x: x + 0.02, y: badgeY, w: 0.52, h: badgeSize }, accent1, 0.3);
      c.text(field + ".step", step.date ?? label, { x: x + 0.02, y: badgeY, w: 0.52, h: badgeSize }, 13, 10, lt1, true, "middle", "center");
      c.card({ x: x + 0.76, y, w: width - 0.76, h: height }, cardBg, cardBorder, 0.07);
      c.text(field + ".title", step.title, { x: x + 1.02, y, w: 3.06, h: height }, 19, 16, darkBg, true);
      c.text(field + ".body", step.body, { x: x + 4.32, y, w: 7.34, h: height }, 18, 15, dk1);
      continue;
    }

    // cards (grid or rows)
    const card = item as Extract<StandardSlide, { layout_id: "cards" }>["items"][number];
    if (rows) {
      c.card({ x, y, w: width, h: height }, cardBg, cardBorder, 0.07);
      c.text(field + ".num", card.stat ?? label, { x: x + 0.18, y, w: 0.72, h: height }, 18, 14, accent1, true);
      c.text(field + ".title", card.title, { x: x + 1.02, y, w: 3.1, h: height }, 19, 17, accent1, true);
      c.text(field + ".body", card.body, { x: x + 4.4, y, w: 7.26, h: height }, 18, 15, dk1);
    } else {
      const compact = count === 4;
      const head = compact ? 0.78 : 1.45;
      c.card({ x, y, w: width, h: height }, cardBg, cardBorder, 0.08);
      if (card.badge || card.stat) {
        const metaTop = y + 0.14;
        const metaH = 0.3;
        const titleTop = metaTop + metaH + 0.06;
        const titleH = Math.max(0.42, head - 0.34);
        c.text(
          field + ".badge",
          card.stat ? (card.badge ? `${card.badge} · ${card.stat}` : card.stat) : card.badge!,
          { x: x + 0.24, y: metaTop, w: width - 0.48, h: metaH },
          13,
          11,
          accent2,
          true,
          "middle",
        );
        c.text(field + ".title", card.title, { x: x + 0.24, y: titleTop, w: width - 0.48, h: titleH }, 22, 16, accent1, true);
      } else {
        c.text(field + ".title", card.title, { x: x + 0.24, y: y + 0.12, w: width - 0.48, h: head }, 22, 17, accent1, true);
      }
      c.text(
        field + ".body",
        card.body,
        { x: x + 0.24, y: y + head + 0.2, w: width - 0.48, h: height - head - 0.32 },
        18,
        15,
        dk1,
        false,
        "top",
      );
    }
  }
}

function drawLayersPage(
  spec: Extract<StandardSlide, { layout_id: "layers" }>,
  theme: PptTheme,
) {
  const c = new Canvas();
  addContentHeader(c, spec, theme);
  const { dk1, accent1, accent2, accent3, lt1 } = theme.colors;
  const { cardBg, cardBorder, darkBg } = theme.surfaces;
  const count = spec.items.length;
  const gap = 0.18;
  const tierH = (5.1 - gap * (count - 1)) / count;
  const labelW = 2.65;
  const contentX = 0.72 + labelW + 0.22;
  const contentW = 11.88 - labelW - 0.22;
  const tierColors = [accent1, accent2, darkBg, accent3, accent1];

  spec.items.forEach((layer, idx) => {
    const y = 1.65 + idx * (tierH + gap);
    const tierFill = tierColors[idx % tierColors.length]!;
    c.card({ x: 0.72, y, w: labelW, h: tierH }, tierFill, tierFill, 0.08);
    c.text(`items[${idx}].title`, layer.title, { x: 0.9, y, w: labelW - 0.36, h: tierH }, 18, 14, lt1, true, "middle", "center");

    c.card({ x: contentX, y, w: contentW, h: tierH }, cardBg, cardBorder, 0.08);
    if (layer.modules && layer.modules.length > 0) {
      const mGap = 0.16;
      const innerPad = 0.18;
      const innerW = contentW - innerPad * 2;
      const modW = (innerW - mGap * (layer.modules.length - 1)) / layer.modules.length;
      const modH = Math.max(0.45, tierH - innerPad * 2);
      layer.modules.forEach((mod, j) => {
        const mx = contentX + innerPad + j * (modW + mGap);
        c.card({ x: mx, y: y + innerPad, w: modW, h: modH }, theme.surfaces.lightBg, cardBorder, 0.08);
        c.text(`items[${idx}].modules[${j}]`, mod, { x: mx + 0.1, y: y + innerPad, w: modW - 0.2, h: modH }, 15, 12, dk1, true, "middle", "center");
      });
    } else if (layer.body) {
      c.text(`items[${idx}].body`, layer.body, { x: contentX + 0.26, y, w: contentW - 0.52, h: tierH }, 17, 14, dk1, false, "middle");
    }
  });

  if (theme.id === "template") {
    for (const el of c.elements) {
      if (el.kind === "text" && el.bold) el.fontFace = theme.headFontFace;
    }
  }
  const slide: SlideSpec = { type: "custom", background: "light", elements: c.elements, notes: spec.notes };
  return { slide, reductions: c.alignFonts() };
}

function drawMatrixPage(
  spec: Extract<StandardSlide, { layout_id: "matrix" }>,
  theme: PptTheme,
) {
  const c = new Canvas();
  addContentHeader(c, spec, theme);
  const { dk1, accent1, accent2 } = theme.colors;
  const { cardBg, cardBorder, mutedText } = theme.surfaces;
  const axisLeft = spec.yAxis ? 0.52 : 0;
  const axisBottom = spec.xAxis ? 0.36 : 0;
  const gridX = 0.72 + axisLeft;
  const gridW = 11.88 - axisLeft;
  const gridY = 1.65;
  const gridH = 5.1 - axisBottom;
  const gapX = 0.26;
  const gapY = 0.24;
  const cellW = (gridW - gapX) / 2;
  const cellH = (gridH - gapY) / 2;

  // Clean subtle crosshair axes between the 4 quadrants
  c.rect({ x: gridX + cellW + gapX / 2 - 0.01, y: gridY, w: 0.02, h: gridH }, cardBorder);
  c.rect({ x: gridX, y: gridY + cellH + gapY / 2 - 0.01, w: gridW, h: 0.02 }, cardBorder);

  if (spec.yAxis) {
    c.text("yAxis", spec.yAxis, { x: 0.62, y: gridY, w: 0.54, h: gridH }, 12, 10, mutedText, true, "middle", "center");
  }
  if (spec.xAxis) {
    c.text("xAxis", spec.xAxis, { x: gridX, y: gridY + gridH + 0.06, w: gridW, h: 0.3 }, 12, 10, mutedText, true, "middle", "center");
  }

  spec.items.forEach((cell, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const x = gridX + col * (cellW + gapX);
    const y = gridY + row * (cellH + gapY);
    c.card({ x, y, w: cellW, h: cellH }, cardBg, cardBorder, 0.08);
    let cy = y + 0.16;
    if (cell.badge) {
      c.text(`items[${idx}].badge`, cell.badge, { x: x + 0.24, y: cy, w: cellW - 0.48, h: 0.26 }, 12, 10, accent2, true);
      cy += 0.3;
    }
    const titleH = 0.48;
    c.text(`items[${idx}].title`, cell.title, { x: x + 0.24, y: cy, w: cellW - 0.48, h: titleH }, 19, 15, accent1, true);
    cy += titleH + 0.08;
    c.text(`items[${idx}].body`, cell.body, { x: x + 0.24, y: cy, w: cellW - 0.48, h: y + cellH - cy - 0.16 }, 16, 13, dk1, false, "top");
  });

  if (theme.id === "template") {
    for (const el of c.elements) {
      if (el.kind === "text" && el.bold) el.fontFace = theme.headFontFace;
    }
  }
  const slide: SlideSpec = { type: "custom", background: "light", elements: c.elements, notes: spec.notes };
  return { slide, reductions: c.alignFonts() };
}

function page(
  spec: Extract<StandardSlide, { layout_id: "cover" | "section" | "closing" }> | Collection,
  theme: PptTheme,
  start: number,
  count: number,
  rows: boolean,
  part?: { current: number; total: number },
) {
  const c = new Canvas();
  const dark = !("items" in spec);
  if (dark) {
    const hero = spec as Extract<StandardSlide, { layout_id: "cover" | "section" | "closing" }>;
    let titleY = hero.layout_id === "section" ? 2.15 : 1.9;
    if (hero.tag) {
      c.text("tag", hero.tag.toUpperCase(), { x: 0.85, y: titleY - 0.56, w: 11.6, h: 0.38 }, 14, 12, theme.surfaces.darkMutedText, true);
    }
    c.text("title", hero.title, { x: 0.85, y: titleY, w: 11.6, h: 1.95 }, 40, 32, theme.colors.lt1, true);
    if (hero.subtitle) {
      c.text("subtitle", hero.subtitle, { x: 0.87, y: titleY + 2.04, w: 11.5, h: 1.5 }, 22, 16, theme.surfaces.darkMutedText, false, "top");
    }
    if (hero.meta) {
      c.rect({ x: 0.85, y: 6.18, w: 11.6, h: 0.012 }, theme.colors.accent3);
      c.text("meta", hero.meta, { x: 0.85, y: 6.32, w: 11.6, h: 0.42 }, 14, 12, theme.surfaces.darkMutedText, false);
    }
  } else {
    addContentHeader(c, spec, theme, part);
    drawItems(c, spec, start, count, theme, rows);
  }
  if (theme.id === "template") {
    for (const el of c.elements) {
      if (el.kind === "text" && el.bold) el.fontFace = theme.headFontFace;
    }
  }
  const slide: SlideSpec = {
    type: "custom",
    background: dark ? "dark" : "light",
    elements: c.elements,
    notes: start === 0 ? spec.notes : undefined,
  };
  return { slide, reductions: c.alignFonts() };
}

type Page = { slide: SlideSpec; reductions: number; count: number; rows: boolean; start: number };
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
            best.set(start, { pages: [{ ...candidate, count, rows, start }, ...tail.pages], squares, reductions });
          }
          break;
        } catch (error) {
          if (!(error instanceof CapacityError)) throw error;
          reason = error.message;
        }
      }
    }
  }
  const chosen = best.get(0)?.pages ?? invalid(`slides.${index}.${reason}`);
  if (chosen.length <= 1) return chosen;
  // Re-render split pages with subtle continuation counters (e.g. "1 / 2")
  return chosen.map((p, idx) => {
    const rendered = page(spec, theme, p.start, p.count, p.rows, { current: idx + 1, total: chosen.length });
    return { ...rendered, count: p.count, rows: p.rows, start: p.start };
  });
}

function paginateTable(
  spec: Extract<StandardSlide, { layout_id: "table" }>,
  inputIndex: number,
) {
  const totalRows = spec.rows.length;
  const pageCount = Math.max(1, Math.ceil(totalRows / TABLE_ROWS_PER_PAGE));
  const baseSize = Math.floor(totalRows / pageCount);
  const remainder = totalRows % pageCount;
  const pages: { slide: SlideSpec; rowCount: number }[] = [];
  let offset = 0;
  for (let p = 0; p < pageCount; p++) {
    const take = baseSize + (p < remainder ? 1 : 0);
    const slice = spec.rows.slice(offset, offset + take);
    offset += take;
    const title = pageCount > 1 ? `${spec.title} (${p + 1}/${pageCount})` : spec.title;
    pages.push({
      rowCount: take,
      slide: {
        type: "table",
        title,
        subtitle: spec.subtitle,
        headers: spec.headers,
        rows: slice,
        columnWidths: spec.columnWidths,
        caption: spec.source,
        notes: p === 0 ? spec.notes : undefined,
      },
    });
  }
  void inputIndex;
  return pages;
}

export interface LayoutReport {
  slidesSplit: number;
  fontReduced: number;
  pages: { source: number; layout: string; itemCount: number }[];
}

function invalid(reason: string): never {
  throw new Error("Invalid deck specification: " + reason);
}

export function planStandard(raw: unknown, override?: unknown, brand?: PptTheme) {
  const parsed = standardSchema.safeParse(raw);
  if (!parsed.success) invalid(parsed.error.issues.slice(0, 5)
    .map(e => e.path.join(".") + ": " + e.message).join("; "));
  const input: StandardDeck = parsed.data;
  const selected = palette.safeParse(override ?? input.theme ?? "midnight-executive");
  if (!selected.success) invalid("Use a standard palette: " + palette.options.join(", "));
  const baseTheme = resolveTheme(selected.data);
  const cjk = hasCjk(input);
  const theme: PptTheme = brand ?? (cjk
    ? { ...baseTheme, bodyFontFace: "Microsoft YaHei", headFontFace: "Microsoft YaHei" }
    : baseTheme);

  const slides: SlideSpec[] = [];
  const report: LayoutReport = { slidesSplit: 0, fontReduced: 0, pages: [] };

  for (const [index, spec] of input.slides.entries()) {
    const source = index + 1;
    if (slides.length >= 200) invalid("Exceeded 200 output pages. Split this deck.");

    if (spec.layout_id === "chart") {
      const showValuesDefault =
        spec.chartType === "pie" || spec.chartType === "doughnut"
          ? false
          : spec.series.length <= 2 && spec.categories.length <= 6;
      slides.push({
        type: "chart",
        title: spec.title,
        subtitle: spec.subtitle,
        chartType: spec.chartType,
        barGrouping: spec.barGrouping,
        categories: spec.categories,
        series: spec.series,
        showLegend: spec.series.length > 1 || spec.chartType === "pie" || spec.chartType === "doughnut",
        showValues: spec.showValues ?? showValuesDefault,
        caption: spec.source,
        commentary: spec.commentary ? { heading: "核心解读", items: spec.commentary } : undefined,
        notes: spec.notes,
      });
      report.pages.push({ source, layout: spec.layout_id, itemCount: spec.categories.length });
      continue;
    }

    if (spec.layout_id === "table") {
      const pages = paginateTable(spec, index);
      if (slides.length + pages.length > 200) invalid("Exceeded 200 output pages. Split this deck.");
      report.slidesSplit += pages.length - 1;
      for (const { slide, rowCount } of pages) {
        slides.push(slide);
        report.pages.push({ source, layout: `table-${rowCount}`, itemCount: rowCount });
      }
      continue;
    }

    if (spec.layout_id === "layers") {
      try {
        const result = drawLayersPage(spec, theme);
        slides.push(result.slide);
        report.fontReduced += result.reductions;
        report.pages.push({ source, layout: `layers-${spec.items.length}`, itemCount: spec.items.length });
      } catch (error) {
        if (!(error instanceof CapacityError)) throw error;
        invalid(`slides.${index}.${error.message}`);
      }
      continue;
    }

    if (spec.layout_id === "matrix") {
      try {
        const result = drawMatrixPage(spec, theme);
        slides.push(result.slide);
        report.fontReduced += result.reductions;
        report.pages.push({ source, layout: "matrix-4", itemCount: 4 });
      } catch (error) {
        if (!(error instanceof CapacityError)) throw error;
        invalid(`slides.${index}.${error.message}`);
      }
      continue;
    }

    if (!("items" in spec)) {
      try {
        const result = page(spec, theme, 0, 0, false);
        slides.push(result.slide);
        report.fontReduced += result.reductions;
        report.pages.push({ source, layout: spec.layout_id, itemCount: 0 });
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
      const layout = `${spec.layout_id}-${rows ? "rows" : "grid"}-${count}`;
      report.pages.push({ source, layout, itemCount: count });
    }
  }

  const deck: DeckSpec = {
    title: input.title,
    layout: "wide",
    slides,
    footer: input.footer,
    showSlideNumbers: !brand,
  };
  return { deck, theme, report };
}

import type { CustomElement } from "../schema.js";

export interface Box { x: number; y: number; w: number; h: number }
export class CapacityError extends Error {}

// Estimate em advances without requiring OS font files. Reserve space for
// fallback fonts, punctuation and paragraph leading. Keep Latin alphanumeric
// words intact while allowing breaks at underscores, slashes, dots, and hyphens.
function lines(text: string, width: number): number {
  let count = 1;
  let used = 0;
  for (const token of text.match(/[a-zA-Z0-9]+|./gu) ?? []) {
    let advance = 0;
    for (const c of token) {
      advance += /[MW@%]/.test(c) ? 1.1 : /[A-Z]/.test(c) ? 0.84 :
        /[a-z0-9]/.test(c) ? 0.68 : c === " " ? 0.4 : 1.1;
    }
    if (advance > width) return Infinity;
    if (used + advance > width) {
      count++;
      used = 0;
    }
    used += advance;
  }
  return count;
}

export class Canvas {
  readonly elements: CustomElement[] = [];
  private readonly content: Box[] = [];
  private readonly groups = new Map<string, { size: number; slots: { fontSize?: number }[] }>();

  // Apply the smallest fitted size to peers only after the page is complete.
  // Narrowing a fitted text size cannot invalidate the reserved rectangles.
  alignFonts() {
    let reductions = 0;
    for (const { size, slots } of this.groups.values()) {
      const fitted = Math.min(...slots.map(s => s.fontSize!));
      if (fitted < size) reductions += slots.length;
      for (const slot of slots) slot.fontSize = fitted;
    }
    return reductions;
  }

  // Decorative backgrounds may intentionally sit beneath text.
  private reserve(box: Box, decorative = false, allowFooterZone = false) {
    const { x, y, w, h } = box;
    const maxY = allowFooterZone ? 7.42 : 6.95;
    if (!(x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= 13.333 && y + h <= maxY)) {
      throw new Error("Standard layout exceeds the safe canvas");
    }
    if (decorative) return;
    if (this.content.some(b => x < b.x + b.w - 1e-6 && b.x < x + w - 1e-6 &&
      y < b.y + b.h - 1e-6 && b.y < y + h - 1e-6)) {
      throw new Error("Overlapping standard layout slots");
    }
    this.content.push(box);
  }

  rect(box: Box, fill: string) {
    this.reserve(box, true);
    this.elements.push({ kind: "shape", shape: "rect", ...box, fill, lineColor: fill, lineWidth: 0 });
  }

  card(box: Box, fill: string, borderColor: string, rectRadius = 0.06) {
    this.reserve(box, true);
    this.elements.push({
      kind: "shape",
      shape: "roundRect",
      ...box,
      fill,
      lineColor: borderColor,
      lineWidth: 1,
      rectRadius,
    });
  }

  pill(box: Box, fill: string, rectRadius = 0.25) {
    this.reserve(box, true);
    this.elements.push({
      kind: "shape",
      shape: "roundRect",
      ...box,
      fill,
      lineColor: fill,
      lineWidth: 0,
      rectRadius,
    });
  }

  circle(box: Box, fill: string) {
    this.reserve(box, true);
    this.elements.push({
      kind: "shape",
      shape: "ellipse",
      ...box,
      fill,
      lineColor: fill,
      lineWidth: 0,
    });
  }

  image(box: Box, path: string, alt: string) {
    this.reserve(box);
    this.elements.push({ kind: "image", ...box, path, alt, fit: "contain" });
  }

  caption(text: string, box: Box, color: string, align: "left" | "right" = "left", fontSize = 10) {
    this.reserve(box, false, true);
    this.elements.push({
      kind: "text",
      ...box,
      text,
      color,
      fontSize,
      bold: false,
      margin: 0,
      align,
      valign: "bottom",
    });
  }

  text(
    field: string,
    text: string,
    box: Box,
    size: number,
    min: number,
    color: string,
    bold = false,
    valign: "middle" | "top" = "middle",
    align: "left" | "center" | "right" = "left",
  ) {
    this.reserve(box);
    for (let pt = size; pt >= min; pt--) {
      const rows = lines(text, box.w * 72 * 0.93 / pt);
      if (rows * pt * 1.55 > box.h * 72) continue;
      const element = {
        kind: "text" as const,
        ...box,
        text,
        color,
        fontSize: pt,
        bold,
        margin: 0,
        valign,
        ...(align !== "left" ? { align } : {}),
      };
      this.elements.push(element);
      const key = [field.replace(/\[\d+\]/, "[]"), size, min, bold].join(":");
      const group = this.groups.get(key) ?? { size, slots: [] };
      group.slots.push(element);
      this.groups.set(key, group);
      return;
    }
    throw new CapacityError(`${field} does not fit at ${min}pt. Shorten this slot or split the item.`);
  }
}

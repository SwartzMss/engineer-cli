import { DOMParser, type Element } from "@xmldom/xmldom";
import JSZip from "jszip";
import type { InspectResult } from "./inspect.js";
import type { ValidationIssue } from "./validate.js";

export interface Finding {
  code: string;
  message: string;
  fix: string;
}

function coordinate(el: Element, key: string) {
  const raw = el.getAttribute(key);
  if (!raw || !Number.isFinite(Number(raw))) throw new Error("Invalid PDF geometry: " + key);
  return Number(raw);
}

function readWord(el: Element): TextFrame {
  return {
    x: coordinate(el, "xMin"), y: coordinate(el, "yMin"),
    right: coordinate(el, "xMax"), bottom: coordinate(el, "yMax"),
    text: el.textContent ?? "",
  };
}

// PDF extraction can interleave columns, split CJK lines or combine ligatures.
// Compare glyph counts, not reading order. Ignore punctuation and whitespace.
function missingText(expected: string[], words: TextFrame[]) {
  const glyphs = (s: string) => s.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]/gu) ?? [];
  const counts = new Map<string, number>();
  for (const word of words) {
    for (const c of glyphs(word.text)) counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  let missing = 0;
  for (const text of expected) {
    for (const c of glyphs(text)) {
      const n = counts.get(c) ?? 0;
      if (n) counts.set(c, n - 1);
      else missing++;
    }
  }
  return missing;
}

// Normal font leading often makes consecutive line boxes touch. Require
// substantial intersection in BOTH axes before asking for a visual check.
function findOverlap(words: TextFrame[], minimum = 1) {
  const sorted = [...words].sort((a, b) => a.y - b.y);
  for (const [i, a] of sorted.entries()) {
    for (let j = i + 1; j < sorted.length; j++) {
      const b = sorted[j]!;
      if (b.y >= a.bottom) break;
      const dx = Math.min(a.right, b.right) - Math.max(a.x, b.x);
      const dy = Math.min(a.bottom, b.bottom) - b.y;
      if (dx > Math.max(minimum, 0.2 * Math.min(a.right - a.x, b.right - b.x)) &&
          dy > 0.45 * Math.min(a.bottom - a.y, b.bottom - b.y)) return [a, b] as const;
    }
  }
}

interface TextFrame {
  text: string;
  x: number;
  y: number;
  right: number;
  bottom: number;
}

const normalize = (s: string) => s.normalize("NFKC").replace(/\s/g, "");

// Map directly positioned, horizontal slide text boxes to PDF page fractions.
// Group transforms, inherited placeholders and rotations require visual review.
export async function readFrames(buffer: Buffer, inspected: InspectResult) {
  const zip = await JSZip.loadAsync(buffer);
  const parser = new DOMParser({ onError: (_, message) => { throw new Error(message); } });
  const xml = await zip.file("ppt/presentation.xml")!.async("string");
  const size = parser.parseFromString(xml, "application/xml").getElementsByTagName("p:sldSz")[0];
  if (!size) return [];
  const width = coordinate(size, "cx");
  const height = coordinate(size, "cy");
  const frames: TextFrame[][] = [];
  for (const slide of inspected.slides) {
    const raw = await zip.file(slide.part)!.async("string");
    const doc = parser.parseFromString(raw, "application/xml");
    const page: TextFrame[] = [];
    for (const shape of Array.from(doc.getElementsByTagName("p:sp"))) {
      if (shape.parentNode?.nodeName !== "p:spTree") continue;
      const transform = shape.getElementsByTagName("a:xfrm")[0];
      const off = transform?.getElementsByTagName("a:off")[0];
      const ext = transform?.getElementsByTagName("a:ext")[0];
      const props = shape.getElementsByTagName("a:bodyPr")[0];
      if (!off || !ext || Number(transform?.getAttribute("rot")) || Number(props?.getAttribute("rot")) ||
          (props?.getAttribute("vert") && props.getAttribute("vert") !== "horz")) continue;
      const text = normalize(Array.from(shape.getElementsByTagName("a:t"), t => t.textContent).join(""));
      if (!text) continue;
      const x = coordinate(off, "x") / width;
      const y = coordinate(off, "y") / height;
      page.push({ text, x, y, right: x + coordinate(ext, "cx") / width,
        bottom: y + coordinate(ext, "cy") / height });
    }
    frames.push(page);
  }
  return frames;
}

function overflows(w: TextFrame, frames: TextFrame[], width: number, height: number) {
  const token = normalize(w.text);
  if (token.length < 3) return false;
  const matches = frames.filter(f => f.text.includes(token));
  if (matches.length !== 1) return false;
  const box = matches[0]!;
  // Ignore minor font overhang and body leading. Require the word centre
  // to be near this box to avoid matching unrelated chart/footnote labels.
  const midX = (w.x + w.right) / 2;
  const midY = (w.y + w.bottom) / 2;
  const left = box.x * width, right = box.right * width;
  const top = box.y * height, bottom = box.bottom * height;
  if (midX < left - 36 || midX > right + 36 || midY < top - 36 || midY > bottom + 36) return false;
  const tolerance = Math.max(3, (w.bottom - w.y) * 0.25);
  return w.x < left - tolerance || w.right > right + tolerance ||
    w.y < top - tolerance || w.bottom > bottom + tolerance;
}

// Without a renderer the rectangles are fractions of the slide, not PDF
// points. Intersecting boxes are a review hint, not evidence of clipped text.
export function analyzeStaticPages(inspected: InspectResult, warnings: ValidationIssue[], frames: TextFrame[][]) {
  return inspected.slides.map((slide, i) => {
    const findings: Finding[] = warnings.filter(w => w.part === slide.part);
    const pair = findOverlap(frames[i] ?? [], 0.002);
    if (pair) findings.push({
      code: "PPT_STATIC_FRAME_OVERLAP",
      message: "Text boxes intersect: " + pair.map(f => JSON.stringify(f.text.slice(0, 32))).join(" / "),
      fix: "Review the boxes or run visual QA to check actual text positions.",
    });
    return { page: i + 1, findings };
  });
}

export function analyzePages(xml: string, inspected: InspectResult, warnings: ValidationIssue[], frames: TextFrame[][] = []) {
  const doc = new DOMParser({ onError: (_, message) => { throw new Error(message); } })
    .parseFromString(xml, "application/xml");
  const pages = Array.from(doc.getElementsByTagName("page"));
  if (!pages.length || pages.length !== inspected.slides.length) {
    throw new Error("Rendered PDF page count does not match PPTX slide count.");
  }
  return pages.map((page, i) => {
    const source = inspected.slides[i]!;
    const width = coordinate(page, "width");
    const height = coordinate(page, "height");
    const words = Array.from(page.getElementsByTagName("word"), readWord).filter(w => w.text.trim());
    const findings: Finding[] = warnings.filter(w => w.part === source.part);
    const excerpt = (w: TextFrame) => JSON.stringify(w.text.slice(0, 32));
    const outside = words.find(w => w.x < -2 || w.y < -2 || w.right > width + 2 || w.bottom > height + 2);
    if (outside) findings.push({
      code: "PPT_RENDER_OUTSIDE", message: "Text crosses the slide edge: " + excerpt(outside),
      fix: "Shorten the slot or move the text box inside the canvas.",
    });
    const overflow = words.find(w => overflows(w, frames[i] ?? [], width, height));
    if (overflow) findings.push({
      code: "PPT_RENDER_OVERFLOW", message: "Text may exceed its box: " + excerpt(overflow),
      fix: "Inspect the text box. Split long items or increase the available space.",
    });
    const pair = findOverlap(words);
    if (pair) findings.push({
      code: "PPT_RENDER_OVERLAP", message: "Possible text overlap: " + pair.map(excerpt).join(" / "),
      fix: "Inspect the PNG. Split the items across slides or separate custom text boxes.",
    });
    const missing = missingText([...source.texts, ...source.tables.flat(2)], words);
    if (missing) findings.push({
      code: "PPT_RENDER_TEXT_MISSING",
      message: String(missing) + " expected letters or digits not found in PDF text.",
      fix: "Check clipping and font substitution in the PNG. Split long content without dropping facts.",
    });
    return { page: i + 1, findings };
  });
}

import { readFile, stat } from "node:fs/promises";
import { extname, posix, resolve } from "node:path";
import { DOMParser, XMLSerializer, type Document, type Element } from "@xmldom/xmldom";
import JSZip from "jszip";
import { partRelsPath, resolveOpcTarget } from "../ooxml.js";
import { resolveTheme, THEME_COLOR_SLOTS, type PptTheme } from "../themes.js";
import type { LayoutReport } from "./plan.js";

const mediaTypes = new Map(Object.entries({ png: "png", jpg: "jpeg", jpeg: "jpeg",
  gif: "gif", svg: "svg+xml", emf: "x-emf", wmf: "x-wmf", bmp: "bmp" }));
const masterPath = "ppt/slideMasters/slideMaster1.xml";
const themePath = "ppt/theme/theme1.xml";
const layoutPath = (n: number) => "ppt/slideLayouts/slideLayout" + n + ".xml";
const presentation = "ppt/presentation.xml";
const serialize = (doc: Document) => new XMLSerializer().serializeToString(doc);
const tags = (node: Document | Element, name: string) =>
  Array.from(node.getElementsByTagNameNS("*", name));

function parse(xml: string) {
  if (/<!DOCTYPE/i.test(xml)) throw new Error("Unexpected document type in template XML.");
  return new DOMParser({ onError: (_, message) => { throw new Error(message); } })
    .parseFromString(xml, "application/xml");
}

async function readXml(zip: JSZip, path: string) {
  const entry = zip.file(path);
  if (!entry) throw new Error("Missing template part: " + path);
  return parse(await entry.async("string"));
}

function target(owner: string, rel?: Element) {
  const part = rel && resolveOpcTarget(owner, rel.getAttribute("Target") ?? "",
    rel.getAttribute("TargetMode") ?? "");
  if (!part || part.startsWith("..")) throw new Error("Missing or external relationship in " + owner);
  return part;
}

function related(doc: Document, type: string, id?: string) {
  return tags(doc, "Relationship").find(r => r.getAttribute("Type")?.endsWith("/" + type)
    && (id === undefined || id === r.getAttribute("Id")));
}

function rgb(node?: Element) {
  if (!node) return;
  const color = tags(node, "srgbClr")[0]?.getAttribute("val") ??
    tags(node, "sysClr")[0]?.getAttribute("lastClr");
  return color && /^[0-9a-f]{6}$/i.test(color) ? color.toUpperCase() : undefined;
}

function brandTheme(doc: Document): PptTheme {
  const scheme = tags(doc, "clrScheme")[0];
  if (!scheme) throw new Error("Missing template color scheme.");
  const base = resolveTheme("midnight-executive");
  const colors = { ...base.colors };
  for (const slot of THEME_COLOR_SLOTS) {
    colors[slot] = rgb(tags(scheme, slot)[0]) ?? colors[slot];
  }
  const font = (kind: string) => {
    const group = tags(doc, kind)[0];
    if (!group) return "Microsoft YaHei";
    return tags(group, "ea")[0]?.getAttribute("typeface") ||
      tags(group, "font").find(f => f.getAttribute("script") === "Hans")?.getAttribute("typeface") ||
      tags(group, "latin")[0]?.getAttribute("typeface") || "Microsoft YaHei";
  };
  return {
    ...base, id: "template", name: scheme.getAttribute("name") || "Template",
    headFontFace: font("majorFont"), bodyFontFace: font("minorFont"), colors,
    surfaces: { ...base.surfaces, lightBg: colors.lt1, darkBg: colors.dk2, cardBg: colors.lt2 },
  };
}

interface Layout { part: string; doc: Document; name: string; type: string; id: string }

function choose(layouts: Layout[], kind: string) {
  const preferred: Record<string, string[]> = {
    cover: ["title"], section: ["secHead", "title"], closing: ["secHead", "title"],
    comparison: ["twoObj", "twoTx"], chart: ["chart"], "image-text": ["picTx", "objTx"],
  };
  const named: Record<string, RegExp> = {
    title: /^(cover|title slide|封面|标题幻灯片)$/i,
    secHead: /^(section|section header|章节|节标题)$/i,
    twoObj: /^(comparison|对比|比较)$/i,
    blank: /^(content|body|blank|正文|空白)$/i,
  };
  const types = [...(preferred[kind] ?? []), "blank", "titleOnly", "obj", "tx"];
  for (const type of types) {
    const layout = layouts.find(l => l.type === type) ??
      layouts.find(l => named[type]?.test(l.name.trim()));
    if (layout) return layout;
  }
  return layouts[0]!;
}

function background(layout: Layout, master: Document, theme: PptTheme) {
  const bg = tags(layout.doc, "bg")[0] ?? tags(master, "bg")[0];
  if (!bg) return theme.colors.lt1;
  if (tags(bg, "blipFill").length || tags(bg, "gradFill").length) return undefined;
  const direct = rgb(bg);
  if (direct) return direct;
  const key = tags(bg, "schemeClr")[0]?.getAttribute("val");
  const slot = key && (tags(master, "clrMap")[0]?.getAttribute(key) || key);
  const known = THEME_COLOR_SLOTS.find(s => s === slot);
  return known ? theme.colors[known] : undefined;
}

function isDark(hex: string) {
  const channel = (i: number) => parseInt(hex.slice(i, i + 2), 16);
  return channel(0) * 0.299 + channel(2) * 0.587 + channel(4) * 0.114 < 140;
}

// Template objects live behind the slide. Flag intersections for visual
// review, without modifying the customer's logo, text or positioning.
function boxes(doc: Document, inherited = false) {
  const result = [];
  for (const shape of ["sp", "pic", "graphicFrame", "grpSp"].flatMap(tag => tags(doc, tag))) {
    if (inherited && tags(shape, "ph").length) continue;
    const transform = tags(shape, "xfrm")[0];
    if (!transform) continue;
    const off = tags(transform, "off")[0];
    const ext = tags(transform, "ext")[0];
    if (!off || !ext) continue;
    const x = Number(off.getAttribute("x"));
    const y = Number(off.getAttribute("y"));
    const w = Number(ext.getAttribute("cx"));
    const h = Number(ext.getAttribute("cy"));
    if (w > 0 && h > 0) result.push({ x, y, right: x + w, bottom: y + h });
  }
  return result;
}

function intersects(slide: Document, master: Document, layout: Document) {
  const inherited = [...boxes(layout, true), ...boxes(master, true)];
  return boxes(slide).some(a => inherited.some(b =>
    a.x < b.right && b.x < a.right && a.y < b.bottom && b.y < a.bottom));
}

export interface TemplateReport {
  master: string;
  layouts: string[];
  images: number;
  reviewPages: number[];
}

export async function loadTemplate(path: string, out: string) {
  if (!/\.(pptx|potx)$/i.test(path) || !/\.pptx$/i.test(out))
    throw new Error("Expected .pptx or .potx input and .pptx output.");
  const source = await stat(path);
  const output = await stat(out).catch(() => undefined);
  if (resolve(path) === resolve(out) || (output && output.ino === source.ino && output.dev === source.dev))
    throw new Error("Choose a separate output file. Cannot overwrite the template.");

  const zip = await JSZip.loadAsync(await readFile(path));
  const pres = await readXml(zip, presentation);
  const size = tags(pres, "sldSz")[0];
  if (Math.abs(Number(size?.getAttribute("cx") ?? 0) - 12192000) > 1000 ||
      Math.abs(Number(size?.getAttribute("cy") ?? 0) - 6858000) > 1000)
    throw new Error("Use PowerPoint Widescreen (13.333 x 7.5 in) for standard layouts.");
  const first = tags(pres, "sldMasterId")[0]?.getAttribute("r:id");
  const master = target(presentation, related(await readXml(zip, partRelsPath(presentation)), "slideMaster", first ?? ""));
  const masterDoc = await readXml(zip, master);
  const masterRels = await readXml(zip, partRelsPath(master));
  const themePart = target(master, related(masterRels, "theme"));
  const themeDoc = await readXml(zip, themePart);
  if (masterDoc.documentElement?.localName !== "sldMaster" || themeDoc.documentElement?.localName !== "theme")
    throw new Error("Invalid master or theme part.");
  const theme = brandTheme(themeDoc);
  const layouts: Layout[] = [];
  for (const entry of tags(masterDoc, "sldLayoutId")) {
    const id = entry.getAttribute("r:id") ?? "";
    const part = target(master, related(masterRels, "slideLayout", id));
    const doc = await readXml(zip, part);
    if (doc.documentElement?.localName !== "sldLayout") throw new Error("Invalid layout: " + part);
    layouts.push({ id, part, doc, type: doc.documentElement?.getAttribute("type") ?? "",
      name: tags(doc, "cSld")[0]?.getAttribute("name") || posix.basename(part) });
  }
  if (!layouts.length) throw new Error("Template master has no layouts.");

  async function apply(dest: JSZip, report: LayoutReport): Promise<TemplateReport> {
    const pages = report.pages.map(p => choose(layouts, p.layout.replace(/-(grid|rows)-[0-9]+$/, "")));
    const selected = [...new Set(pages)];
    const types = await readXml(dest, "[Content_Types].xml");
    const images = new Map<string, string>();
    const reviewPages: number[] = [];
    const override = (name: string, mime: string) => {
      const root = types.documentElement!;
      const item = types.createElementNS(root.namespaceURI, "Override");
      item.setAttribute("PartName", "/" + name);
      item.setAttribute("ContentType", mime);
      root.appendChild(item);
    };

    // Only traverse master, selected layouts, theme and embedded graphics.
    // Retain relationship IDs, but allocate fresh output paths for media.
    async function copyRels(from: string, to: string, rels: Document) {
      for (const rel of tags(rels, "Relationship")) {
        const kind = rel.getAttribute("Type")?.split("/").pop();
        const original = target(from, rel);
        let next: string;
        if (kind === "slideLayout" && from === master) {
          const i = selected.findIndex(l => l.id === rel.getAttribute("Id"));
          if (i < 0) { rel.parentNode!.removeChild(rel); continue; }
          next = layoutPath(i + 1);
        } else if (kind === "slideMaster" && original === master) next = masterPath;
        else if (kind === "theme" && original === themePart) next = themePath;
        else if (kind === "image" && original.startsWith("ppt/media/")) {
          const ext = extname(original).slice(1).toLowerCase();
          const mime = mediaTypes.get(ext);
          const file = zip.file(original);
          if (!mime || !file) throw new Error("Unsupported or missing graphic: " + original);
          next = images.get(original) ?? "ppt/media/brand-" + (images.size + 1) + "." + ext;
          if (!images.has(original)) {
            images.set(original, next);
            dest.file(next, await file.async("nodebuffer"), { createFolders: false });
            override(next, "image/" + mime);
          }
        } else throw new Error("Unsupported master relationship: " + kind);
        rel.setAttribute("Target", posix.relative(posix.dirname(to), next));
      }
      dest.file(partRelsPath(to), serialize(rels), { createFolders: false });
    }

    for (const entry of tags(masterDoc, "sldLayoutId")) {
      if (!selected.some(l => l.id === entry.getAttribute("r:id"))) entry.parentNode!.removeChild(entry);
    }
    dest.file(masterPath, serialize(masterDoc), { createFolders: false });
    dest.file(themePath, serialize(themeDoc), { createFolders: false });
    if (zip.file(partRelsPath(themePart)))
      await copyRels(themePart, themePath, await readXml(zip, partRelsPath(themePart)));
    await copyRels(master, masterPath, masterRels);
    for (const [i, layout] of selected.entries()) {
      const to = layoutPath(i + 1);
      if (i) override(to, "application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml");
      dest.file(to, serialize(layout.doc), { createFolders: false });
      const rels = await readXml(zip, partRelsPath(layout.part));
      if (!related(rels, "slideMaster")) throw new Error("Layout is missing its master.");
      await copyRels(layout.part, to, rels);
    }
    dest.file("[Content_Types].xml", serialize(types), { createFolders: false });

    for (const [i, layout] of pages.entries()) {
      const part = "ppt/slides/slide" + (i + 1) + ".xml";
      const rels = await readXml(dest, partRelsPath(part));
      related(rels, "slideLayout")!.setAttribute("Target", "../slideLayouts/slideLayout" +
        (selected.indexOf(layout) + 1) + ".xml");
      dest.file(partRelsPath(part), serialize(rels), { createFolders: false });
      const slide = await readXml(dest, part);
      for (const bg of tags(slide, "bg")) bg.parentNode!.removeChild(bg);
      const color = background(layout, masterDoc, theme);
      const hero = ["cover", "section", "closing"].includes(report.pages[i]!.layout);
      if (!color || (!hero && isDark(color)) || intersects(slide, masterDoc, layout.doc))
        reviewPages.push(i + 1);
      if (color) {
        // Adapt headings placed directly on the inherited background. Leave
        // text over filled cards alone, since it has its own contrast pair.
        const dark = isDark(color);
        for (const shape of tags(slide, "sp")) {
          const name = tags(shape, "cNvPr")[0]?.getAttribute("name");
          if (!hero && name !== "custom-text-1" && name !== "slide-title") continue;
          if (hero === dark) continue;
          for (const text of tags(shape, "rPr"))
            tags(text, "srgbClr")[0]?.setAttribute("val", dark ? theme.colors.lt1 : theme.colors.dk1);
        }
      }
      dest.file(part, serialize(slide), { createFolders: false });
    }
    return { master, layouts: pages.map(l => l.name), images: images.size, reviewPages };
  }
  return { theme, apply };
}

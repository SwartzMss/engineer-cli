import { z } from "zod";
import { BUILTIN_THEMES, THEME_COLOR_SLOTS } from "./themes.js";

const hex6Schema = z
  .string()
  .regex(/^[0-9A-Fa-f]{6}$/, 'Color must be 6 hex digits without leading "#" (e.g. "1E2761").');

const nonEmptyString = z.string().trim().min(1);

const themeColorsSchema = z.object(
  Object.fromEntries(
    THEME_COLOR_SLOTS.map((slot) => [slot, hex6Schema.optional()]),
  ) as Record<(typeof THEME_COLOR_SLOTS)[number], z.ZodOptional<typeof hex6Schema>>,
);

export const customThemeSchema = z.object({
  name: nonEmptyString,
  basePreset: z.string().trim().min(1).optional(),
  headFontFace: nonEmptyString.optional(),
  bodyFontFace: nonEmptyString.optional(),
  colors: themeColorsSchema,
});

export const themeRefSchema = z.union([
  z.string().trim().min(1).refine(
    (val) => BUILTIN_THEMES.some((t) => t.id === val.toLowerCase()),
    {
      message: `Unknown theme preset. Choose from: ${BUILTIN_THEMES.map((t) => t.id).join(", ")}.`,
    },
  ),
  customThemeSchema,
]);

const bulletItemSchema = z.union([
  nonEmptyString,
  z.object({
    heading: nonEmptyString,
    detail: z.string().trim().optional(),
  }),
]);

const imageRefSchema = z.object({
  path: nonEmptyString,
  alt: z.string().trim().optional(),
  fit: z.enum(["contain", "cover"]).optional(),
});

const baseSlideFields = {
  section: nonEmptyString.optional(),
  notes: z.string().optional(),
};

const coverSlideSchema = z.object({
  type: z.literal("cover"),
  ...baseSlideFields,
  title: nonEmptyString,
  subtitle: z.string().trim().optional(),
  meta: z.string().trim().optional(),
  tag: z.string().trim().optional(),
  variant: z.enum(["dark", "light"]).optional(),
  image: imageRefSchema.optional(),
});

const sectionSlideSchema = z.object({
  type: z.literal("section"),
  ...baseSlideFields,
  label: z.string().trim().optional(),
  title: nonEmptyString,
  subtitle: z.string().trim().optional(),
  variant: z.enum(["dark", "light"]).optional(),
});

const bulletsSlideSchema = z.object({
  type: z.literal("bullets"),
  ...baseSlideFields,
  title: nonEmptyString,
  subtitle: z.string().trim().optional(),
  items: z.array(bulletItemSchema).min(1).max(12),
  callout: z
    .object({
      label: z.string().trim().optional(),
      value: z.string().trim().optional(),
      heading: z.string().trim().optional(),
      text: z.string().trim().optional(),
      items: z.array(nonEmptyString).max(8).optional(),
    })
    .optional(),
  image: imageRefSchema.optional(),
});

const columnSpecSchema = z.object({
  heading: nonEmptyString,
  body: z.string().trim().optional(),
  items: z.array(bulletItemSchema).max(10).optional(),
  tone: z.enum(["neutral", "accent", "muted"]).optional(),
});

const twoColumnSlideSchema = z.object({
  type: z.literal("two-column"),
  ...baseSlideFields,
  title: nonEmptyString,
  subtitle: z.string().trim().optional(),
  left: columnSpecSchema,
  right: columnSpecSchema,
});

const cardsSlideSchema = z.object({
  type: z.literal("cards"),
  ...baseSlideFields,
  title: nonEmptyString,
  subtitle: z.string().trim().optional(),
  columns: z.union([z.literal(2), z.literal(3), z.literal(4)]).optional(),
  cards: z
    .array(
      z.object({
        badge: z.string().trim().optional(),
        stat: z.string().trim().optional(),
        heading: nonEmptyString,
        body: nonEmptyString,
      }),
    )
    .min(2)
    .max(8),
});

const metricsSlideSchema = z.object({
  type: z.literal("metrics"),
  ...baseSlideFields,
  title: nonEmptyString,
  subtitle: z.string().trim().optional(),
  metrics: z
    .array(
      z.object({
        value: nonEmptyString,
        label: nonEmptyString,
        detail: z.string().trim().optional(),
        accent: z.boolean().optional(),
      }),
    )
    .min(2)
    .max(4),
  takeaway: z.string().trim().optional(),
});

const timelineSlideSchema = z.object({
  type: z.literal("timeline"),
  ...baseSlideFields,
  title: nonEmptyString,
  subtitle: z.string().trim().optional(),
  steps: z
    .array(
      z.object({
        step: z.string().trim().optional(),
        date: z.string().trim().optional(),
        heading: nonEmptyString,
        detail: z.string().trim().optional(),
      }),
    )
    .min(2)
    .max(6),
});

const tableSlideSchema = z.object({
  type: z.literal("table"),
  ...baseSlideFields,
  title: nonEmptyString,
  subtitle: z.string().trim().optional(),
  headers: z.array(z.string()).min(1).max(12),
  rows: z.array(z.array(z.union([z.string(), z.number()]))).min(1).max(30),
  columnWidths: z.array(z.number().positive()).optional(),
  caption: z.string().trim().optional(),
});

const chartSeriesSchema = z.object({
  name: nonEmptyString,
  values: z.array(z.number().finite()).min(1),
  xValues: z.array(z.number().finite()).optional(),
  color: hex6Schema.optional(),
});

const chartSlideSchema = z.object({
  type: z.literal("chart"),
  ...baseSlideFields,
  title: nonEmptyString,
  subtitle: z.string().trim().optional(),
  chartType: z.enum(["bar", "col", "line", "area", "pie", "doughnut", "scatter", "radar"]),
  barGrouping: z.enum(["clustered", "stacked", "percentStacked"]).optional(),
  chartTitle: z.string().trim().optional(),
  categories: z.array(z.string()).optional(),
  series: z.array(chartSeriesSchema).min(1).max(8),
  showValues: z.boolean().optional(),
  showLegend: z.boolean().optional(),
  caption: z.string().trim().optional(),
  commentary: z
    .object({
      heading: z.string().trim().optional(),
      body: z.string().trim().optional(),
      items: z.array(nonEmptyString).max(8).optional(),
    })
    .optional(),
});

const imageSlideSchema = z.object({
  type: z.literal("image"),
  ...baseSlideFields,
  title: nonEmptyString,
  subtitle: z.string().trim().optional(),
  image: imageRefSchema,
  layout: z.enum(["right", "left", "full"]).optional(),
  caption: z.string().trim().optional(),
  items: z.array(bulletItemSchema).max(8).optional(),
});

const closingSlideSchema = z.object({
  type: z.literal("closing"),
  ...baseSlideFields,
  title: nonEmptyString,
  subtitle: z.string().trim().optional(),
  nextSteps: z.array(nonEmptyString).max(6).optional(),
  contact: z.string().trim().optional(),
  variant: z.enum(["dark", "light"]).optional(),
});

const customTextElementSchema = z.object({
  kind: z.literal("text"),
  text: z.string(),
  x: z.number().min(0),
  y: z.number().min(0),
  w: z.number().positive(),
  h: z.number().positive(),
  fontSize: z.number().min(8).max(120).optional(),
  bold: z.boolean().optional(),
  italic: z.boolean().optional(),
  color: hex6Schema.optional(),
  fill: hex6Schema.optional(),
  align: z.enum(["left", "center", "right", "justify"]).optional(),
  valign: z.enum(["top", "middle", "bottom"]).optional(),
  margin: z.number().min(0).optional(),
  bullet: z.boolean().optional(),
  fontFace: nonEmptyString.optional(),
});

const customShapeElementSchema = z.object({
  kind: z.literal("shape"),
  shape: z.enum(["rect", "roundRect", "ellipse", "triangle", "rightArrow", "line"]),
  x: z.number().min(0),
  y: z.number().min(0),
  w: z.number().min(0),
  h: z.number().min(0),
  fill: hex6Schema.optional(),
  transparency: z.number().min(0).max(100).optional(),
  lineColor: hex6Schema.optional(),
  lineWidth: z.number().min(0).max(20).optional(),
  rectRadius: z.number().min(0).max(1).optional(),
  text: z.string().optional(),
  fontSize: z.number().min(8).max(120).optional(),
  textColor: hex6Schema.optional(),
  bold: z.boolean().optional(),
  align: z.enum(["left", "center", "right"]).optional(),
});

const customImageElementSchema = z.object({
  kind: z.literal("image"),
  path: nonEmptyString,
  alt: z.string().trim().optional(),
  x: z.number().min(0),
  y: z.number().min(0),
  w: z.number().positive(),
  h: z.number().positive(),
  fit: z.enum(["contain", "cover"]).optional(),
});

const customTableElementSchema = z.object({
  kind: z.literal("table"),
  x: z.number().min(0),
  y: z.number().min(0),
  w: z.number().positive(),
  headers: z.array(z.string()).min(1),
  rows: z.array(z.array(z.union([z.string(), z.number()]))).min(1),
  fontSize: z.number().min(8).max(36).optional(),
});

const customElementSchema = z.discriminatedUnion("kind", [
  customTextElementSchema,
  customShapeElementSchema,
  customImageElementSchema,
  customTableElementSchema,
]);

const customSlideSchema = z.object({
  type: z.literal("custom"),
  ...baseSlideFields,
  title: z.string().trim().optional(),
  background: z.union([z.enum(["light", "dark"]), hex6Schema]).optional(),
  elements: z.array(customElementSchema).min(1).max(60),
});

export const slideSpecSchema = z.discriminatedUnion("type", [
  coverSlideSchema,
  sectionSlideSchema,
  bulletsSlideSchema,
  twoColumnSlideSchema,
  cardsSlideSchema,
  metricsSlideSchema,
  timelineSlideSchema,
  tableSlideSchema,
  chartSlideSchema,
  imageSlideSchema,
  closingSlideSchema,
  customSlideSchema,
]);

export const deckSpecSchema = z.object({
  title: nonEmptyString,
  subtitle: z.string().trim().optional(),
  author: z.string().trim().optional(),
  subject: z.string().trim().optional(),
  company: z.string().trim().optional(),
  layout: z.enum(["16x9", "wide", "4x3", "16x10"]).optional(),
  theme: themeRefSchema.optional(),
  footer: z.string().trim().optional(),
  showSlideNumbers: z.boolean().optional(),
  slides: z.array(slideSpecSchema).min(1).max(200),
}).superRefine(({ slides }, ctx) => {
  slides.forEach((slide, i) => {
    const issue = (message: string, ...path: (string | number)[]) =>
      ctx.addIssue({ code: "custom", path: ["slides", i, ...path], message });
    if (slide.type === "chart") {
      const scatter = slide.chartType === "scatter";
      const n = (scatter ? slide.series[0]?.xValues : slide.categories)?.length ??
        slide.series[0]!.values.length;
      slide.series.forEach((series, j) => {
        if (series.values.length !== n) issue(`Expected ${n} values to match the axis.`, "series", j, "values");
        if (series.xValues && (!scatter || series.xValues.length !== n ||
          series.xValues.some((v, k) => v !== (slide.series[0]?.xValues?.[k] ?? k + 1)))) {
          issue("Use a shared X axis on scatter charts only.", "series", j, "xValues");
        }
      });
      if (scatter && slide.categories) issue("Use xValues for scatter charts.", "categories");
      if (slide.commentary?.body && slide.commentary.items?.length)
        issue("Choose body or items.", "commentary");
    }
    if (slide.type === "bullets") {
      if (slide.image && slide.callout) issue("Choose image or callout.", "callout");
      if (slide.callout?.text && slide.callout.items?.length) issue("Choose text or items.", "callout");
    }
    if (slide.type === "image" && slide.layout === "full" && slide.items?.length)
      issue("Remove full layout or move items to another slide.", "layout");
  });
});

export type DeckSpec = z.infer<typeof deckSpecSchema>;
export type SlideSpec = z.infer<typeof slideSpecSchema>;
export type BulletItem = z.infer<typeof bulletItemSchema>;
export type CustomElement = z.infer<typeof customElementSchema>;

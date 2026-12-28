import { z } from "zod";

export const palette = z.enum([
  "midnight-executive",
  "teal-trust",
  "forest-moss",
  "ocean-gradient",
  "charcoal-minimal",
  "warm-terracotta",
  "coral-energy",
  "berry-cream",
  "sage-calm",
  "cherry-bold",
]);

const slot = (max: number) => z.string().trim().min(1).max(max).regex(
  /^(?!.*[\x00-\x1f\x7f\u2028\u2029])/u, "Use a single line per slot.",
);

const common = {
  title: slot(28),
  subtitle: slot(64).optional(),
  source: slot(80).optional(),
  notes: z.string().max(4000).optional(),
};

const richListEntry = z.union([
  slot(100),
  z.strictObject({
    heading: slot(28),
    detail: slot(90),
  }),
]);
const list = z.array(richListEntry).min(1).max(60);

const cardItem = z.strictObject({
  title: slot(18),
  body: slot(120),
  badge: slot(16).optional(),
  stat: slot(16).optional(),
});

const metricItem = z.strictObject({
  title: slot(18),
  body: slot(120),
  detail: slot(80).optional(),
  accent: z.boolean().optional(),
});

const timelineItem = z.strictObject({
  title: slot(18),
  body: slot(120),
  date: slot(16).optional(),
});

const comparisonItem = z.union([
  z.strictObject({ title: slot(18), body: slot(120) }),
  z.strictObject({
    title: slot(24),
    items: z.array(slot(72)).min(1).max(6),
  }),
]);

const layerItem = z.strictObject({
  title: slot(20),
  body: slot(120).optional(),
  modules: z.array(slot(20)).min(1).max(5).optional(),
}).superRefine((entry, ctx) => {
  if (!entry.body && (!entry.modules || entry.modules.length === 0)) {
    ctx.addIssue({
      code: "custom",
      path: ["modules"],
      message: "Provide either modules or body for each architecture layer.",
    });
  }
  if (entry.body && entry.modules && entry.modules.length > 0) {
    ctx.addIssue({
      code: "custom",
      path: ["body"],
      message: "Choose modules or body for a layer, not both.",
    });
  }
});

const matrixItem = z.strictObject({
  title: slot(20),
  body: slot(100),
  badge: slot(16).optional(),
});

const series = z.strictObject({
  name: slot(18),
  values: z.array(z.number().finite()).min(1).max(10),
});

const tableCell = z.union([slot(80), z.number().finite()]);

export const standardSchema = z.strictObject({
  title: slot(80),
  theme: palette.optional(),
  footer: slot(64).optional(),
  slides: z.array(z.discriminatedUnion("layout_id", [
    z.strictObject({
      ...common,
      layout_id: z.enum(["cover", "section", "closing"]),
      tag: slot(28).optional(),
      meta: slot(64).optional(),
    }),
    z.strictObject({ ...common, layout_id: z.enum(["agenda", "bullets"]), items: list }),
    z.strictObject({
      ...common,
      layout_id: z.literal("image-text"),
      path: z.string().trim().min(1),
      alt: slot(120).optional(),
      position: z.enum(["left", "right"]).optional(),
      items: list,
    }),
    z.strictObject({
      ...common,
      layout_id: z.literal("comparison"),
      items: z.array(comparisonItem).length(2),
    }),
    z.strictObject({
      ...common,
      layout_id: z.literal("cards"),
      items: z.array(cardItem).min(1).max(60),
    }),
    z.strictObject({
      ...common,
      layout_id: z.literal("metrics"),
      items: z.array(metricItem).min(1).max(60),
    }),
    z.strictObject({
      ...common,
      layout_id: z.literal("timeline"),
      items: z.array(timelineItem).min(1).max(60),
    }),
    z.strictObject({
      ...common,
      layout_id: z.literal("layers"),
      items: z.array(layerItem).min(2).max(5),
    }),
    z.strictObject({
      ...common,
      layout_id: z.literal("matrix"),
      xAxis: slot(24).optional(),
      yAxis: slot(24).optional(),
      items: z.array(matrixItem).length(4),
    }),
    z.strictObject({
      ...common,
      layout_id: z.literal("table"),
      headers: z.array(slot(24)).min(2).max(6),
      rows: z.array(z.array(tableCell).min(2).max(6)).min(1).max(40),
      columnWidths: z.array(z.number().positive()).min(2).max(6).optional(),
    }).superRefine((table, ctx) => {
      const cols = table.headers.length;
      table.rows.forEach((row, i) => {
        if (row.length !== cols) {
          ctx.addIssue({
            code: "custom",
            path: ["rows", i],
            message: `Expected ${cols} cells to match headers.`,
          });
        }
      });
      if (table.columnWidths && table.columnWidths.length !== cols) {
        ctx.addIssue({
          code: "custom",
          path: ["columnWidths"],
          message: `Expected ${cols} columnWidths to match headers.`,
        });
      }
    }),
    z.strictObject({
      ...common,
      layout_id: z.literal("chart"),
      chartType: z.enum(["col", "bar", "line", "area", "pie", "doughnut"]),
      barGrouping: z.enum(["clustered", "stacked", "percentStacked"]).optional(),
      categories: z.array(slot(16)).min(1).max(10),
      series: z.array(series).min(1).max(4),
      showValues: z.boolean().optional(),
      commentary: z.array(slot(80)).min(1).max(4).optional(),
    }).superRefine((chart, ctx) => {
      // Check before pagination, while the path still points to the input.
      chart.series.forEach((s, i) => {
        if (s.values.length !== chart.categories.length) {
          ctx.addIssue({
            code: "custom",
            path: ["series", i, "values"],
            message: "Provide one value per category.",
          });
        }
      });
    }),
  ])).min(1).max(200),
});

export type StandardDeck = z.infer<typeof standardSchema>;
export type StandardSlide = StandardDeck["slides"][number];
export type RichListEntry = z.infer<typeof richListEntry>;

export function isStandard(input: unknown): boolean {
  return !!input && typeof input === "object" && "slides" in input &&
    Array.isArray(input.slides) && input.slides.some(
      (s: unknown) => s && typeof s === "object" && "layout_id" in s,
    );
}

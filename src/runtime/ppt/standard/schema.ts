import { z } from "zod";

export const palette = z.enum(["midnight-executive", "teal-trust", "charcoal-minimal"]);
const slot = (max: number) => z.string().trim().min(1).max(max).regex(
  /^(?!.*[\x00-\x1f\x7f\u2028\u2029])/u, "Use a single line per slot.",
);
const common = { title: slot(28), notes: z.string().max(4000).optional() };
const item = z.strictObject({ title: slot(18), body: slot(120) });
const list = z.array(slot(100)).min(1).max(60);
const series = z.strictObject({
  name: slot(10),
  values: z.array(z.number().finite()).min(1).max(8),
});

export const standardSchema = z.strictObject({
  title: slot(80),
  theme: palette.optional(),
  slides: z.array(z.discriminatedUnion("layout_id", [
    z.strictObject({
      ...common, layout_id: z.enum(["cover", "section", "closing"]),
      subtitle: slot(64).optional(),
    }),
    z.strictObject({ ...common, layout_id: z.enum(["agenda", "bullets"]), items: list }),
    z.strictObject({
      ...common, layout_id: z.literal("image-text"), path: z.string().trim().min(1),
      alt: slot(120).optional(), items: list,
    }),
    z.strictObject({ ...common, layout_id: z.literal("comparison"), items: z.array(item).length(2) }),
    z.strictObject({
      ...common, layout_id: z.enum(["cards", "timeline", "metrics"]),
      items: z.array(item).min(1).max(60),
    }),
    z.strictObject({
      ...common, layout_id: z.literal("chart"), title: slot(20),
      chartType: z.enum(["col", "line", "bar"]),
      categories: z.array(slot(6)).min(1).max(8),
      series: z.array(series).min(1).max(3),
    }).superRefine((chart, ctx) => {
      // Check before pagination, while the path still points to the input.
      chart.series.forEach((s, i) => {
        if (s.values.length !== chart.categories.length) {
          ctx.addIssue({ code: "custom", path: ["series", i, "values"],
            message: "Provide one value per category." });
        }
      });
    }),
  ])).min(1).max(200),
});

export type StandardSlide = z.infer<typeof standardSchema>["slides"][number];

export function isStandard(input: unknown): boolean {
  return !!input && typeof input === "object" && "slides" in input &&
    Array.isArray(input.slides) && input.slides.some(
      (s: unknown) => s && typeof s === "object" && "layout_id" in s,
    );
}

import { inspectPptxBuffer } from "../inspect.js";
import type { DeckSpec } from "../schema.js";

// Read the final package, not the in-memory pptxgenjs objects. Reading order
// differs from insertion order for grids, so consume repeated labels one by one.
export async function verifyStandard(buffer: Buffer, file: string, deck: DeckSpec) {
  const result = await inspectPptxBuffer(buffer, file);
  if (result.slideCount !== deck.slides.length) throw new Error("Unexpected standard slide count.");
  for (const [index, slide] of deck.slides.entries()) {
    const actual = result.slides[index]!;
    const fail = (field: string): never => {
      throw new Error(`Standard slide ${index + 1}: ${field} did not survive PPTX export.`);
    };
    if (slide.type === "custom") {
      const texts = [...actual.texts];
      for (const el of slide.elements) {
        if (el.kind === "text") {
          const i = texts.indexOf(el.text);
          if (i < 0) fail("text");
          texts.splice(i, 1);
        } else if (el.kind === "image" && !actual.images.some(img => img.target)) {
          fail("image");
        }
      }
    } else if (slide.type === "chart") {
      const chart = actual.charts[0];
      if (!actual.texts.includes(slide.title) || !chart ||
          JSON.stringify(chart.categories) !== JSON.stringify(slide.categories) ||
          chart.series.length !== slide.series.length ||
          slide.series.some((s, i) => {
            const exported = chart.series[i]!;
            return exported.name !== s.name || exported.values.length !== s.values.length ||
              s.values.some((value, j) => Number(exported.values[j]) !== value);
          })) fail("chart data");
      if (slide.commentary?.items) {
        const joined = actual.texts.join("\n");
        for (const item of slide.commentary.items) {
          if (!joined.includes(item)) fail("chart commentary");
        }
      }
    } else if (slide.type === "table") {
      const table = actual.tables[0];
      if (!actual.texts.includes(slide.title) || !table || table.length !== slide.rows.length + 1) {
        fail("table structure");
      }
      const checkedTable = table!;
      const expectedRows = [slide.headers, ...slide.rows.map(r => r.map(v => String(v)))];
      for (let r = 0; r < expectedRows.length; r++) {
        const row = checkedTable[r]!;
        for (let c = 0; c < expectedRows[r]!.length; c++) {
          if (row[c] !== expectedRows[r]![c]!.replace(/\s+/g, " ").trim()) {
            fail("table cell");
          }
        }
      }
    }
  }
}

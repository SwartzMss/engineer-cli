import { createInterface } from "node:readline";
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { CliContext } from "../context.js";
import { CliError } from "../../utils/errors.js";
import { profiles, questions, score } from "../../personality/quiz.js";

function invalid(count: number) {
  return new CliError("PERSONALITY_INVALID_ANSWERS", "需要 " + count + " 个 A/B 答案。", {
    exitCode: 2, hint: "通过 personality questions 查看题目，快测与答题请使用相同的 --quick 选项。",
  });
}

function show(q: typeof questions[number]) {
  return q.id + ". " + q.prompt + "\n   A  " + q.A + "\n   B  " + q.B;
}

async function collect(items: typeof questions) {
  const tty = !!process.stdin.isTTY;
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
  let answers = "";
  const prompt = () => process.stderr.write(show(items[answers.length]!) + "\n> ");
  try {
    if (tty) {
      process.stderr.write("共 " + items.length + " 题，输入 A/B 回车，- 返回上一题，Q 退出。\n");
      prompt();
    }
    for await (const line of input) {
      const value = line.toUpperCase().replace(/\s/g, "");
      if (!tty) {
        answers += value;
        if (/[^AB]/.test(value) || answers.length > items.length) throw invalid(items.length);
        continue;
      }
      if (value === "Q") throw new CliError("PERSONALITY_CANCELLED", "已退出，未保存答案。", { exitCode: 130 });
      if (value === "-") answers = answers.slice(0, -1);
      else if (/^[AB]$/.test(value)) answers += value;
      else process.stderr.write("请输入 A 或 B。\n");
      if (answers.length === items.length) break;
      prompt();
    }
  } finally {
    input.close();
  }
  if (answers.length !== items.length) throw invalid(items.length);
  return answers;
}

export async function run(context: CliContext, action: "test" | "questions", quick: boolean) {
  const items = quick ? questions.slice(0, 16) : questions;
  if (action === "questions") return context.outputMode === "json"
    ? { questions: items.map(({ id, prompt, A, B }) => ({ id, prompt, A, B })) }
    : items.map(show).join("\n");
  const result = score(items, await collect(items), profiles);
  if (context.outputMode === "json") return result;
  return [
    result.type + " · " + result.title,
    ...result.dimensions.map(d => d.axis[0] + " " + d.left + " ∶ " + d.right + " " + d.axis[1]),
    ...(result.candidates.length > 1 ? ["可能类型  " + result.candidates.join(" / ")] : []),
    "优势  " + result.strength, "留意  " + result.blindSpot, "建议  " + result.tip, result.note,
  ].join("\n");
}

export function exportPage(file: string) {
  const output = resolve(file);
  if (!/\.html$/i.test(output)) throw new CliError("PERSONALITY_HTML_PATH", "请指定 .html 文件。", { exitCode: 2 });
  return {
    preview: async () => ({ output, hint: "添加全局 --yes 生成离线答题页。" }),
    commit: async () => {
      const { page } = await import("../../personality/page.js");
      try {
        await writeFile(output, page(), { flag: "wx" });
      } catch (cause) {
        throw new CliError("PERSONALITY_HTML_WRITE", "无法新建答题页。", {
          hint: "检查目录权限并选择未使用的文件名。", details: { code: (cause as NodeJS.ErrnoException).code },
        });
      }
      return { output };
    },
  };
}

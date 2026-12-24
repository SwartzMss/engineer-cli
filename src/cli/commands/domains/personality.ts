import type { Command } from "commander";
import { attachCommandAction, attachWriteCommandAction } from "../execute.js";
import { setCommandMetadata } from "../metadata.js";

export function registerDomain(program: Command): void {
  const group = program.command("personality").description("十六型人格自测（含 A/T 扩展）。");
  for (const name of ["test", "questions"] as const) {
    const cmd = group.command(name)
      .description(name === "test" ? "逐题输入 1–7，或通过标准输入传入整份答案。" : "查看题目与选项。")
      .option("--quick", "只使用前 20 题（默认 60 题）");
    setCommandMetadata(cmd, { name: "personality " + name, access: "read" });
    attachCommandAction(cmd, async context => {
      const { run } = await import("../../handlers/personality.js");
      return run(context, name, !!cmd.opts().quick);
    });
  }

  const html = group.command("html")
    .description("生成离线答题页，可在浏览器中导出 PNG 卡片。加全局 --yes 写入。")
    .option("--output <file>", "新建 HTML 文件", "engineer-personality.html");
  setCommandMetadata(html, { name: "personality html", access: "write", writePolicy: "confirm" });
  attachWriteCommandAction(html, async () =>
    (await import("../../handlers/personality.js")).exportPage(html.opts().output));
}

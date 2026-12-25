import { Chat } from "./Chat";
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Inbox } from "./Inbox";
import "./tasks.css";

const actions = {
  runtime: ["本机环境", "system status"],
  skills: ["TRAE 技能", "skills list"],
  updates: ["自动更新状态", "system auto-update status"],
  themes: ["PPT 主题", "ppt themes"],
} as const;
type Task = keyof typeof actions;
type Result = {
  runtime: { version: string; nodeVersion: string; platform: string; architecture: string; checkedAt: string };
  updates: { mode: string; latest?: string; checked?: number; outcome?: string };
  skills: { skills: { name: string; status: string; version?: string }[] };
  themes: { themes: { id: string; name: string }[] };
};
type RecordItem = { id: number; at: number } & (
  | { task: Task; state: "running" }
  | { task: Task; state: "error"; error: string; ms: number }
  | { [K in Task]: { task: K; state: "success"; data: Result[K]; ms: number } }[Task]
);
const labels = { running: "执行中", success: "完成", error: "失败" };
const modes: Record<string,string> = { check: "仅检查", install: "自动安装", off: "已关闭" };
const skills: Record<string,string> = { installed: "已安装", "not-installed": "未安装", conflict: "目录冲突" };
const outcomes: Record<string,string> = {
  checking: "检查中", available: "可更新", current: "已是最新", installed: "已安装", failed: "检查失败",
};

function Details({ item }: { item: RecordItem }) {
  if (item.state === "running") return <p>正在执行 {actions[item.task][1]}…</p>;
  if (item.state === "error") return <p role="alert">{item.error}</p>;
  let rows: string[][];
  switch (item.task) {
    case "runtime": {
      const d = item.data;
      rows = [["CLI 版本", d.version], ["Node.js", d.nodeVersion], ["系统架构", d.platform + " / " + d.architecture],
        ["检查时间", new Date(d.checkedAt).toLocaleString("zh-CN")]];
      break;
    }
    case "updates": {
      const d = item.data;
      rows = [["更新策略", modes[d.mode] ?? d.mode], ["上次检查", d.checked ? new Date(d.checked).toLocaleString("zh-CN") : "暂无记录"],
        ["上次结果", d.outcome ? outcomes[d.outcome] ?? d.outcome : "—"], ["上次发现的版本", d.latest ?? "—"]];
      break;
    }
    case "skills":
      rows = item.data.skills.map(s => [s.name, [skills[s.status] ?? s.status, s.version].filter(Boolean).join(" · ")]);
      break;
    case "themes":
      rows = item.data.themes.map(t => [t.name, t.id]);
      break;
  }
  return rows.length ? <dl>{rows.map(([key,value]) =>
    <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl> : <p>暂无条目</p>;
}

export function TaskCenter() {
  const [chat, setChat] = useState(false);
  const [log, setLog] = useState<RecordItem[]>([]);
  const [selected, select] = useState<number>();
  const [pending, setPending] = useState<Task>();
  const [error, setError] = useState("");
  const lock = useRef(false);
  const item = log.find(row => row.id === selected) ?? log[0];
  const busy = !!pending || log[0]?.state === "running";

  async function sync() {
    const rows = await invoke<RecordItem[]>("task_history");
    setLog(rows);
    return rows;
  }

  async function run(task: Task) {
    if (lock.current) return;
    lock.current = true;
    select(undefined);
    setPending(task);
    setError("");
    try {
      await invoke("run_task", { task });
      await sync();
    } catch (reason) {
      setError(String(reason));
    } finally {
      lock.current = false;
      setPending(undefined);
    }
  }

  useEffect(() => {
    // Reopening the window must not interrupt the chat view. Only an inbox request switches back.
    const showTasks = getCurrentWindow().listen<boolean>("open-inbox", ({ payload }) => {
      if (payload) setChat(false);
    });
    const ready = getCurrentWindow().listen("task-finished", () => {
      if (!lock.current) void sync().catch(e => setError(String(e)));
    });
    void ready.then(sync).then(rows => {
      if (!rows.length && location.hash !== "#inbox") void run("runtime");
    }).catch(e => setError(String(e)));
    return () => { void showTasks.then(stop => stop()); void ready.then(stop => stop()); };
  }, []);

  return <main>
    <header>
      <img src={new URL("./pet.svg", import.meta.url).href} alt="" />
      <div><small>ENGINEER CLI</small><h1>{chat ? "AI 对话" : "任务中心"}</h1></div>
      <button onClick={() => setChat(!chat)}>{chat ? "任务中心" : "AI 对话"}</button>
    </header>
    <Chat active={chat} />
    <div hidden={chat}>
    <Inbox busy={busy} query={run} />
    <nav aria-label="快捷操作">
      {(Object.keys(actions) as Task[]).map(task =>
        <button key={task} disabled={busy} aria-pressed={(pending ?? item?.task) === task}
          onClick={() => void run(task)}>
          {actions[task][0]}<code>{actions[task][1]}</code>
        </button>)}
    </nav>
    {error && <p role="alert">{error}</p>}
    {pending ? <section><h2>正在查询{actions[pending][0]}…</h2></section> : item &&
      <section>
        <h2>{actions[item.task][0]}
          <small className={item.state}>{labels[item.state]}{item.state !== "running" && " · " + item.ms + " ms"}</small>
          <button disabled={busy} onClick={() => void run(item.task)}>{item.state === "error" ? "重试" : "重新查询"}</button>
        </h2>
        <Details item={item} />
      </section>}
    <h2>最近任务<small>本次运行 · {log.length} / 20</small></h2>
    <div className="history">
      {log.map(row => <button key={row.id} disabled={busy} aria-pressed={item?.id === row.id}
        onClick={() => { select(row.id); document.querySelector("section")?.scrollIntoView({ block: "nearest" }); }}>
        <time>{new Date(row.at).toLocaleTimeString("zh-CN")}</time>{actions[row.task][0]}
        <small className={row.state}>{labels[row.state]}</small>
      </button>)}
    </div>
    </div>
  </main>;
}

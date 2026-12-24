import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { setupPet } from "./petWindow";
import "./style.css";

type Status = {
  version: string;
  nodeVersion: string;
  platform: string;
  architecture: string;
  checkedAt: string;
};

const badges = { idle: "", sleep: "zᶻ", working: "↻", success: "✓", error: "!" };
type Activity = keyof typeof badges;

function Pet() {
  const [activity, setActivity] = useState<Activity>("idle");
  useEffect(() => {
    let timer: number;
    let state: Activity = "idle";
    function change(next: Activity) {
      window.clearTimeout(timer);
      state = next;
      setActivity(next);
      if (next === "idle") timer = window.setTimeout(() => change("sleep"), 60_000);
      else if (next !== "sleep") {
        timer = window.setTimeout(() => change("idle"), next === "working" ? 12_000 : 3200);
      }
    }
    change("idle");
    const unlisten = getCurrentWindow().listen<Activity>("pet-activity", ({ payload }) => change(payload));
    void setupPet().catch(console.error);
    function wake() {
      if (state === "idle" || state === "sleep") change("idle");
    }
    document.documentElement.addEventListener("pointerenter", wake);
    return () => {
      window.clearTimeout(timer);
      document.documentElement.removeEventListener("pointerenter", wake);
      void unlisten.then(stop => stop());
    };
  }, []);
  const start = useRef<{ x: number; y: number } | null>(null);
  const dragged = useRef(false);
  return (
    <button className={"pet " + activity} title="小跃 · 点击查看本机环境，拖动可移动"
      onPointerDown={event => {
        if (event.button !== 0) return;
        dragged.current = false;
        start.current = { x: event.screenX, y: event.screenY };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={event => {
        const point = start.current;
        if (!point || !(event.buttons & 1)) return;
        if (Math.hypot(event.screenX - point.x, event.screenY - point.y) < 5) return;
        start.current = null;
        dragged.current = true;
        void getCurrentWindow().startDragging();
      }}
      onLostPointerCapture={() => { start.current = null; }}
      onClick={event => {
        if (event.detail === 0 || !dragged.current) void invoke("show_status");
      }}>
      <img src={new URL("./pet.svg", import.meta.url).href} draggable={false} alt="小跃" />
      {badges[activity] && <b aria-hidden="true">{badges[activity]}</b>}
    </button>
  );
}

function Environment() {
  const [data, setData] = useState<Status>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  async function refresh() {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      setData(await invoke<Status>("runtime_status"));
    } catch (reason) {
      setData(undefined);
      setError(String(reason));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  useEffect(() => {
    void refresh();
  }, []);
  return (
    <main>
      <header>
        <img src={new URL("./pet.svg", import.meta.url).href} alt="" />
        <div><small>ENGINEER CLI</small><h1>本机环境</h1></div>
        <span aria-live="polite" className={error ? "warn" : ""}>
          {busy ? "检查中" : error ? "需处理" : data ? "已就绪" : "待检查"}
        </span>
      </header>
      {error ? <p role="alert">{error}</p> : <dl>
        <dt>CLI 版本</dt><dd>{data?.version ?? "—"}</dd>
        <dt>Node.js</dt><dd>{data?.nodeVersion ?? "—"}</dd>
        <dt>系统架构</dt><dd>{data ? data.platform + " / " + data.architecture : "—"}</dd>
        <dt>检查时间</dt><dd>{data ? new Date(data.checkedAt).toLocaleTimeString("zh-CN") : "—"}</dd>
      </dl>}
      <button className="refresh" disabled={busy} onClick={refresh}>
        {busy ? "正在读取…" : error ? "重试" : "重新检查"}
      </button>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  location.hash === "#status" ? <Environment /> : <Pet />
);

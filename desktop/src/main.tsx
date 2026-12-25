import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { setupPet } from "./petWindow";
import "./style.css";

import { Settings } from "./Settings";
import { Chat } from "./Chat";
import { Inbox } from "./Inbox";
import { TaskCenter } from "./TaskCenter";

const badges = { idle: "", sleep: "zᶻ", working: "↻", success: "✓", error: "!" };
type Activity = keyof typeof badges;

function Pet() {
  const [notice, setNotice] = useState("");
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
        // run_task always reports success or error. A manual task may first wait for a background
        // check to release the CLI, so "working" only falls back to idle as a safety net.
        timer = window.setTimeout(() => change("idle"), next === "working" ? 60_000 : 3200);
      }
    }
    change("idle");
    const unlisten = getCurrentWindow().listen<Activity>("pet-activity", ({ payload }) => change(payload));
    let dismiss: number;
    const messages = getCurrentWindow().listen<string>("notice", ({ payload }) => {
      window.clearTimeout(dismiss);
      setNotice(payload);
      if (payload) dismiss = window.setTimeout(() => setNotice(""), 8000);
    });
    // The monitor only needs the bubble listener. A layout failure must not stop background checks.
    void Promise.all([messages, setupPet().catch(console.error)])
      .then(() => invoke("monitor_ready")).catch(console.error);
    function wake() {
      if (state === "idle" || state === "sleep") change("idle");
    }
    document.documentElement.addEventListener("pointerenter", wake);
    return () => {
      window.clearTimeout(timer);
      document.documentElement.removeEventListener("pointerenter", wake);
      window.clearTimeout(dismiss);
      void messages.then(stop => stop());
      void unlisten.then(stop => stop());
    };
  }, []);
  const start = useRef<{ x: number; y: number } | null>(null);
  const dragged = useRef(false);
  return (
    <button className={"pet " + activity} title={notice || "小跃 · 点击打开 AI 对话，拖动可移动"}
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
        if (event.detail === 0 || !dragged.current) {
          void invoke("show_status", { page: notice && (event.target as HTMLElement).closest(".notice") ? "inbox" : "chat" });
          setNotice("");
        }
      }}>
      <img src={new URL("./pet.svg", import.meta.url).href} draggable={false} alt="小跃" />
      {notice && <span className="notice" role="status">{notice}</span>}
      {badges[activity] && <b aria-hidden="true">{badges[activity]}</b>}
    </button>
  );
}

function AssistantWindow() {
  const label = getCurrentWindow().label;
  if (label === "pet") return <Pet />;
  if (label === "settings") return <Settings />;

  const pages = {
    chat: { title: "AI 对话", content: <Chat />, next: "status" },
    status: { title: "任务中心", content: <TaskCenter />, next: "inbox" },
    inbox: { title: "消息中心", content: <Inbox />, next: "notifications" },
  } as const;
  if (label !== "chat" && label !== "status" && label !== "inbox") return null;
  const { title, content, next } = pages[label];
  return <main>
    <header>
      <img src={new URL("./pet.svg", import.meta.url).href} alt="" />
      <div><small>ENGINEER CLI</small><h1>{title}</h1></div>
      <button onClick={() => void invoke("show_status", {page: next})}>
        {next === "notifications" ? "通知设置" : pages[next].title}
      </button>
    </header>
    {content}
  </main>;
}

createRoot(document.getElementById("root")!).render(<AssistantWindow />);

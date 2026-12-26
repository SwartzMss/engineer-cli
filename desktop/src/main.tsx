import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { setupPet } from "./petWindow";
import "./style.css";
import "./panels.css";

import { Character, characters, type CharacterId } from "./characters";
import { Automation } from "./Automation";
import { Settings } from "./Settings";
import { Chat } from "./Chat";
import { Inbox } from "./Inbox";

// Replace WebView2's browser menu before any of the windows render.
document.addEventListener("contextmenu", event => {
  event.preventDefault();
  const { label } = getCurrentWindow();
  const editable = event.target instanceof HTMLTextAreaElement && !event.target.disabled;
  if (label === "pet" || (label === "chat" && (editable || window.getSelection()?.toString()))) {
    void invoke("context_menu", { editable }).catch(console.error);
  }
});

function Pet() {
  const [notice, setNotice] = useState("");
  const [character,setCharacter] = useState<CharacterId>("robot");
  const [thinking,setThinking] = useState(false);
  const [dragging,setDragging] = useState(false);
  const [sleeping, setSleeping] = useState(false);
  useEffect(() => {
    let timer: number;
    function wake() {
      window.clearTimeout(timer);
      setSleeping(false);
      timer = window.setTimeout(() => setSleeping(true), 60_000);
    }
    wake();
    const activity = getCurrentWindow().listen<boolean>("thinking", ({payload}) => {
      setThinking(payload);
      wake();
    });
    let dismiss: number;
    const messages = getCurrentWindow().listen<string>("notice", ({ payload }) => {
      window.clearTimeout(dismiss);
      setNotice(payload);
      if (payload) dismiss = window.setTimeout(() => setNotice(""), 8000);
    });
    // The monitor only needs the bubble listener. A layout failure must not stop background checks.
    void Promise.all([messages, setupPet(id => { setCharacter(id); wake(); }).catch(console.error)])
      .then(() => invoke("monitor_ready")).catch(console.error);
    document.documentElement.addEventListener("pointerenter", wake);
    return () => {
      window.clearTimeout(timer);
      document.documentElement.removeEventListener("pointerenter", wake);
      window.clearTimeout(dismiss);
      void activity.then(stop => stop());
      void messages.then(stop => stop());
    };
  }, []);
  const start = useRef<{ x: number; y: number } | null>(null);
  const dragged = useRef(false);
  const state = dragging ? "dragging" : thinking ? "thinking" : sleeping ? "sleep" : "idle";
  return (
    <button className={"pet " + state + " " + character} aria-label={characters[character].name} title={notice || characters[character].name + " · 点击打开 AI 对话，拖动可移动"}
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
        setDragging(true);
        void getCurrentWindow().startDragging().finally(() => setDragging(false));
      }}
      onLostPointerCapture={() => { start.current = null; }}
      onClick={event => {
        if (event.detail === 0 || !dragged.current) {
          void invoke("show_status", { page: notice && (event.target as HTMLElement).closest(".notice") ? "inbox" : "chat" });
          setNotice("");
        }
      }}>
      <Character id={character} />
      {notice && <span className="notice" role="status">{notice}</span>}
      {thinking && <b className="dots" aria-label="思考中">···</b>}
      {state === "sleep" && <b aria-hidden="true">zᶻ</b>}
    </button>
  );
}

function AssistantWindow() {
  const label = getCurrentWindow().label;
  if (label === "pet") return <Pet />;
  if (label === "settings") return <Settings />;

  if (label === "automation") return <Automation />;
  if (label === "chat") return <Chat />;
  if (label !== "inbox") return null;
  return <main>
    <header>
      <img src={new URL("./pet.svg", import.meta.url).href} alt="" />
      <div><small>ENGINEER CLI</small><h1>消息中心</h1></div>
      <button onClick={() => void invoke("show_status", {page: "notifications"})}>
        通知设置
      </button>
    </header>
    <Inbox />
  </main>;
}

createRoot(document.getElementById("root")!).render(<AssistantWindow />);

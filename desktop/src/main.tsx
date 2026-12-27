import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { setupPet } from "./petWindow";
import "./tokens.css";
import "./style.css";
import "./panels.css";

import { Character, characters, type CharacterId } from "./characters";
import { Workspace } from "./Workspace";

// Replace WebView2's browser menu before any of the windows render.
document.addEventListener("contextmenu", event => {
  event.preventDefault();
  if ((event.target as HTMLElement | null)?.closest("[data-context-menu]")) return;
  const { label } = getCurrentWindow();
  const editable = event.target instanceof HTMLTextAreaElement && !event.target.disabled;
  if (label === "pet" || (label === "main" && (editable || window.getSelection()?.toString()))) {
    void invoke("context_menu", { editable }).catch(console.error);
  }
});

type NoticeLevel = "info" | "warn" | "urgent";
type Notice = { text: string; level: NoticeLevel; page?: string };
type Alerts = { quiet: boolean; unread: number; waiting: number; failed: boolean };
const emptyAlerts: Alerts = { quiet: false, unread: 0, waiting: 0, failed: false };

function parseNotice(payload: Notice | string | null | undefined): Notice | null {
  if (!payload) return null;
  if (typeof payload === "string") return payload ? { text: payload, level: "info" } : null;
  return payload.text ? { text: payload.text, level: payload.level ?? "info", page: payload.page } : null;
}

function playChime(level: NoticeLevel) {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes = level === "urgent" ? [880, 1174.66, 1318.5] : level === "warn" ? [783.99, 659.25] : [783.99, 1046.5];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + i * 0.09);
      gain.gain.setValueAtTime(0.0001, now + i * 0.09);
      gain.gain.exponentialRampToValueAtTime(0.09, now + i * 0.09 + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.09 + 0.24);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.09);
      osc.stop(now + i * 0.09 + 0.26);
    });
    window.setTimeout(() => { void ctx.close().catch(() => {}); }, 600);
  } catch {}
}

function Pet() {
  const [notice, setNotice] = useState<Notice | null>(null);
  const [alerts, setAlerts] = useState<Alerts>(emptyAlerts);
  const [alerting, setAlerting] = useState(false);
  const [character,setCharacter] = useState<CharacterId>("robot");
  const [thinking,setThinking] = useState(false);
  const [dragging,setDragging] = useState(false);
  const [sleeping, setSleeping] = useState(false);
  const soundEnabled = useRef(true);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const hasAlert = !alerts.quiet && (alerts.waiting > 0 || alerts.unread > 0);
  const alertLevel: NoticeLevel = alerts.waiting > 0 ? "urgent" : alerts.failed ? "warn" : "info";

  useEffect(() => {
    let cancelled = false;
    const svg = buttonRef.current?.querySelector<SVGSVGElement>("svg.character");
    if (!svg) return;
    const clone = svg.cloneNode(true) as SVGSVGElement;
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    clone.setAttribute("width", "64");
    clone.setAttribute("height", "64");
    clone.querySelectorAll(".closed,.signal,.flame").forEach(el => el.setAttribute("opacity", "0"));
    const data = new XMLSerializer().serializeToString(clone);
    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      const canvas = document.createElement("canvas");
      canvas.width = 64;
      canvas.height = 64;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, 64, 64);
      const rgba = Array.from(ctx.getImageData(0, 0, 64, 64).data);
      let trayFrames: number[][] | undefined;
      if (hasAlert) {
        const dotColor = alertLevel === "urgent" ? "#ff9500" : "#ff3b30";
        // 4-frame lively bounce so unread alerts stand out immediately in the Windows system tray.
        const poses = [
          { dy: 10, sx: 1.06, sy: 0.88, rot: 0, dotR: 9.5 },
          { dy: -8, sx: 0.94, sy: 1.06, rot: -0.09, dotR: 11 },
          { dy: -5, sx: 0.98, sy: 1.02, rot: 0.09, dotR: 10.5 },
          { dy: 6, sx: 1.04, sy: 0.92, rot: 0, dotR: 9.5 },
        ];
        trayFrames = poses.map(({ dy, sx, sy, rot, dotR }) => {
          ctx.clearRect(0, 0, 64, 64);
          ctx.save();
          ctx.translate(32, 34 + dy);
          ctx.rotate(rot);
          ctx.scale(sx, sy);
          ctx.drawImage(img, -27, -27, 54, 54);
          ctx.restore();
          ctx.beginPath();
          ctx.arc(50, 14, dotR + 2.8, 0, Math.PI * 2);
          ctx.fillStyle = "#ffffff";
          ctx.fill();
          ctx.beginPath();
          ctx.arc(50, 14, dotR, 0, Math.PI * 2);
          ctx.fillStyle = dotColor;
          ctx.fill();
          return Array.from(ctx.getImageData(0, 0, 64, 64).data);
        });
      }
      void invoke("sync_character_icon", { rgba, trayFrames, width: 64, height: 64 }).catch(console.error);
    };
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(data);
    return () => { cancelled = true; };
  }, [character, hasAlert, alertLevel]);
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
    let hop: number;
    const messages = getCurrentWindow().listen<Notice | string>("notice", ({ payload }) => {
      window.clearTimeout(dismiss);
      const next = parseNotice(payload);
      setNotice(next);
      if (next) {
        wake();
        if (soundEnabled.current) playChime(next.level);
        window.clearTimeout(hop);
        setAlerting(true);
        hop = window.setTimeout(() => setAlerting(false), 1400);
        dismiss = window.setTimeout(() => setNotice(null), next.level === "urgent" ? 12_000 : 8000);
      }
    });
    const status = getCurrentWindow().listen<Alerts>("pet-alerts", ({ payload }) => {
      if (payload) setAlerts(payload);
    });
    // The monitor only needs the bubble listener. A layout failure must not stop background checks.
    void Promise.all([messages, status, setupPet((id, sound) => {
      soundEnabled.current = sound;
      setCharacter(id);
      wake();
    }).catch(console.error)])
      .then(() => invoke("monitor_ready")).catch(console.error);
    document.documentElement.addEventListener("pointerenter", wake);
    return () => {
      window.clearTimeout(timer);
      document.documentElement.removeEventListener("pointerenter", wake);
      window.clearTimeout(dismiss);
      window.clearTimeout(hop);
      void activity.then(stop => stop());
      void messages.then(stop => stop());
      void status.then(stop => stop());
    };
  }, []);
  const start = useRef<{ x: number; y: number } | null>(null);
  const dragged = useRef(false);
  const pressedInbox = useRef(false);
  const state = dragging ? "dragging" : thinking ? "thinking" : sleeping ? "sleep" : "idle";
  const alertLabel = alerts.waiting > 0 ? "!" : alerts.unread > 9 ? "9+" : String(alerts.unread);
  const name = characters[character].name;
  const tooltip = notice
    ? notice.text + (notice.page?.startsWith("chat") ? " · 点击气泡查看对话" : " · 点击气泡查看最新动态")
    : hasAlert
      ? alerts.waiting > 0
        ? `${name} · ${alerts.waiting} 项待授权，点击角标查看`
        : `${name} · ${alerts.unread} 条自动化未读动态，点击角标查看`
      : name + " · 点击打开 AI 对话，拖动可移动";
  return (
    <button ref={buttonRef} className={"pet " + state + " " + character + (alerting ? " alerting" : "") + (hasAlert ? " has-alert" : "")} aria-label={name} title={tooltip}
      onPointerDown={event => {
        if (event.button !== 0) return;
        dragged.current = false;
        const target = event.target as HTMLElement;
        pressedInbox.current = Boolean(target.closest(".notice") || target.closest(".alert-badge"));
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
          const target = event.target as HTMLElement;
          const clickedNotice = event.detail > 0
            ? Boolean(target.closest(".notice"))
            : Boolean(notice);
          const openInbox = event.detail > 0
            ? pressedInbox.current || Boolean(target.closest(".notice") || target.closest(".alert-badge"))
            : Boolean(notice);
          pressedInbox.current = false;
          const dest = clickedNotice && notice?.page ? notice.page : openInbox ? "inbox" : "chat";
          void invoke("show_status", { page: dest });
          setNotice(null);
        }
      }}>
      <Character id={character} />
      {notice && <span className="notice" data-level={notice.level} role="status">{notice.text}</span>}
      {hasAlert && <b className="alert-badge" data-level={alertLevel}
        aria-label={alerts.waiting > 0 ? `${alerts.waiting} 项待授权` : `${alerts.unread} 条未读消息`}>{alertLabel}</b>}
      {thinking && <b className={hasAlert ? "dots secondary" : "dots"} aria-label="思考中">···</b>}
      {state === "sleep" && <b className={hasAlert ? "secondary" : undefined} aria-hidden="true">zᶻ</b>}
    </button>
  );
}

function AssistantWindow() {
  const label = getCurrentWindow().label;
  if (label === "pet") return <Pet />;
  if (label === "main") return <Workspace />;
  return null;
}

createRoot(document.getElementById("root")!).render(<AssistantWindow />);

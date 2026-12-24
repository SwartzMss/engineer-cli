import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

type Source = "skills" | "updates";
type Message = { id: number; task: Source; title: string; text: string; at: number; read: boolean };
type Snapshot = { enabled: boolean; quiet: boolean; last: number | null; messages: Message[] };

export function Inbox({ busy, query }: { busy: boolean; query: (task: Source) => void }) {
  const [open, setOpen] = useState(location.hash === "#inbox");
  const [box, setBox] = useState<Snapshot>({ enabled: false, quiet: false, last: null, messages: [] });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const unread = box.messages.filter(msg => !msg.read).length;

  useEffect(() => {
    const win = getCurrentWindow();
    function refresh() {
      void invoke<Snapshot>("inbox_state").then(setBox).catch(e => setError(String(e)));
    }
    const changed = win.listen("inbox-changed", refresh);
    const focus = win.listen<boolean>("open-inbox", ({ payload }) => {
      setOpen(payload);
      window.scrollTo(0, 0);
    });
    void changed.then(refresh).catch(e => setError(String(e)));
    return () => { for (const ready of [changed, focus]) void ready.then(stop => stop()); };
  }, []);

  async function change(action: "read" | "toggle" | "quiet") {
    setSaving(true);
    setError("");
    try {
      setBox(await invoke<Snapshot>("inbox_action", { action }));
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  }

  return <aside className="inbox">
    <button className="summary" aria-expanded={open} onClick={() => setOpen(!open)}>
      消息中心 <strong>{unread ? unread + " 条未读" : ""}</strong>
      <small>{box.quiet && "免打扰 · "}{box.enabled ? "每 15 分钟" : "定时检查已关"} {open ? "▴" : "▾"}</small>
    </button>
    {open && <div className="messages">
      <div className="controls">
        <button disabled={saving} aria-pressed={box.enabled} onClick={() => change("toggle")}>
          {box.enabled ? "停止定时检查" : "开启定时检查"}
        </button>
        <button disabled={saving} aria-pressed={box.quiet} onClick={() => change("quiet")}>
          免打扰{box.quiet ? " · 开" : " · 关"}
        </button>
        <button disabled={saving || !unread} onClick={() => change("read")}>全部已读</button>
      </div>
      <p>每 15 分钟读取 TRAE 技能和本机更新记录。免打扰时只收消息。</p>
      <small>{box.last ? "上次检查 " + new Date(box.last).toLocaleString("zh-CN") :
        box.enabled ? "正在检查…" : "开启后立即检查一次"}</small>
      {error && <p role="alert">{error}</p>}
      {!box.messages.length && <p>暂无消息</p>}
      <div className="feed">{box.messages.map(msg => <article key={msg.id}>
        <button disabled={busy} onClick={() => { setOpen(false); query(msg.task); }}>
          {msg.task === "skills" ? "查看技能" : "查看更新"}
        </button>
        <b>{!msg.read && "● "}{msg.title}</b>
        <p>{msg.text}</p>
        <time>{new Date(msg.at).toLocaleString("zh-CN")}</time>
      </article>)}</div>
    </div>}
  </aside>;
}

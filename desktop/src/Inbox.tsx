import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

type Source = "skills" | "updates";
type Message = { id: number; task: Source; title: string; text: string; at: number; read: boolean };
type Snapshot = { messages: Message[] };

export function Inbox() {
  const [box, setBox] = useState<Snapshot>();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const win = getCurrentWindow();
    function refresh() {
      void invoke<Snapshot>("inbox_state").then(setBox).catch(e => setError(String(e)));
    }
    const changed = win.listen("inbox-changed", refresh);
    void changed.then(refresh).catch(e => setError(String(e)));
    return () => { void changed.then(stop => stop()); };
  }, []);

  async function change(task?: Source) {
    setSaving(true);
    setError("");
    try {
      if (task) await invoke("show_status", { page: task === "skills" ? "skills" : "about" });
      else setBox(await invoke<Snapshot>("inbox_action", { action: "read" }));
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  }

  if (!box?.messages.length) {
    if (error) return <p role="alert">{error}</p>;
    return box ? <p className="inbox-empty" role="status">暂无未读消息</p> : null;
  }

  const unread = box.messages.filter(msg => !msg.read).length;
  return <section className="inbox messages">
      {unread > 0 && <div className="controls">
        <strong>{unread} 条未读</strong>
        <button disabled={saving} onClick={() => void change()}>全部已读</button>
      </div>}
      {error && <p role="alert">{error}</p>}
      <div className="feed">{box.messages.map(msg => <article key={msg.id}>
        <button disabled={saving} onClick={() => void change(msg.task)}>
          {msg.task === "skills" ? "查看技能" : "查看更新"}
        </button>
        <b>{!msg.read && "● "}{msg.title}</b>
        <p>{msg.text}</p>
        <time>{new Date(msg.at).toLocaleString("zh-CN")}</time>
      </article>)}</div>
  </section>;
}

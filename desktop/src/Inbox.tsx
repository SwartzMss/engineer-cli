import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

type Source = "skills" | "updates";
type Message = { id: number; task: Source; title: string; text: string; at: number; read: boolean };
type Snapshot = { enabled: boolean; quiet: boolean; last: number | null; messages: Message[] };

export function Inbox() {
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
    void changed.then(refresh).catch(e => setError(String(e)));
    return () => { void changed.then(stop => stop()); };
  }, []);

  async function change(task?: Source) {
    setSaving(true);
    setError("");
    try {
      if (task) await invoke("run_task", { task });
      else setBox(await invoke<Snapshot>("inbox_action", { action: "read" }));
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  }

  return <section className="inbox messages">
      <div className="controls">
        <strong>{unread ? unread + " 条未读" : "没有未读消息"}</strong>
        <button disabled={saving || !unread} onClick={() => void change()}>全部已读</button>
      </div>
      <p>{box.enabled ? "每 15 分钟检查一次" : "定时检查已关闭"}{box.quiet && " · 免打扰"}</p>
      <small>{box.last ? "上次检查 " + new Date(box.last).toLocaleString("zh-CN") :
        box.enabled ? "正在检查…" : "可在通知设置中开启检查"}</small>
      {error && <p role="alert">{error}</p>}
      {!box.messages.length && <p>暂无消息</p>}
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

import { useEffect, useRef, useState } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import "./chat.css";

type Entry = { role: "user" | "assistant"; content: string; tool?: string };
type Settings = { base: string; model: string };
type Answer = { content: string; tool: string };
const configKey = "assistant.model.v1";
const historyKey = "assistant.chat.v1";
const names: Record<string,string> = {
  runtime: "本机环境", skills: "TRAE 技能", updates: "自动更新状态", themes: "PPT 主题",
};

function saved() {
  try {
    const config = JSON.parse(localStorage.getItem(configKey) ?? "null");
    if (typeof config?.base === "string" && typeof config.model === "string") return config as Settings;
  } catch { /* Storage may be unavailable. */ }
  return { base: "", model: "" };
}

function history(config: Settings): Entry[] {
  try {
    const data = JSON.parse(localStorage.getItem(historyKey) ?? "null");
    if (data?.base === config.base && data.model === config.model && Array.isArray(data.rows) &&
        data.rows.every((m: Entry) => ["user","assistant"].includes(m.role) && typeof m.content === "string")) {
      return data.rows.slice(-20);
    }
  } catch { /* Start with a clean session. */ }
  return [];
}

export function Chat({ active }: { active: boolean }) {
  const [config, setConfig] = useState(saved);
  const [base, setBase] = useState(config.base);
  const [model, setModel] = useState(config.model);
  const [key, setKey] = useState("");
  const [tools, setTools] = useState(false);
  const [editing, edit] = useState(!config.model);
  const [rows, setRows] = useState(() => history(config));
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState("");
  const [partial, setPartial] = useState("");
  const [tool, setTool] = useState("");
  const [error, setError] = useState("");
  const feed = useRef<HTMLDivElement>(null);
  const changed = config.base !== base.trim() || config.model !== model.trim();

  useEffect(() => {
    if (active && feed.current) feed.current.scrollTop = feed.current.scrollHeight;
  }, [active, partial, pending, rows]);

  function clear() {
    setRows([]);
    setError("");
    try { localStorage.removeItem(historyKey); }
    catch { setError("无法清除本机记录，请检查存储权限。"); }
  }

  function save() {
    const next = { base: base.trim(), model: model.trim() };
    try {
      const url = new URL(next.base);
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
          url.search || url.hash || !next.model) throw new Error();
    } catch {
      setError("请输入 HTTP(S) 服务地址与模型名，地址中不能包含密钥、参数或片段。");
      return;
    }
    setError("");
    if (changed) clear();
    setConfig(next);
    edit(false);
    try { localStorage.setItem(configKey, JSON.stringify(next)); }
    catch { setError("设置仅本次有效，本机存储不可用。"); }
  }

  async function submit() {
    const text = draft.trim();
    if (!text || pending || editing) return;
    setPending(text);
    setDraft("");
    setPartial("");
    setError("");
    setTool("");
    let live = true;
    const events = new Channel<{ text?: string; tool?: string }>();
    events.onmessage = event => {
      if (!live) return;
      if (event.tool) { setTool(event.tool); setPartial(""); }
      if (event.text) setPartial(previous => previous + event.text);
    };
    const user: Entry = { role: "user", content: text };
    try {
      const answer = await invoke<Answer>("chat", {
        ...config, key: key.trim(), tools, events,
        messages: [...rows, user].map(({ role, content }) => ({ role, content })),
      });
      const next: Entry[] = [...rows.slice(-18), user, { role: "assistant", ...answer }];
      setRows(next);
      try { localStorage.setItem(historyKey, JSON.stringify({ ...config, rows: next })); }
      catch { setError("本次回复未保存到本机。"); }
    } catch (reason) {
      setError(String(reason));
      setDraft(text);
    } finally {
      live = false;
      setPending("");
    }
  }

  return <div className="chat" hidden={!active}>
    <div className="bar">
      <button disabled={!!pending} onClick={() => edit(true)}>{config.model || "配置模型"} · 设置</button>
      <button disabled={!!pending || !rows.length} onClick={clear}>清空对话</button>
    </div>
    {editing ? <section>
      <label>API 地址（含版本路径）<input value={base} placeholder="http://localhost:8000/v1"
        onChange={e => { setBase(e.target.value); setKey(""); setTools(false); }} /></label>
      <label>模型名<input value={model} placeholder="服务端提供的模型 ID" onChange={e => setModel(e.target.value)} /></label>
      <label>API Key（可选，仅当前窗口）<input type="password" autoComplete="off" value={key} onChange={e => setKey(e.target.value)} /></label>
      {base.toLowerCase().startsWith("http:") && <p>HTTP 明文传输，仅用于可信内网。建议使用 HTTPS。</p>}
      {changed && rows.length > 0 && <p>保存新地址或模型将清空当前对话。</p>}
      <button className="primary" onClick={save}>保存设置</button>
    </section> : <>
      <div className="thread" ref={feed}>
        {!rows.length && !pending && <p>你好，我是小跃。可以问我工程问题，或开启只读工具后查询本机状态。</p>}
        {rows.map((row, i) => <article key={i} className={row.role}>
          {row.tool && <small>已查询 · {names[row.tool]}</small>}{row.content}
        </article>)}
        {pending && <><article className="user">{pending}</article>
          <article>{tool && <small>查询 · {names[tool]}</small>}{partial || "正在生成…"}</article></>}
      </div>
      <label><input type="checkbox" checked={tools} disabled={!!pending} onChange={e => setTools(e.target.checked)} />
        允许模型查询环境、技能、更新或主题并接收摘要</label>
      <textarea value={draft} disabled={!!pending} maxLength={12000} placeholder="输入问题，Enter 发送，Shift + Enter 换行"
        onChange={e => setDraft(e.target.value)} onKeyDown={e => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void submit(); }
        }} />
      <div className="bar"><small>本机明文保留最近 10 轮，随问题发给当前模型</small>
        {pending ? <button onClick={() => void invoke("stop_chat")}>停止生成</button> :
          <button className="primary" disabled={!draft.trim()} onClick={submit}>发送</button>}</div>
    </>}
    {error && <p role="alert">{error}</p>}
  </div>;
}

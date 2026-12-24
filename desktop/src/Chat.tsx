import { useEffect, useRef, useState } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import "./chat.css";

type Entry = { role: "user" | "assistant"; content: string; tool?: string; steps?: string[] };
type Settings = { base: string; model: string };
type Preview = { action: string; skill: string; path: string; packageVersion: string };
type Answer = { content: string; steps: string[]; preview?: Preview };
const configKey = "assistant.model.v1";
const historyKey = "assistant.chat.v1";
const names: Record<string,string> = {
  load_skill: "读取技能", preview_install: "预览安装", runtime: "本机环境", skills: "TRAE 技能", updates: "自动更新状态", themes: "PPT 主题",
};

function Trace({ steps }: { steps: string[] }) {
  return steps.length ? <small>{steps.map((step,i) => {
    const [name, skill] = step.split(":");
    return [i+1+".", names[name] ?? name, skill].filter(Boolean).join(" ");
  }).join(" → ")}</small> : null;
}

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
  const [steps, setSteps] = useState<string[]>([]);
  const [skills, setSkills] = useState(false);
  const [preview, setPreview] = useState<Preview>();
  const [installing, setInstalling] = useState(false);
  const blocked = !!pending || !!preview;

  const [error, setError] = useState("");
  const feed = useRef<HTMLDivElement>(null);
  const changed = config.base !== base.trim() || config.model !== model.trim();

  useEffect(() => {
    if (active && feed.current) feed.current.scrollTop = feed.current.scrollHeight;
  }, [active, partial, pending, rows, steps, preview]);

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

  function remember(next: Entry[]) {
    setRows(next);
    try { localStorage.setItem(historyKey, JSON.stringify({ ...config, rows: next })); }
    catch { setError("本次回复未保存到本机。"); }
  }

  async function decide(approve: boolean) {
    if (!preview || installing) return;
    setInstalling(true);
    let content = "已取消安装 " + preview.skill;
    try {
      if (approve) {
        await invoke("approve_install", { preview });
        content = "已安装 " + preview.skill + " · " + preview.packageVersion;
      }
    } catch (reason) {
      content = "未确认安装结果，请重新检查 " + preview.skill;
      setError(String(reason));
    } finally {
      remember(rows.map((row, i) => i === rows.length - 1 ? { ...row, content } : row));
      setPreview(undefined);
      setInstalling(false);
    }
  }

  async function submit() {
    const text = draft.trim();
    if (!text || blocked || editing) return;
    setPending(text);
    setDraft("");
    setPartial("");
    setError("");
    setSteps([]);
    let live = true;
    const events = new Channel<{ text?: string; tool?: string }>();
    events.onmessage = event => {
      if (!live) return;
      if (event.tool) { setSteps(old => [...old, event.tool!]); setPartial(""); }
      if (event.text) setPartial(previous => previous + event.text);
    };
    const user: Entry = { role: "user", content: text };
    try {
      const answer = await invoke<Answer>("chat", {
        ...config, key: key.trim(), tools, skills: tools && skills, events,
        messages: [...rows, user].map(({ role, content }) => ({ role, content })),
      });
      const { preview: plan, steps, content } = answer;
      if (plan?.action === "install") setPreview(plan);
      remember([...rows.slice(-18), user, { role: "assistant", content, steps }]);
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
      <button disabled={blocked} onClick={() => edit(true)}>{config.model || "配置模型"} · 设置</button>
      <button disabled={blocked || !rows.length} onClick={clear}>清空对话</button>
    </div>
    {editing ? <section>
      <label>API 地址（含版本路径）<input value={base} placeholder="http://localhost:8000/v1"
        onChange={e => { setBase(e.target.value); setKey(""); setTools(false); setSkills(false); }} /></label>
      <label>模型名<input value={model} placeholder="服务端提供的模型 ID" onChange={e => setModel(e.target.value)} /></label>
      <label>API Key（可选，仅当前窗口）<input type="password" autoComplete="off" value={key} onChange={e => setKey(e.target.value)} /></label>
      {base.toLowerCase().startsWith("http:") && <p>HTTP 明文传输，仅用于可信内网。建议使用 HTTPS。</p>}
      {changed && rows.length > 0 && <p>保存新地址或模型将清空当前对话。</p>}
      <button className="primary" onClick={save}>保存设置</button>
    </section> : <>
      <div className="thread" ref={feed}>
        {!rows.length && !pending && <p>你好，我是小跃。可以问我工程问题，或开启只读工具后查询本机状态。</p>}
        {rows.map((row, i) => <article key={i} className={row.role}>
          <Trace steps={row.steps ?? (row.tool ? [row.tool] : [])} />{row.content}
        </article>)}
        {pending && <><article className="user">{pending}</article>
          <article><Trace steps={steps} />{partial || "正在生成…"}</article></>}
        {preview && <section className="approval">
          <strong>安装到 TRAE 全局技能目录</strong>
          <p>{preview.skill} · {preview.packageVersion}</p>
          <code>{preview.path}</code>
          <div className="bar">
            <button disabled={installing} onClick={() => decide(false)}>拒绝</button>
            <button className="primary" disabled={installing} onClick={() => decide(true)}>
              {installing ? "安装中…" : "确认安装"}
            </button>
          </div>
        </section>}
      </div>
      <label><input type="checkbox" checked={tools} disabled={blocked} onChange={e => { setTools(e.target.checked); setSkills(false); }} />
        允许查询环境、技能、更新或主题并接收摘要（最多 4 步）</label>
      {tools && <label><input type="checkbox" checked={skills} disabled={blocked} onChange={e => setSkills(e.target.checked)} />
        允许模型读取内置 SKILL.md、申请安装（需逐次确认）</label>}
      <textarea value={draft} disabled={blocked} maxLength={12000} placeholder="输入问题，Enter 发送，Shift + Enter 换行"
        onChange={e => setDraft(e.target.value)} onKeyDown={e => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void submit(); }
        }} />
      <div className="bar"><small>本机明文保留最近 10 轮，随问题发给当前模型</small>
        {pending ? <button onClick={() => void invoke("stop_chat")}>停止生成</button> :
          <button className="primary" disabled={blocked || !draft.trim()} onClick={submit}>发送</button>}</div>
    </>}
    {error && <p role="alert">{error}</p>}
  </div>;
}

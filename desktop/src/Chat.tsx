import { useEffect, useRef, useState } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import {getCurrentWindow} from "@tauri-apps/api/window";
import "./chat.css";

type Agent = { name: string; available: boolean };
type Answer = { text: string; tools: string[] };
type Approval = { id: number; title: string; input?: unknown; locations?: unknown };
type Update = { text?: string; tool?: string; approval?: Approval };
type Entry = { role: "user" | "assistant"; text: string; tools?: string[] };

function Message({ role, text, tools }: Entry) {
  return <article className={role}>
    {tools?.map((tool, i) => <small key={i}>{i+1}. {tool}</small>)}
    {text}
  </article>;
}

export function Chat({ active }: { active: boolean }) {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [agent, setAgent] = useState("");
  const defaultAgent = useRef("TRAE CLI");
  const sessionStarted = useRef(false);
  const [rows, setRows] = useState<Entry[]>([]);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState("");
  const [partial, setPartial] = useState("");
  const [tools, setTools] = useState<string[]>([]);
  const [approval, setApproval] = useState<Approval>();
  const [error, setError] = useState("");
  const [resetting, setResetting] = useState(false);
  const feed = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const busy = !!pending || resetting;
  const available = agents.some(a => a.name === agent && a.available);

  useEffect(() => {
    function apply(name: string) {
      defaultAgent.current = name;
      if (!sessionStarted.current) setAgent(name);
    }
    const listener = getCurrentWindow().listen<string>("default-agent", e => apply(e.payload));
    void listener.then(() => invoke<{agent:string}>("preferences"))
      .then(p => apply(p.agent)).catch(e=>setError(String(e)));
    return () => {void listener.then(stop=>stop());};
  }, []);

  useEffect(() => {
    if (!active) return;
    void invoke<Agent[]>("agents").then(setAgents).catch(e => setError(String(e)));
  }, [active]);

  useEffect(() => {
    if (active && feed.current) feed.current.scrollTop = feed.current.scrollHeight;
  }, [active, partial, pending, rows, tools, approval]);

  async function reset(next: string) {
    if (busy) return;
    setResetting(true);
    try {
      await invoke("stop_chat");
      sessionStarted.current = next !== defaultAgent.current;
      setAgent(next);
      setRows([]);
      setDraft("");
      setError("");
    } catch (e) { setError(String(e)); }
    finally { setResetting(false); }
  }

  async function decide(allow: boolean) {
    if (!approval) return;
    setApproval(undefined);
    try { await invoke("decide", { id: approval.id, allow }); }
    catch (e) { setError(String(e)); }
  }

  async function submit() {
    const text = draft.trim();
    if (!text || busy || !available) return;
    sessionStarted.current = true;
    setPending(text);
    setDraft("");
    setPartial("");
    setError("");
    setTools([]);
    let live = true;
    const events = new Channel<Update>();
    events.onmessage = event => {
      if (!live) return;
      if (event.approval) setApproval(event.approval);
      if (event.tool) setTools(old => [...old, event.tool!]);
      if (event.text) setPartial(previous => previous + event.text);
    };
    try {
      const answer = await invoke<Answer>("chat", { agent, text, events });
      setRows(old => [...old.slice(-38), { role: "user", text },
        { role: "assistant", text: answer.text || "本轮已完成", tools: answer.tools }]);
    } catch (e) {
      setError(String(e) + "。下次发送将开始新会话。");
      setDraft(text);
    } finally {
      live = false;
      setApproval(undefined);
      setPending("");
      requestAnimationFrame(() => input.current?.focus());
    }
  }

  return <div className="chat" hidden={!active}>
    <div className="bar">
      <label className="agent">ACP
        <select aria-label="对话客户端" disabled={busy} value={agent}
          onChange={e => void reset(e.target.value)}>
          {agents.map(a => <option key={a.name} value={a.name} disabled={!a.available}>
            {a.name}{!a.available && " · 未检测到"}
          </option>)}
        </select>
      </label>
      <button disabled={busy} onClick={() => void reset(defaultAgent.current)}>新对话</button>
    </div>
    <div className="thread" ref={feed} role="log" aria-label="对话消息">
      {!pending && !rows.length && <div className="welcome">
        <strong>{available ? "想让我帮你做什么？" : agents.length ? "未找到 " + agent : "正在检测本机 CLI…"}</strong>
        <p>{available ? "使用 " + agent + " 的登录状态和默认模型。对话和工具按该 CLI 的配置运行。" :
          "请安装并登录客户端，再重新打开任务中心。"}</p>
        {available && <button onClick={() => { setDraft("请用 engineer-cli 查看本机有哪些内置技能，简要介绍各自用途。"); input.current?.focus(); }}>看看本机有哪些技能 ↗</button>}
      </div>}
      {rows.map((row, i) => <Message key={i} {...row} />)}
      {pending && <>
        <Message role="user" text={pending} />
        <Message role="assistant" tools={tools} text={partial || (approval ? "等待确认" : "正在处理…")} />
      </>}
    </div>
    {approval && <section className="approval" role="alert">
      <strong>{agent} 请求授权</strong>
      <p>{approval.title}</p>
      <pre>{JSON.stringify(approval.input ?? approval.locations, null, 2)}</pre>
      <div className="bar">
        <button onClick={() => void decide(false)}>拒绝</button>
        <button className="primary" onClick={() => void decide(true)}>仅允许这次</button>
      </div>
    </section>}
    {error && <p role="alert">{error}</p>}
    <textarea ref={input} value={draft} disabled={busy || !available} maxLength={12000}
      aria-label="输入问题" placeholder="输入问题，Enter 发送，Shift + Enter 换行"
      onChange={e => setDraft(e.target.value)} onKeyDown={e => {
        if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
          e.preventDefault(); void submit();
        }
      }} />
    <div className="bar"><small>切换 CLI 或关闭窗口将结束当前会话</small>
      {pending ? <button onClick={() => void invoke("stop_chat").catch(e => setError(String(e)))}>停止生成</button> :
        <button className="primary" disabled={busy || !available || !draft.trim()} onClick={() => void submit()}>发送</button>}
    </div>
  </div>;
}

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import { readTurns, type Conversation } from "./ChatHistory";
import { Character, characters, type CharacterId } from "./characters";

type Agent = { name: string; available: boolean };
type Answer = { conversation: number | null; text: string; tools: string[] };
type Approval = { id: number; title: string; input?: unknown; locations?: unknown };
type Update = { text?: string; tool?: string; approval?: Approval };
type Entry = { role: "user" | "assistant"; text: string; tools?: string[] };
type Alerts = { quiet: boolean; unread: number; waiting: number; failed: boolean };

export type ChatHandle = {
  openConversation: (c: Conversation) => Promise<void>;
  reset: () => Promise<void>;
  prefill: (text: string) => void;
};

const AGENT = "TRAE CLI";

const icons = {
  sidebar: "M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5Zm6-2v18",
  bell: "M18 9a6 6 0 0 0-12 0c0 5-2 6-2 8h16c0-2-2-3-2-8M10 21h4",
  send: "M12 20V4M5 11l7-7 7 7",
  stop: "M6 6h12v12H6z",
  skills: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM17 14v6m-3-3h6",
  laptop: "M4 16V5h16v11M2 19h20",
};
function Icon({ name }: { name: keyof typeof icons }) {
  return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d={icons[name]} />
  </svg>;
}

function Message({ role, text, tools }: Entry) {
  return <article className={role}>
    {tools?.map((tool, i) => <small key={i}>{i + 1}. {tool}</small>)}
    {text}
  </article>;
}

export const Chat = forwardRef<ChatHandle, {
  character: CharacterId;
  sidebarOpen: boolean;
  alerts: Alerts;
  onToggleSidebar: () => void;
  onNavigate: (page: string) => void;
  onConversationChange: (id?: number) => void;
  onBusyChange: (busy: boolean) => void;
  onHistorySaved: () => void;
}>(function Chat({
  character,
  sidebarOpen,
  alerts,
  onToggleSidebar,
  onNavigate,
  onConversationChange,
  onBusyChange,
  onHistorySaved,
}, ref) {
  const charName = characters[character].name;
  const [checked, setChecked] = useState(false);
  const [available, setAvailable] = useState(false);
  const [conversation, setConversation] = useState<number>();
  const [readOnlyHistory, setReadOnlyHistory] = useState(false);
  const [before, setBefore] = useState(0);
  const [restoring, setRestoring] = useState(false);
  const previousHeight = useRef(0);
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
  const canSend = available && !readOnlyHistory;

  useEffect(() => { onConversationChange(conversation); }, [conversation, onConversationChange]);
  useEffect(() => { onBusyChange(busy); }, [busy, onBusyChange]);

  useEffect(() => {
    void invoke<Agent[]>("agents")
      .then(list => {
        setAvailable(list.some(a => a.name === AGENT && a.available));
        setChecked(true);
      })
      .catch(e => {
        setError(String(e));
        setChecked(true);
      });
  }, []);

  useEffect(() => {
    if (feed.current) feed.current.scrollTop = feed.current.scrollHeight - previousHeight.current;
    previousHeight.current = 0;
  }, [partial, pending, rows, tools, approval, error]);

  async function load(c: Pick<Conversation, "id" | "agent">, cursor = 0) {
    if (!cursor && conversation === c.id) return;
    const turns = await readTurns(c.id, cursor);
    const entries = turns.flatMap<Entry>(t => [
      { role: "user", text: t.question },
      { role: "assistant", text: t.answer || "本轮已完成", tools: t.tools },
    ]);
    if (cursor) {
      previousHeight.current = feed.current?.scrollHeight ?? 0;
      setRows(old => [...entries, ...old]);
    } else {
      await invoke("stop_chat");
      setConversation(c.id);
      setReadOnlyHistory(c.agent !== AGENT);
      setRows(entries);
      setRestoring(true);
      setError("");
    }
    setBefore(turns.length === 20 ? turns[0].id : 0);
  }

  async function earlier() {
    if (!conversation || busy) return;
    setResetting(true);
    try { await load({ id: conversation, agent: readOnlyHistory ? "" : AGENT }, before); }
    catch (e) { setError(String(e)); }
    finally { setResetting(false); }
  }

  async function reset() {
    if (busy) return;
    setResetting(true);
    try {
      await invoke("stop_chat");
      setRows([]);
      setConversation(undefined);
      setReadOnlyHistory(false);
      setBefore(0);
      setRestoring(false);
      if (!restoring) setDraft("");
      setError("");
      requestAnimationFrame(() => input.current?.focus());
    } catch (e) { setError(String(e)); }
    finally { setResetting(false); }
  }

  useImperativeHandle(ref, () => ({
    openConversation: load,
    reset,
    prefill(text: string) {
      setDraft(text);
      requestAnimationFrame(() => input.current?.focus());
    },
  }));

  async function decide(allow: boolean) {
    if (!approval) return;
    setApproval(undefined);
    try { await invoke("decide", { id: approval.id, allow }); }
    catch (e) { setError(String(e)); }
  }

  async function submit() {
    const text = draft.trim();
    if (!text || busy || !canSend) return;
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
      const answer = await invoke<Answer>("chat", { agent: AGENT, text, events, conversation });
      setConversation(answer.conversation ?? undefined);
      setRestoring(false);
      if (answer.conversation) onHistorySaved();
      else {
        setBefore(0);
        setError("本轮未能保存，下一条消息将开始新会话。");
      }
      setRows(old => [...old, { role: "user", text },
        { role: "assistant", text: answer.text || "本轮已完成", tools: answer.tools }]);
    } catch (e) {
      setError(String(e));
      setRestoring(!!conversation);
      setDraft(text);
    } finally {
      live = false;
      setApproval(undefined);
      setPending("");
      requestAnimationFrame(() => input.current?.focus());
    }
  }

  function suggest(text: string) {
    setDraft(text);
    input.current?.focus();
  }

  const hasAlert = !alerts.quiet && (alerts.waiting > 0 || alerts.unread > 0);
  const bellTitle = hasAlert
    ? alerts.waiting > 0
      ? `消息中心 · ${alerts.waiting} 项待授权`
      : `消息中心 · ${alerts.unread} 条未读消息`
    : "消息中心";

  return <main className="chat">
    {!sidebarOpen && <header className="toolbar">
      <button type="button" className="icon-btn"
        disabled={busy}
        aria-label="展开侧边栏"
        title="展开侧边栏"
        onClick={onToggleSidebar}>
        <Icon name="sidebar" />
      </button>

      <div className="toolbar-right">
        <button type="button" className="icon-btn bell-btn" aria-label={bellTitle} title={bellTitle}
          onClick={() => onNavigate("inbox")}>
          <Icon name="bell" />
          {hasAlert && <span className={"bell-dot" + (alerts.waiting > 0 ? " urgent" : "")} aria-hidden="true" />}
        </button>
        <button type="button" className="new-btn" disabled={busy} onClick={() => void reset()}>
          新建对话
        </button>
      </div>
    </header>}

    <div className="thread" ref={feed} role="log" aria-label="对话消息">
      <div className="thread-inner">
        {!pending && !rows.length && <div className="welcome">
          <Character id={character} className="welcome-char" />
          <h1>{available ? `你好，我是${charName}` : checked ? "未找到 TRAE CLI" : "正在检测 TRAE CLI…"}</h1>
          {available ? <>
            <p>今天想让我帮你做什么？</p>
            {!draft && <div className="suggestions">
              <button type="button" onClick={() => suggest("请用 engineer-cli 查看本机有哪些内置技能，简要介绍各自用途。")}><Icon name="skills" />查看技能</button>
              <button type="button" onClick={() => suggest("请用 engineer-cli system status 检查本机环境，简要说明 CLI 和 Node.js 版本。")}><Icon name="laptop" />检查环境</button>
            </div>}
          </> : checked && <p>{`请先安装并登录 TRAE CLI（traecli login），完成后重启${charName}。`}</p>}
        </div>}
        {!!before && <button type="button" className="earlier" disabled={busy} onClick={() => void earlier()}>查看更早消息</button>}
        {rows.map((row, i) => <Message key={i} {...row} />)}
        {restoring && !pending && <p className="restoreNote">
          {readOnlyHistory ? "原会话非 TRAE CLI，当前仅可查看，请新建对话继续" : available ? "发送时将尝试恢复原会话" : "未检测到 TRAE CLI，当前仅可查看"}
        </p>}
        {pending && <>
          <Message role="user" text={pending} />
          <Message role="assistant" tools={tools} text={partial || (approval ? "等待确认" : "正在处理…")} />
        </>}
        {error && <p role="alert">{error}</p>}
      </div>
    </div>

    {approval && <div className="composer-wrap"><section className="approval" role="alert">
      <div className="approval-head">
        <strong>TRAE CLI 请求授权</strong>
        <span>单次确认</span>
      </div>
      <p>{approval.title}</p>
      <pre>{JSON.stringify(approval.input ?? approval.locations, null, 2)}</pre>
      <div className="bar">
        <button type="button" className="secondary" onClick={() => void decide(false)}>拒绝</button>
        <button type="button" className="primary" onClick={() => void decide(true)}>仅允许这次</button>
      </div>
    </section></div>}

    <div className="composer-wrap">
      <div className="composer">
        <textarea ref={input} value={draft} disabled={busy || !canSend} maxLength={12000}
          aria-label="输入问题" placeholder={readOnlyHistory ? "此历史记录仅可查看，请点击新建对话…" : `给${charName}发消息…`}
          onChange={e => setDraft(e.target.value)} onKeyDown={e => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void submit();
            }
          }} />
        <div className="bar">
          <small>Enter 发送 · Shift + Enter 换行</small>
          {pending ? <button type="button" className="stop" onClick={() => void invoke("stop_chat").catch(e => setError(String(e)))}><Icon name="stop" />停止</button> :
            <button type="button" className="primary" aria-label="发送" title="发送" disabled={busy || !canSend || !draft.trim()} onClick={() => void submit()}><Icon name="send" /></button>}
        </div>
      </div>
    </div>
  </main>;
});

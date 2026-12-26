import { useEffect, useRef, useState } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ChatHistory, readTurns, type Conversation } from "./ChatHistory";
import "./chat.css";

type Agent = { name: string; available: boolean };
type Answer = { conversation:number|null; text: string; tools: string[] };
type Approval = { id: number; title: string; input?: unknown; locations?: unknown };
type Update = { text?: string; tool?: string; approval?: Approval };
type Entry = { role: "user" | "assistant"; text: string; tools?: string[] };

const icons = {
  terminal: "M4 6l6 6-6 6M12 18h8",
  bell: "M18 9a6 6 0 0 0-12 0c0 5-2 6-2 8h16c0-2-2-3-2-8M10 21h4",
  send: "M12 20V4M5 11l7-7 7 7",
  stop: "M6 6h12v12H6z",
  skills: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM17 14v6m-3-3h6",
  laptop: "M4 16V5h16v11M2 19h20",
};
function Icon({name}: {name:keyof typeof icons}) {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d={icons[name]} />
  </svg>;
}

function Message({ role, text, tools }: Entry) {
  return <article className={role}>
    {tools?.map((tool, i) => <small key={i}>{i+1}. {tool}</small>)}
    {text}
  </article>;
}

export function Chat() {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [agent, setAgent] = useState("");
  const defaultAgent = useRef("TRAE CLI");
  const sessionStarted = useRef(false);
  const [conversation,setConversation]=useState<number>();
  const [drawer,setDrawer]=useState(false);
  const [before,setBefore]=useState(0);
  const [restoring,setRestoring]=useState(false);
  const previousHeight=useRef(0);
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
    void invoke<Agent[]>("agents").then(setAgents).catch(e => setError(String(e)));
  }, []);

  useEffect(() => {
    if (feed.current) feed.current.scrollTop = feed.current.scrollHeight-previousHeight.current;
    previousHeight.current=0;
  }, [partial, pending, rows, tools, approval, error]);

  async function load(c:Pick<Conversation,"id"|"agent">, cursor=0) {
    if(!cursor && conversation===c.id){setDrawer(false);return;}
    const turns=await readTurns(c.id,cursor);
    const entries=turns.flatMap<Entry>(t=>[{role:"user",text:t.question},{role:"assistant",text:t.answer||"本轮已完成",tools:t.tools}]);
    if(cursor){
      previousHeight.current=feed.current?.scrollHeight??0;
      setRows(old=>[...entries,...old]);
    }else{
      await invoke("stop_chat");
      sessionStarted.current=true;
      setConversation(c.id);setAgent(c.agent);setRows(entries);setRestoring(true);
      setError("");setDrawer(false);
    }
    setBefore(turns.length===20?turns[0].id:0);
  }
  async function earlier(){
    if(!conversation||busy)return;
    setResetting(true);
    try{await load({id:conversation,agent},before)}
    catch(e){setError(String(e))}
    finally{setResetting(false)}
  }

  async function reset(next: string) {
    if (busy) return;
    setResetting(true);
    try {
      await invoke("stop_chat");
      sessionStarted.current = next !== defaultAgent.current;
      setAgent(next);
      setRows([]);setConversation(undefined);setBefore(0);setRestoring(false);
      if(!restoring)setDraft("");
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
      const answer = await invoke<Answer>("chat", { agent, text, events, conversation });
      setConversation(answer.conversation??undefined);setRestoring(false);
      if(!answer.conversation)setBefore(0);
      if(!answer.conversation)setError("本轮未能保存，下一条消息将开始新会话。");
      setRows(old => [...old, { role: "user", text },
        { role: "assistant", text: answer.text || "本轮已完成", tools: answer.tools }]);
    } catch (e) {
      setError(String(e));setRestoring(!!conversation);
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

  return <main className="chat">
    <header className="toolbar">
      <label title="切换客户端将结束当前会话">
        <Icon name="terminal" />
        <select aria-label="对话客户端" disabled={busy} value={agent}
          onChange={e => void reset(e.target.value)}>
          {agents.map(a => <option key={a.name} value={a.name} disabled={!a.available}>
            {a.name}{!a.available && " · 未检测到"}
          </option>)}
        </select>
      </label>
      <button disabled={busy} onClick={()=>setDrawer(true)}>历史记录</button>
      <button aria-label="消息中心" title="消息中心" onClick={() => void invoke("show_status", {page:"inbox"}).catch(e=>setError(String(e)))}>
        <Icon name="bell" />
      </button>
      <button disabled={busy} onClick={() => void reset(defaultAgent.current)}>新对话</button>
    </header>
    {drawer && <ChatHistory current={conversation} close={()=>setDrawer(false)} open={load} removed={()=>reset(defaultAgent.current)}/>}
    <div className="thread" ref={feed} role="log" aria-label="对话消息">
      {!pending && !rows.length && <div className="welcome">
        <img src={new URL("./pet.svg", import.meta.url).href} alt="" />
        <h1>{available ? "你好，我是小跃" : agents.length && agent ? "未找到 " + agent : "正在检测本机 CLI…"}</h1>
        {available ? <>
          <p>今天想让我帮你做什么？</p>
          {!draft && <div className="suggestions">
            <button onClick={() => suggest("请用 engineer-cli 查看本机有哪些内置技能，简要介绍各自用途。")}><Icon name="skills" />查看技能</button>
            <button onClick={() => suggest("请用 engineer-cli system status 检查本机环境，简要说明 CLI 和 Node.js 版本。")}><Icon name="laptop" />检查环境</button>
          </div>}
        </> : !!agents.length && agent && <p>请安装并登录客户端，或切换到其他客户端。</p>}
      </div>}
      {!!before && <button className="earlier" disabled={busy} onClick={()=>void earlier()}>查看更早消息</button>}
      {rows.map((row, i) => <Message key={i} {...row} />)}
      {restoring && !pending && <p className="restoreNote">{available?"发送时将尝试恢复原会话":"未检测到原客户端，当前仅可查看"}</p>}
      {pending && <>
        <Message role="user" text={pending} />
        <Message role="assistant" tools={tools} text={partial || (approval ? "等待确认" : "正在处理…")} />
      </>}
      {error && <p role="alert">{error}</p>}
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
    <div className="composer">
      <textarea ref={input} value={draft} disabled={busy || !available} maxLength={12000}
        aria-label="输入问题" placeholder="给小跃发消息…"
        onChange={e => setDraft(e.target.value)} onKeyDown={e => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault(); void submit();
          }
        }} />
      <div className="bar">
        <small>Enter 发送 · Shift + Enter 换行</small>
        {pending ? <button className="stop" onClick={() => void invoke("stop_chat").catch(e => setError(String(e)))}><Icon name="stop" />停止</button> :
          <button className="primary" aria-label="发送" title="发送" disabled={busy || !available || !draft.trim()} onClick={() => void submit()}><Icon name="send" /></button>}
      </div>
    </div>
  </main>;
}

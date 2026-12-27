import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ChatThreadList, readTurns, type Conversation } from "./ChatHistory";
import { Character, characters, type CharacterId } from "./characters";
import { PermissionButton } from "./PermissionPicker";
import { AgentGlyph } from "./Agents";
import { basename, extractArtifactPaths, openLocalArtifact } from "./artifacts";
import type { ActiveChatRun, AgentProfile } from "./agentsStore";

type AgentBin = { name: string; available: boolean };
type Entry = { role: "user" | "assistant"; text: string; tools?: string[] };
type ChatFinishedEvent = {
  runKey: string;
  conversation?: number | null;
  persona?: string;
  title?: string;
  text?: string;
  tools?: string[];
  error?: string;
};

export type ChatHandle = {
  openConversation: (c: Conversation) => Promise<void>;
  openActiveRun: (run: ActiveChatRun) => Promise<void>;
  startWithAgent: (agent: AgentProfile) => void;
  prefill: (text: string, agentId?: string) => void;
  reset: () => void;
};

const AGENT = "TRAE CLI";
const LAST_REPO_KEY = "agents.lastRepo.v1";

function loadLastRepo() {
  try {
    return localStorage.getItem(LAST_REPO_KEY) ?? "";
  } catch {
    return "";
  }
}

function saveLastRepo(path: string) {
  try {
    if (path.trim()) localStorage.setItem(LAST_REPO_KEY, path.trim());
  } catch {}
}

const icons = {
  send: "M12 20V4M5 11l7-7 7 7",
  stop: "M6 6h12v12H6z",
  folder: "M3 6.5A1.5 1.5 0 0 1 4.5 5h4l1.8 2H19.5A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5v-11Z",
  file: "M6 3h7l5 5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Zm7 0v5h5",
};

function Icon({ name }: { name: keyof typeof icons }) {
  return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d={icons[name]} />
  </svg>;
}

function Message({ role, text, tools, onOpenError }: Entry & { onOpenError: (msg: string) => void }) {
  const artifacts = role === "assistant" ? extractArtifactPaths(text) : [];
  return <article className={role}>
    {!!tools?.length && <details className="msg-steps">
      <summary>执行轨迹 · {tools.length} 步</summary>
      <ol>
        {tools.map((tool, i) => <li key={`${i}-${tool}`}>{tool}</li>)}
      </ol>
    </details>}
    <div className="msg-body">{text}</div>
    {artifacts.length > 0 && <div className="msg-artifacts">
      {artifacts.map(path => <button type="button" key={path} className="artifact-pill" title={path}
        onClick={() => void openLocalArtifact(path).catch(e => onOpenError(String(e)))}>
        <Icon name="file" />
        <span>打开 {basename(path)}</span>
      </button>)}
    </div>}
  </article>;
}

export const Chat = forwardRef<ChatHandle, {
  character: CharacterId;
  agents: AgentProfile[];
  activeRuns: ActiveChatRun[];
  refreshKey: number;
  contextOpen: boolean;
  onNavigate: (page: string) => void;
  onHistorySaved: () => void;
}>(function Chat({
  character,
  agents,
  activeRuns,
  refreshKey,
  contextOpen,
  onNavigate,
  onHistorySaved,
}, ref) {
  const charName = characters[character].name;
  const [checked, setChecked] = useState(false);
  const [available, setAvailable] = useState(false);
  const [conversation, setConversation] = useState<number>();
  const [currentRunKey, setCurrentRunKey] = useState<string>();
  const [personaId, setPersonaId] = useState("general");
  const [repo, setRepo] = useState(() => loadLastRepo());
  const [pickingFolder, setPickingFolder] = useState(false);
  const [readOnlyHistory, setReadOnlyHistory] = useState(false);
  const [before, setBefore] = useState(0);
  const [restoring, setRestoring] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const previousHeight = useRef(0);
  const [rows, setRows] = useState<Entry[]>([]);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const feed = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  const viewStateRef = useRef({ conversation, currentRunKey });
  viewStateRef.current = { conversation, currentRunKey };

  const currentAgent = agents.find(a => a.id === personaId) ?? agents[0];
  const liveRun = activeRuns.find(r =>
    (currentRunKey && r.runKey === currentRunKey) ||
    (conversation != null && r.conversation === conversation)
  );
  const busyHere = !!liveRun || loadingOlder;
  const canSend = available && !readOnlyHistory;

  useEffect(() => {
    void invoke<AgentBin[]>("agents")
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
    const win = getCurrentWindow();
    const stopFinished = win.listen<ChatFinishedEvent>("chat-finished", ({ payload }) => {
      if (!payload) return;
      const cur = viewStateRef.current;
      const matchesCurrent =
        (cur.currentRunKey && payload.runKey === cur.currentRunKey) ||
        (cur.conversation != null && payload.conversation === cur.conversation);
      if (!matchesCurrent) return;

      if (payload.error) {
        setError(payload.error);
        setCurrentRunKey(undefined);
        return;
      }
      if (payload.conversation != null) {
        setConversation(payload.conversation);
        setRestoring(false);
        onHistorySaved();
        void readTurns(payload.conversation, 0).then(turns => {
          setRows(turns.flatMap<Entry>(t => [
            { role: "user", text: t.question },
            { role: "assistant", text: t.answer || "本轮已完成", tools: t.tools },
          ]));
          setBefore(turns.length === 20 ? turns[0].id : 0);
        }).catch(() => {});
      } else if (payload.text != null) {
        setRows(old => [...old, { role: "assistant", text: payload.text || "本轮已完成", tools: payload.tools }]);
      }
      setCurrentRunKey(undefined);
      requestAnimationFrame(() => input.current?.focus());
    });
    return () => { void stopFinished.then(off => off()); };
  }, [onHistorySaved]);

  useEffect(() => {
    if (feed.current) {
      feed.current.scrollTop = feed.current.scrollHeight - previousHeight.current;
    }
    previousHeight.current = 0;
  }, [rows, liveRun?.partial, liveRun?.tools.length, liveRun?.approval, error]);

  async function load(c: Pick<Conversation, "id" | "agent" | "persona" | "repo">, cursor = 0) {
    if (!cursor && conversation === c.id && !currentRunKey) return;
    const turns = await readTurns(c.id, cursor);
    const entries = turns.flatMap<Entry>(t => [
      { role: "user", text: t.question },
      { role: "assistant", text: t.answer || "本轮已完成", tools: t.tools },
    ]);
    if (cursor) {
      previousHeight.current = feed.current?.scrollHeight ?? 0;
      setRows(old => [...entries, ...old]);
    } else {
      setConversation(c.id);
      const activeForConv = activeRuns.find(r => r.conversation === c.id);
      setCurrentRunKey(activeForConv?.runKey);
      setPersonaId(c.persona || "general");
      if (c.repo) setRepo(c.repo);
      setReadOnlyHistory(c.agent !== AGENT);
      setRows(entries);
      setRestoring(!activeForConv);
      setError("");
    }
    setBefore(turns.length === 20 ? turns[0].id : 0);
  }

  async function openActiveRun(run: ActiveChatRun) {
    setError("");
    setPersonaId(run.persona || "general");
    if (run.repo) setRepo(run.repo);
    setReadOnlyHistory(false);
    setCurrentRunKey(run.runKey);
    if (run.conversation != null) {
      setConversation(run.conversation);
      const turns = await readTurns(run.conversation, 0);
      setRows(turns.flatMap<Entry>(t => [
        { role: "user", text: t.question },
        { role: "assistant", text: t.answer || "本轮已完成", tools: t.tools },
      ]));
      setBefore(turns.length === 20 ? turns[0].id : 0);
      setRestoring(false);
    } else {
      setConversation(undefined);
      setRows([]);
      setBefore(0);
      setRestoring(false);
    }
  }

  function startWithAgent(agent: AgentProfile) {
    setConversation(undefined);
    setCurrentRunKey(undefined);
    setPersonaId(agent.id);
    setReadOnlyHistory(false);
    setRows([]);
    setBefore(0);
    setRestoring(false);
    setError("");
    requestAnimationFrame(() => input.current?.focus());
  }

  function reset() {
    setConversation(undefined);
    setCurrentRunKey(undefined);
    setPersonaId("general");
    setReadOnlyHistory(false);
    setRows([]);
    setBefore(0);
    setRestoring(false);
    setError("");
    requestAnimationFrame(() => input.current?.focus());
  }

  function prefill(text: string, agentId?: string) {
    setConversation(undefined);
    setCurrentRunKey(undefined);
    if (agentId) setPersonaId(agentId);
    setReadOnlyHistory(false);
    setRows([]);
    setBefore(0);
    setRestoring(false);
    setError("");
    setDraft(text);
    requestAnimationFrame(() => input.current?.focus());
  }

  async function earlier() {
    if (!conversation || busyHere) return;
    setLoadingOlder(true);
    try {
      await load({ id: conversation, agent: readOnlyHistory ? "" : AGENT, persona: personaId, repo }, before);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoadingOlder(false);
    }
  }

  useImperativeHandle(ref, () => ({
    openConversation: load,
    openActiveRun,
    startWithAgent,
    prefill,
    reset,
  }));

  async function pickRepoFolder() {
    if (pickingFolder) return;
    setPickingFolder(true);
    setError("");
    try {
      const picked = await invoke<string | null>("pick_folder", {
        title: "选择目标本地仓库文件夹",
        initial: repo.trim() || null,
      });
      if (picked) {
        setRepo(picked);
        saveLastRepo(picked);
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setPickingFolder(false);
    }
  }

  async function decide(allow: boolean) {
    if (!liveRun?.approval) return;
    try {
      await invoke("decide", { id: liveRun.approval.id, allow });
    } catch (e) {
      setError(String(e));
    }
  }

  async function submit() {
    const text = draft.trim();
    if (!text || busyHere || !canSend) return;
    if (currentAgent?.needsRepo && repo.trim()) saveLastRepo(repo);
    const rk = conversation != null ? `conv-${conversation}` : `draft-${Date.now()}`;
    setDraft("");
    setError("");
    setCurrentRunKey(rk);
    try {
      await invoke("chat", {
        agent: AGENT,
        persona: currentAgent?.id ?? "general",
        repo: currentAgent?.needsRepo ? repo.trim() : "",
        runKey: rk,
        conversation: conversation ?? null,
        text,
      });
    } catch (e) {
      setCurrentRunKey(undefined);
      setDraft(text);
      setError(String(e));
    }
  }

  const showConversationHeader = rows.length > 0 || !!liveRun;
  const showRepoBar = !!currentAgent?.needsRepo && !showConversationHeader && available;
  const composerPlaceholder = readOnlyHistory
    ? "此历史记录仅可查看，请点击新建对话…"
    : currentAgent
      ? `给「${currentAgent.name}」发消息…`
      : `给${charName}发消息…`;

  return <div className="mc-view">
    <div className={"mc-split" + (contextOpen ? "" : " sidebar-hidden")}>
      {contextOpen && <ChatThreadList
        agents={agents}
        activeRuns={activeRuns}
        current={conversation}
        currentRunKey={liveRun?.runKey ?? currentRunKey}
        refreshKey={refreshKey}
        open={load}
        openRun={openActiveRun}
        createNew={reset}
        removed={reset}
      />}

      <div className="mc-canvas">
        <div className="mc-topbar">
          <div className="mc-topbar-left">
            {currentAgent && <div className="chat-agent-bar">
              <AgentGlyph id={currentAgent.id} avatar={currentAgent.avatar} />
              <div className="chat-agent-meta">
                {!showConversationHeader && agents.length > 1 ? <select
                  className="chat-agent-select"
                  aria-label="切换对话 Agent"
                  value={currentAgent.id}
                  onChange={e => setPersonaId(e.target.value)}>
                  {agents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select> : <strong>{currentAgent.name}</strong>}
                <span>{currentAgent.skills.length ? currentAgent.skills.join(" · ") : "TRAE CLI"}{currentAgent.needsRepo && repo ? ` · ${basename(repo)}` : ""}</span>
              </div>
              {liveRun && <span className="chat-live-pill"><i aria-hidden="true" />后台运行中</span>}
            </div>}
          </div>
          <div className="mc-topbar-right">
            {(showConversationHeader || !contextOpen) && <button type="button" className="mc-btn-secondary" onClick={reset}>新建对话</button>}
          </div>
        </div>

        <main className="chat">
          <div className="thread" ref={feed} role="log" aria-label="对话消息">
            <div className="thread-inner">
              {!liveRun && !rows.length && <div className="welcome">
                {currentAgent && currentAgent.id !== "general"
                  ? <div className="welcome-agent-badge"><AgentGlyph id={currentAgent.id} avatar={currentAgent.avatar} /></div>
                  : <Character id={character} className="welcome-char" />}
                <h1>{available ? (currentAgent ? currentAgent.name : `你好，我是${charName}`) : checked ? "未找到 TRAE CLI" : "正在检测 TRAE CLI…"}</h1>
                {available ? <>
                  <p>{currentAgent?.description || "选择一位智能体开始协作，支持多会话后台并行执行。"}</p>
                  {agents.length > 0 && <div className="agent-switcher" role="group" aria-label="选择对话 Agent">
                    {agents.map(a => <button
                      type="button"
                      key={a.id}
                      className="agent-pill"
                      aria-pressed={currentAgent?.id === a.id}
                      onClick={() => setPersonaId(a.id)}>
                      <AgentGlyph id={a.id} avatar={a.avatar} />
                      <span>{a.name}</span>
                    </button>)}
                    <button type="button" className="agent-pill manage" onClick={() => onNavigate("agents")}>
                      管理团队
                    </button>
                  </div>}
                </> : checked && <p>{`请先安装并登录 TRAE CLI（traecli login），完成后重启${charName}。`}</p>}
              </div>}

              {!!before && <button type="button" className="earlier" disabled={busyHere} onClick={() => void earlier()}>查看更早消息</button>}
              {rows.map((row, i) => <Message key={i} {...row} onOpenError={setError} />)}
              {restoring && !liveRun && <p className="restoreNote">
                {readOnlyHistory ? "原会话非 TRAE CLI，当前仅可查看，请新建对话继续" : available ? "发送时将尝试恢复原会话" : "未检测到 TRAE CLI，当前仅可查看"}
              </p>}
              {liveRun && <>
                <Message role="user" text={liveRun.question} onOpenError={setError} />
                <article className="assistant is-streaming">
                  {liveRun.tools.length > 0 && <div className="live-steps">
                    <div className="live-steps-head">
                      <span>执行轨迹</span>
                      <small>{liveRun.tools.length} 步</small>
                    </div>
                    <ol>
                      {liveRun.tools.map((step, i) => <li key={`${i}-${step}`} className={i === liveRun.tools.length - 1 ? "is-live" : undefined}>
                        <span className="step-idx">{i + 1}</span>
                        <span>{step}</span>
                      </li>)}
                    </ol>
                  </div>}
                  <div className="msg-body">{liveRun.partial || (liveRun.approval ? "等待你确认工具权限…" : `${currentAgent?.name ?? "Agent"} 正在处理中…`)}</div>
                </article>
              </>}
              {error && <p role="alert">{error}</p>}
            </div>
          </div>

          {liveRun?.approval && <div className="composer-wrap"><section className="approval" role="alert">
            <div className="approval-head">
              <strong>{currentAgent?.name ?? "TRAE CLI"} 请求授权</strong>
              <span>单次确认</span>
            </div>
            <p>{liveRun.approval.title}</p>
            <pre>{JSON.stringify(liveRun.approval.input ?? liveRun.approval.locations, null, 2)}</pre>
            <div className="bar">
              <button type="button" className="secondary" onClick={() => void decide(false)}>拒绝</button>
              <button type="button" className="primary" onClick={() => void decide(true)}>仅允许这次</button>
            </div>
          </section></div>}

          <div className="composer-wrap">
            {showRepoBar && <div className="repo-bar">
              <span className="repo-bar-label">目标仓库</span>
              <input
                type="text"
                value={repo}
                placeholder="选择或粘贴本地 Git 仓库路径（选填）"
                onChange={e => setRepo(e.target.value)}
              />
              <button type="button" className="secondary repo-pick-btn" disabled={pickingFolder} onClick={() => void pickRepoFolder()}>
                <Icon name="folder" />
                <span>{pickingFolder ? "选择中…" : "选择文件夹"}</span>
              </button>
            </div>}

            <div className="composer">
              <textarea ref={input} value={draft} disabled={busyHere || !canSend} maxLength={12000}
                aria-label="输入问题" placeholder={composerPlaceholder}
                onChange={e => setDraft(e.target.value)} onKeyDown={e => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void submit();
                  }
                }} />
              <div className="bar">
                <div className="composer-meta">
                  <PermissionButton direction="up" disabled={busyHere} />
                  <small>Enter 发送 · Shift + Enter 换行</small>
                </div>
                {liveRun ? <button type="button" className="stop"
                  onClick={() => void invoke("stop_chat", { runKey: liveRun.runKey }).catch(e => setError(String(e)))}>
                  <Icon name="stop" />停止
                </button> :
                  <button type="button" className="primary" aria-label="发送" title="发送"
                    disabled={busyHere || !canSend || !draft.trim()} onClick={() => void submit()}>
                    <Icon name="send" />
                  </button>}
              </div>
            </div>
          </div>
        </main>
      </div>
    </div>
  </div>;
});

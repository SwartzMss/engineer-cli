import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type ClipboardEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ChatThreadList, readTurns, type Conversation } from "./ChatHistory";
import { Character, characters, type CharacterId } from "./characters";
import { PermissionButton } from "./PermissionPicker";
import { AgentGlyph } from "./AgentGlyph";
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
  openConversationById: (id: number) => Promise<void>;
  openActiveRun: (run: ActiveChatRun) => Promise<void>;
  isViewingRun: (runKey: string, conversation?: number | null) => boolean;
  startWithAgent: (agent: AgentProfile) => void;
  prefill: (text: string, agentId?: string) => void;
  reset: () => void;
};

const AGENT = "TRAE CLI";

const icons = {
  send: "M12 20V4M5 11l7-7 7 7",
  stop: "M6 6h12v12H6z",
  folder: "M3 6.5A1.5 1.5 0 0 1 4.5 5h4l1.8 2H19.5A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5v-11Z",
  file: "M6 3h7l5 5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Zm7 0v5h5",
  paperclip: "M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48",
  image: "M4 5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5Zm4.5 4.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3ZM20 15.5l-4.5-4.5-6.5 6.5",
  close: "M6 6l12 12M18 6 6 18",
};

function isImagePath(path: string) {
  return /\.(png|jpe?g|webp|gif|bmp)$/i.test(path);
}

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
  active: boolean;
  character: CharacterId;
  agents: AgentProfile[];
  activeRuns: ActiveChatRun[];
  unreadChatIds: number[];
  refreshKey: number;
  contextOpen: boolean;
  onNavigate: (page: string) => void;
  onHistorySaved: () => void;
  onReadConversation: (id: number) => void;
}>(function Chat({
  active,
  character,
  agents,
  activeRuns,
  unreadChatIds,
  refreshKey,
  contextOpen,
  onHistorySaved,
  onReadConversation,
}, ref) {
  const charName = characters[character].name;
  const [checked, setChecked] = useState(false);
  const [available, setAvailable] = useState(false);
  const [conversation, setConversation] = useState<number>();
  const [currentRunKey, setCurrentRunKey] = useState<string>();
  const [sessionOpen, setSessionOpen] = useState(false);
  const [personaId, setPersonaId] = useState("general");
  const [pickingFolder, setPickingFolder] = useState(false);
  const [readOnlyHistory, setReadOnlyHistory] = useState(false);
  const [before, setBefore] = useState(0);
  const [restoring, setRestoring] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const previousHeight = useRef(0);
  const [rows, setRows] = useState<Entry[]>([]);
  const [draft, setDraft] = useState("");
  const [attachments, setAttachments] = useState<string[]>([]);
  const [pickingFiles, setPickingFiles] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [error, setError] = useState("");
  const feed = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  const viewStateRef = useRef({ conversation, currentRunKey, active, sessionOpen, readOnlyHistory, available });
  viewStateRef.current = { conversation, currentRunKey, active, sessionOpen, readOnlyHistory, available };

  function addAttachments(paths: string[]) {
    const clean = paths.map(p => p.trim()).filter(Boolean);
    if (!clean.length) return;
    setAttachments(old => {
      const merged = [...old];
      for (const p of clean) {
        if (!merged.includes(p) && merged.length < 12) merged.push(p);
      }
      return merged;
    });
  }

  useEffect(() => {
    const win = getCurrentWindow();
    const stopDrop = win.onDragDropEvent(({ payload }) => {
      const cur = viewStateRef.current;
      if (!cur.active) {
        setDragActive(false);
        return;
      }
      if (payload.type === "enter" || payload.type === "over") {
        setDragActive(true);
      } else if (payload.type === "leave") {
        setDragActive(false);
      } else if (payload.type === "drop") {
        setDragActive(false);
        if (!payload.paths.length) return;
        if (!cur.sessionOpen && cur.conversation == null) {
          setSessionOpen(true);
        }
        if (cur.readOnlyHistory) {
          setError("当前历史记录仅可查看，请先点击 + 新建对话后再拖入文件。");
          return;
        }
        addAttachments(payload.paths);
        requestAnimationFrame(() => input.current?.focus());
      }
    });
    return () => { void stopDrop.then(off => off()); };
  }, []);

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
      setSessionOpen(true);
      onReadConversation(c.id);
      const activeForConv = activeRuns.find(r => r.conversation === c.id);
      setCurrentRunKey(activeForConv?.runKey);
      setPersonaId(c.persona || "general");
      setReadOnlyHistory(c.agent !== AGENT);
      setRows(entries);
      setRestoring(!activeForConv);
      setError("");
    }
    setBefore(turns.length === 20 ? turns[0].id : 0);
  }

  async function openActiveRun(run: ActiveChatRun) {
    setError("");
    setSessionOpen(true);
    setPersonaId(run.persona || "general");
    setReadOnlyHistory(false);
    setCurrentRunKey(run.runKey);
    if (run.conversation != null) {
      setConversation(run.conversation);
      onReadConversation(run.conversation);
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
    setSessionOpen(true);
    setPersonaId(agent.id);
    setReadOnlyHistory(false);
    setRows([]);
    setBefore(0);
    setRestoring(false);
    setError("");
    requestAnimationFrame(() => input.current?.focus());
  }

  function closeSession() {
    setConversation(undefined);
    setCurrentRunKey(undefined);
    setSessionOpen(false);
    setReadOnlyHistory(false);
    setRows([]);
    setBefore(0);
    setRestoring(false);
    setError("");
  }

  function reset() {
    setConversation(undefined);
    setCurrentRunKey(undefined);
    setSessionOpen(true);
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
    setSessionOpen(true);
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
      await load({ id: conversation, agent: readOnlyHistory ? "" : AGENT, persona: personaId }, before);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoadingOlder(false);
    }
  }

  async function openConversationById(id: number) {
    try {
      const list = await invoke<Conversation[]>("chat_history", { op: "list", id: 0, title: "", before: 0 });
      const found = list.find(item => item.id === id);
      if (found) {
        await load(found, 0);
      } else {
        onReadConversation(id);
      }
    } catch (e) {
      setError(String(e));
    }
  }

  useImperativeHandle(ref, () => ({
    openConversation: load,
    openConversationById,
    openActiveRun,
    isViewingRun: (runKey: string, conv?: number | null) => {
      const cur = viewStateRef.current;
      return (!!cur.currentRunKey && cur.currentRunKey === runKey) || (conv != null && cur.conversation === conv);
    },
    startWithAgent,
    prefill,
    reset,
  }));

  async function pickAttachFolder() {
    if (pickingFolder || busyHere || !canSend) return;
    setPickingFolder(true);
    setError("");
    try {
      const picked = await invoke<string | null>("pick_folder", {
        title: "选择要附加的本地文件夹",
        initial: null,
      });
      if (picked) {
        addAttachments([picked]);
        requestAnimationFrame(() => input.current?.focus());
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setPickingFolder(false);
    }
  }

  async function pickAttachFiles() {
    if (pickingFiles || busyHere || !canSend) return;
    setPickingFiles(true);
    setError("");
    try {
      const picked = await invoke<string[]>("pick_files", { title: "选择要附加的本地文件" });
      if (picked.length) {
        addAttachments(picked);
        requestAnimationFrame(() => input.current?.focus());
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setPickingFiles(false);
    }
  }

  async function handlePaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    if (busyHere || !canSend) return;
    const items = Array.from(e.clipboardData?.items ?? []);
    const imgItems = items.filter(item => item.kind === "file" && item.type.startsWith("image/"));
    if (!imgItems.length) return;
    e.preventDefault();
    setError("");
    for (const item of imgItems) {
      const file = item.getAsFile();
      if (!file) continue;
      try {
        const bytes = Array.from(new Uint8Array(await file.arrayBuffer()));
        const savedPath = await invoke<string>("save_pasted_image", { bytes, mime: file.type || "image/png" });
        addAttachments([savedPath]);
      } catch (err) {
        setError(String(err));
      }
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
    if ((!text && !attachments.length) || busyHere || !canSend) return;
    const filesToSend = [...attachments];
    const rk = conversation != null ? `conv-${conversation}` : `draft-${Date.now()}`;
    setDraft("");
    setAttachments([]);
    setError("");
    setCurrentRunKey(rk);
    try {
      await invoke("chat", {
        agent: AGENT,
        persona: currentAgent?.id ?? "general",
        repo: "",
        files: filesToSend,
        runKey: rk,
        conversation: conversation ?? null,
        text,
      });
    } catch (e) {
      setCurrentRunKey(undefined);
      setDraft(text);
      setAttachments(filesToSend);
      setError(String(e));
    }
  }

  const hasSession = sessionOpen || conversation != null || !!liveRun;
  const defaultAgent = agents.find(a => a.id === "general") ?? agents[0];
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
        unreadChatIds={unreadChatIds}
        current={conversation}
        currentRunKey={liveRun?.runKey ?? currentRunKey}
        refreshKey={refreshKey}
        open={load}
        openRun={openActiveRun}
        onPickAgent={startWithAgent}
        removed={closeSession}
      />}

      <div className={"mc-canvas chat-canvas" + (dragActive ? " is-drag-over" : "")}>
        {dragActive && <div className="drop-overlay" aria-hidden="true">
          <div className="drop-overlay-card">
            <Icon name="paperclip" />
            <strong>松开以附加文件或文件夹</strong>
            <span>将完整本机路径传给 {currentAgent?.name ?? "Mika"} 直接读取</span>
          </div>
        </div>}
        {!hasSession ? <div className="mc-empty">
          <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ opacity: 0.45 }}>
            <path d="M4.5 6.2A2.2 2.2 0 0 1 6.7 4h10.6a2.2 2.2 0 0 1 2.2 2.2v7.6a2.2 2.2 0 0 1-2.2 2.2H10l-4.2 3.2V16H6.7a2.2 2.2 0 0 1-2.2-2.2V6.2Z" />
          </svg>
          <p>{available ? "选择左侧会话，或点击左上角 + 选择智能体开始对话" : checked ? `请先安装并登录 TRAE CLI（traecli login），完成后重启${charName}。` : "正在检测 TRAE CLI…"}</p>
          {available && defaultAgent && (
            <button type="button" className="mc-btn-secondary" onClick={() => startWithAgent(defaultAgent)}>
              和 {defaultAgent.name} 开始对话
            </button>
          )}
        </div> : <>
        <div className="mc-topbar">
          <div className="mc-topbar-left">
            {currentAgent && <div className="chat-agent-bar">
              <AgentGlyph id={currentAgent.id} avatar={currentAgent.avatar} />
              <div className="chat-agent-meta">
                <strong>{currentAgent.name}</strong>
                <span>{[
                  currentAgent.model || "",
                  currentAgent.skills.length
                    ? (currentAgent.skills.length <= 3 ? currentAgent.skills.join(" · ") : `${currentAgent.skills.slice(0, 2).join(" · ")} 等 ${currentAgent.skills.length} 个技能`)
                    : (currentAgent.role || "TRAE CLI"),
                ].filter(Boolean).join(" · ")}</span>
              </div>
              {liveRun && <span className="chat-live-pill"><i aria-hidden="true" />后台运行中</span>}
            </div>}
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
                {available
                  ? <p>{currentAgent?.description || "开始输入你的需求，支持多会话后台并行执行。"}</p>
                  : checked && <p>{`请先安装并登录 TRAE CLI（traecli login），完成后重启${charName}。`}</p>}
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
            <div className="composer">
              {attachments.length > 0 && <div className="attach-bar" aria-label="已附加文件">
                {attachments.map(path => <span key={path} className="attach-chip" title={path}>
                  <Icon name={isImagePath(path) ? "image" : basename(path).includes(".") ? "file" : "folder"} />
                  <span className="attach-name">{basename(path)}</span>
                  <button
                    type="button"
                    className="attach-remove"
                    aria-label={`移除 ${basename(path)}`}
                    disabled={busyHere}
                    onClick={() => setAttachments(old => old.filter(p => p !== path))}>
                    <Icon name="close" />
                  </button>
                </span>)}
              </div>}
              <textarea ref={input} value={draft} disabled={busyHere || !canSend} maxLength={12000}
                aria-label="输入问题" placeholder={composerPlaceholder}
                onPaste={e => void handlePaste(e)}
                onChange={e => setDraft(e.target.value)} onKeyDown={e => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void submit();
                  }
                }} />
              <div className="bar">
                <div className="composer-meta">
                  <button
                    type="button"
                    className="attach-btn"
                    title="附加本地文件（支持多选、直接拖入或 Ctrl+V 粘贴截图）"
                    aria-label="附加本地文件"
                    disabled={busyHere || !canSend || pickingFiles || attachments.length >= 12}
                    onClick={() => void pickAttachFiles()}>
                    <Icon name="paperclip" />
                  </button>
                  <button
                    type="button"
                    className="attach-btn"
                    title="附加本地文件夹"
                    aria-label="附加本地文件夹"
                    disabled={busyHere || !canSend || pickingFolder || attachments.length >= 12}
                    onClick={() => void pickAttachFolder()}>
                    <Icon name="folder" />
                  </button>
                  <PermissionButton direction="up" disabled={busyHere} />
                  <small>可拖入文件或文件夹 · Enter 发送</small>
                </div>
                {liveRun ? <button type="button" className="stop"
                  onClick={() => void invoke("stop_chat", { runKey: liveRun.runKey }).catch(e => setError(String(e)))}>
                  <Icon name="stop" />停止
                </button> :
                  <button type="button" className="primary" aria-label="发送" title="发送"
                    disabled={busyHere || !canSend || (!draft.trim() && !attachments.length)} onClick={() => void submit()}>
                    <Icon name="send" />
                  </button>}
              </div>
            </div>
          </div>
        </main>
        </>}
      </div>
    </div>
  </div>;
});

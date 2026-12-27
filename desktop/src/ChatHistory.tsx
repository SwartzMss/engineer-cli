import { useEffect, useRef, useState, type MouseEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AgentGlyph } from "./AgentGlyph";
import type { ActiveChatRun, AgentProfile } from "./agentsStore";

export type WorkspaceView = "chat" | "agents" | "inbox" | "automation" | "settings";
export type Conversation = {
  id: number;
  title: string;
  agent: string;
  updated: number;
  pinned?: boolean;
  persona?: string;
  repo?: string;
};
type Turn = { id: number; question: string; answer: string; tools: string[] };
type MenuState = { chat: Conversation; x: number; y: number };

function history<T>(op: string, id = 0, title = "", before = 0) {
  return invoke<T>("chat_history", { op, id, title, before });
}
export function readTurns(id: number, before = 0) {
  return history<Turn[]>("read", id, "", before);
}

function group(seconds: number) {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  if (seconds * 1000 >= date.getTime()) return "今天";
  date.setDate(date.getDate() - 1);
  return seconds * 1000 >= date.getTime() ? "昨天" : "更早";
}

function formatTime(seconds: number, earlier: boolean) {
  return new Date(seconds * 1000).toLocaleString("zh-CN", earlier
    ? { month: "numeric", day: "numeric" }
    : { hour: "2-digit", minute: "2-digit", hour12: false });
}

function InboxIcon() {
  return <svg viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 10.5h3.2l1.3 2h3l1.3-2H15M4 3.8h10l1.2 6.7v3.2a1.1 1.1 0 0 1-1.1 1.1H3.9a1.1 1.1 0 0 1-1.1-1.1v-3.2L4 3.8Z" />
  </svg>;
}
function TeamIcon() {
  return <svg viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="2.8" y="4.5" width="12.4" height="9.2" rx="2.2" />
    <path d="M6.8 9h.01M11.2 9h.01M9 2.5v2" />
  </svg>;
}
function ChatIcon() {
  return <svg viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3.2 4.6A1.8 1.8 0 0 1 5 2.8h8a1.8 1.8 0 0 1 1.8 1.8v5.8A1.8 1.8 0 0 1 13 12.2H7.6L4 14.8v-2.6H5a1.8 1.8 0 0 1-1.8-1.8V4.6Z" />
  </svg>;
}
function AutopilotIcon() {
  return <svg viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M14.8 9a5.8 5.8 0 1 1-1.6-4" />
    <path d="M14.8 3.2v2.8H12" />
    <path d="M9.6 6.2 7.5 9.4h2.6L8.4 12.4" />
  </svg>;
}
function SettingsIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
    <circle cx="12" cy="12" r="3" />
  </svg>;
}
function PinIcon() {
  return <svg className="menu-ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M9.8 2.4 13.6 6.2 12 7.8l-1.4-.4-2.2 2.2.4 1.8-1.2 1.2-2.2-2.2-2.8 2.8 2.8-2.8-2.2-2.2 1.2-1.2 1.8.4 2.2-2.2-.4-1.4 1.8-1.4Z" />
  </svg>;
}
function EditIcon() {
  return <svg className="menu-ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M11.5 2.5a1.5 1.5 0 0 1 2.1 2.1L6 12.2l-3 .8.8-3 7.7-7.5Z" />
  </svg>;
}
function CloseIcon() {
  return <svg className="close-ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
    <path d="M4 4l8 8M12 4l-8 8" />
  </svg>;
}
function TrashIcon() {
  return <svg className="menu-ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 4.5h10M6 4.5V3.2c0-.4.3-.7.7-.7h2.6c.4 0 .7.3.7.7v1.3M4.5 4.5l.6 8.3c0 .4.4.7.8.7h4.2c.4 0 .8-.3.8-.7l.6-8.3" />
  </svg>;
}
export function PlusIcon() {
  return <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden="true">
    <path d="M8 3.2v9.6M3.2 8h9.6" />
  </svg>;
}

/** Authentic 52px Multica Left Icon Rail */
export function AppRail({
  view,
  unreadBadge,
  waitingBadge,
  unreadChatCount,
  waitingChatCount,
  navigate,
}: {
  view: WorkspaceView;
  unreadBadge: number;
  waitingBadge: number;
  unreadChatCount: number;
  waitingChatCount: number;
  navigate: (page: string) => void;
}) {
  const inboxCount = waitingBadge > 0 ? waitingBadge : unreadBadge;
  const chatCount = waitingChatCount > 0 ? waitingChatCount : unreadChatCount;
  return <aside className="app-rail" aria-label="主导航栏">
    <div className="rail-top">
      <button type="button" className="rail-btn" aria-current={view === "inbox" ? "page" : undefined}
        title="收件箱" aria-label="收件箱" onClick={() => navigate("inbox")}>
        <InboxIcon />
        {inboxCount > 0 && <span className={"rail-badge" + (waitingBadge > 0 ? " warn" : "")}>
          {inboxCount > 99 ? "99+" : inboxCount}
        </span>}
      </button>

      <button type="button" className="rail-btn" aria-current={view === "agents" ? "page" : undefined}
        title="团队" aria-label="团队" onClick={() => navigate("agents")}>
        <TeamIcon />
      </button>

      <button type="button" className="rail-btn" aria-current={view === "chat" ? "page" : undefined}
        title="聊天" aria-label="聊天" onClick={() => navigate("chat")}>
        <ChatIcon />
        {chatCount > 0 && <span className={"rail-badge" + (waitingChatCount > 0 ? " warn" : "")}>
          {chatCount > 99 ? "99+" : chatCount}
        </span>}
      </button>

      <button type="button" className="rail-btn" aria-current={view === "automation" ? "page" : undefined}
        title="自动化" aria-label="自动化" onClick={() => navigate("automation")}>
        <AutopilotIcon />
      </button>
    </div>

    <div className="rail-bottom">
      <button type="button" className="rail-btn" aria-current={view === "settings" ? "page" : undefined}
        title="设置" aria-label="设置" onClick={() => navigate("settings")}>
        <SettingsIcon />
      </button>
    </div>
  </aside>;
}

/** Chat Context Sidebar (Column 2 inside Chat view) */
export function ChatThreadList({
  agents,
  activeRuns,
  unreadChatIds,
  current,
  currentRunKey,
  refreshKey,
  open,
  openRun,
  onPickAgent,
  removed,
}: {
  agents: AgentProfile[];
  activeRuns: ActiveChatRun[];
  unreadChatIds: number[];
  current?: number;
  currentRunKey?: string;
  refreshKey: number;
  open: (c: Conversation) => Promise<void>;
  openRun: (run: ActiveChatRun) => Promise<void>;
  onPickAgent: (agent: AgentProfile) => void;
  removed: () => void;
}) {
  const [items, setItems] = useState<Conversation[]>([]);
  const [search, setSearch] = useState("");
  const [pickerPos, setPickerPos] = useState<{ left: number; top: number } | null>(null);
  const [pickerQuery, setPickerQuery] = useState("");
  const plusBtnRef = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [renaming, setRenaming] = useState<number | null>(null);
  const [deleting, setDeleting] = useState<Conversation | null>(null);
  const [title, setTitle] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void history<Conversation[]>("list")
      .then(list => { if (live) setItems(list); })
      .catch(e => { if (live) setError(String(e)); });
    return () => { live = false; };
  }, [refreshKey]);

  useEffect(() => {
    if (!pickerPos) return;
    function dismiss(e: Event) {
      if (e.type === "keydown" && (e as KeyboardEvent).key !== "Escape") return;
      if (e.type === "pointerdown") {
        const target = e.target as HTMLElement | null;
        if (target?.closest(".agent-picker-popover") || target?.closest(".agent-picker-trigger")) return;
      }
      setPickerPos(null);
      setPickerQuery("");
    }
    window.addEventListener("pointerdown", dismiss);
    window.addEventListener("keydown", dismiss);
    window.addEventListener("blur", dismiss);
    window.addEventListener("resize", dismiss);
    return () => {
      window.removeEventListener("pointerdown", dismiss);
      window.removeEventListener("keydown", dismiss);
      window.removeEventListener("blur", dismiss);
      window.removeEventListener("resize", dismiss);
    };
  }, [pickerPos]);

  function togglePicker() {
    if (pickerPos) {
      setPickerPos(null);
      setPickerQuery("");
      return;
    }
    const rect = plusBtnRef.current?.getBoundingClientRect();
    const popWidth = 252;
    const left = rect
      ? Math.max(8, Math.min(rect.left - 12, window.innerWidth - popWidth - 12))
      : 220;
    const top = rect ? rect.bottom + 6 : 52;
    setPickerQuery("");
    setPickerPos({ left, top });
  }

  function selectAgentForNewChat(agent: AgentProfile) {
    setPickerPos(null);
    setPickerQuery("");
    onPickAgent(agent);
  }

  useEffect(() => {
    if (!menu) return;
    function dismiss(e: Event) {
      if (e.type === "keydown" && (e as KeyboardEvent).key !== "Escape") return;
      if (e.type === "pointerdown" && (e.target as HTMLElement | null)?.closest(".context-menu")) return;
      setMenu(null);
    }
    window.addEventListener("pointerdown", dismiss);
    window.addEventListener("keydown", dismiss);
    window.addEventListener("blur", dismiss);
    window.addEventListener("resize", dismiss);
    return () => {
      window.removeEventListener("pointerdown", dismiss);
      window.removeEventListener("keydown", dismiss);
      window.removeEventListener("blur", dismiss);
      window.removeEventListener("resize", dismiss);
    };
  }, [menu]);

  useEffect(() => {
    if (!deleting) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && !busy) setDeleting(null);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [deleting, busy]);

  async function perform(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    try { await fn(); } catch (e) { setError(String(e)); }
    finally { setBusy(false); }
  }

  async function reloadList() {
    setItems(await history<Conversation[]>("list"));
  }

  function findAgent(personaId?: string) {
    const id = personaId || "general";
    return agents.find(a => a.id === id) ?? agents[0];
  }

  function agentName(personaId?: string) {
    return findAgent(personaId)?.name ?? "Mika";
  }

  function openMenu(e: MouseEvent, chat: Conversation) {
    e.preventDefault();
    e.stopPropagation();
    if (busy) return;
    const menuWidth = 148;
    const menuHeight = 132;
    const x = Math.max(8, Math.min(e.clientX, window.innerWidth - menuWidth - 8));
    const y = Math.max(8, Math.min(e.clientY, window.innerHeight - menuHeight - 8));
    setDeleting(null);
    setMenu({ chat, x, y });
  }

  async function togglePin(chat: Conversation) {
    setMenu(null);
    await perform(async () => {
      await history("pin", chat.id);
      await reloadList();
    });
  }

  function startRename(chat: Conversation) {
    setMenu(null);
    setDeleting(null);
    setTitle(chat.title);
    setRenaming(chat.id);
  }

  async function commitRename(chat: Conversation) {
    const trimmed = title.trim();
    setRenaming(null);
    if (!trimmed || trimmed === chat.title) return;
    await perform(async () => {
      await history("rename", chat.id, trimmed);
      await reloadList();
    });
  }

  async function confirmDelete() {
    if (!deleting) return;
    const target = deleting;
    await perform(async () => {
      await history("delete", target.id);
      if (current && target.id === current) removed();
      setDeleting(null);
      await reloadList();
    });
  }

  const q = search.trim().toLowerCase();
  const runningConvIds = new Set(activeRuns.map(r => r.conversation).filter((id): id is number => id != null));
  const filteredRuns = activeRuns.filter(r => !q || (r.title || r.question).toLowerCase().includes(q));
  const filteredItems = items
    .filter(c => !runningConvIds.has(c.id))
    .filter(c => !q || c.title.toLowerCase().includes(q) || agentName(c.persona).toLowerCase().includes(q));

  const pinnedItems = filteredItems.filter(c => c.pinned);
  const regularItems = filteredItems.filter(c => !c.pinned);
  const sections = [
    ...(pinnedItems.length > 0 ? [{ label: "已置顶", entries: pinnedItems, earlier: false }] : []),
    ...(["今天", "昨天", "更早"] as const)
      .map(label => ({
        label,
        entries: regularItems.filter(c => group(c.updated) === label),
        earlier: label === "更早",
      }))
      .filter(s => s.entries.length > 0),
  ];

  const pickerQ = pickerQuery.trim().toLowerCase();
  const pickerAgents = agents.filter(a =>
    !pickerQ ||
    a.name.toLowerCase().includes(pickerQ) ||
    a.role.toLowerCase().includes(pickerQ) ||
    a.skills.some(s => s.toLowerCase().includes(pickerQ)),
  );

  return <div className="mc-list-pane">
    <div className="mc-pane-head">
      <h1>聊天</h1>
      <div className="mc-pane-head-actions">
        <button
          ref={plusBtnRef}
          type="button"
          className={"mc-icon-btn agent-picker-trigger" + (pickerPos ? " is-open" : "")}
          title="选择智能体新建对话"
          aria-label="选择智能体新建对话"
          aria-expanded={!!pickerPos}
          aria-haspopup="menu"
          onClick={togglePicker}>
          <PlusIcon />
        </button>
      </div>
    </div>
    <div className="mc-list-tools">
      <input className="mc-search" type="search" placeholder="搜索会话…" value={search} onChange={e => setSearch(e.target.value)} />
    </div>
    {error && <p className="historyError" style={{ margin: "0 10px 6px" }} role="alert">{error}</p>}
    <div className="mc-list-scroll" onScroll={() => menu && setMenu(null)}>
      {filteredRuns.length > 0 && <>
        <div className="mc-list-group">进行中 · {filteredRuns.length}</div>
        {filteredRuns.map(run => {
          const ag = findAgent(run.persona);
          const roleLabel = ag?.name ?? "Mika";
          const isCurrent = (currentRunKey && currentRunKey === run.runKey) || (run.conversation != null && current === run.conversation);
          return <button type="button" key={run.runKey} className={"mc-row thread-rich-row" + (isCurrent ? " is-active" : "")}
            onClick={() => void perform(() => openRun(run))}>
            <div className="thread-row-inner">
              <span className="mc-roster-avatar-wrap">
                <AgentGlyph id={ag?.id ?? "general"} avatar={ag?.avatar ?? "teal"} size="sm" />
                <span className={"mc-dot " + (run.approval ? "waiting" : "running")} />
              </span>
              <div className="thread-row-body">
                <div className="mc-row-top">
                  <span className="mc-row-title">{run.title || run.question}</span>
                </div>
                <span className="mc-row-sub">{roleLabel}{run.approval ? " · 待确认" : " · 运行中"}</span>
              </div>
            </div>
          </button>;
        })}
      </>}

      {sections.map(section => <div key={section.label} className="thread-sec">
        <div className="mc-list-group">{section.label}</div>
        {section.entries.map(c => {
          const ag = findAgent(c.persona);
          const roleLabel = ag?.name ?? "Mika";
          return <div
            key={c.id}
            className={"thread-item" + (c.id === current ? " is-active" : "") + (menu?.chat.id === c.id ? " menu-open" : "")}
            data-context-menu="chat"
            onContextMenu={e => openMenu(e, c)}>
            {renaming === c.id ? <form className="inline-rename" onSubmit={e => { e.preventDefault(); void commitRename(c); }}>
              <input
                autoFocus
                aria-label="重命名对话"
                maxLength={60}
                value={title}
                onChange={e => setTitle(e.target.value)}
                onBlur={() => void commitRename(c)}
                onKeyDown={e => { if (e.key === "Escape") { e.preventDefault(); setRenaming(null); } }}
              />
            </form> : <button type="button" className={"mc-row thread-rich-row" + (c.id === current ? " is-active" : "")} disabled={busy}
              title={`${c.title} · ${roleLabel} · 右键可置顶、重命名或删除`}
              onClick={() => void perform(() => open(c))}>
              <div className="thread-row-inner">
                <span className="mc-roster-avatar-wrap">
                  <AgentGlyph id={ag?.id ?? "general"} avatar={ag?.avatar ?? "teal"} size="sm" />
                  {unreadChatIds.includes(c.id) && <span className="mc-dot unread" />}
                </span>
                <div className="thread-row-body">
                  <div className="mc-row-top">
                    <span className="mc-row-title">{c.title}</span>
                    <span className="mc-row-meta">{formatTime(c.updated, section.earlier || group(c.updated) === "更早")}</span>
                  </div>
                  <span className="mc-row-sub">{roleLabel}</span>
                </div>
              </div>
            </button>}
          </div>;
        })}
      </div>)}

      {!filteredRuns.length && !sections.length && !error && <div className="mc-empty">
        <p>{q ? "未找到匹配的会话" : "暂无历史会话"}</p>
      </div>}
    </div>

    {pickerPos && <div className="agent-picker-popover" role="menu" aria-label="选择智能体发起对话"
      style={{ left: pickerPos.left, top: pickerPos.top }}>
      <div className="agent-picker-head">
        <input
          autoFocus
          type="search"
          className="agent-picker-search"
          placeholder="搜索智能体..."
          value={pickerQuery}
          onChange={e => setPickerQuery(e.target.value)}
          onKeyDown={e => {
            if (e.key === "Enter" && pickerAgents.length > 0) {
              e.preventDefault();
              selectAgentForNewChat(pickerAgents[0]);
            }
          }}
        />
      </div>
      <div className="agent-picker-group">我的智能体</div>
      <div className="agent-picker-list">
        {pickerAgents.length > 0 ? pickerAgents.map(a => <button
          type="button"
          key={a.id}
          role="menuitem"
          className="agent-picker-item"
          onClick={() => selectAgentForNewChat(a)}>
          <span className="mc-roster-avatar-wrap">
            <AgentGlyph id={a.id} avatar={a.avatar} size="sm" />
            <span className="mc-dot ready" />
          </span>
          <span className="agent-picker-name">{a.name}</span>
          {a.id === "general" && <span className="agent-picker-tag">默认</span>}
        </button>) : <div className="agent-picker-empty">未找到匹配的智能体</div>}
      </div>
    </div>}

    {deleting && <div className="confirm-backdrop" onClick={() => !busy && setDeleting(null)}>
      <div className="confirm-card" role="alertdialog" aria-modal="true" aria-labelledby="del-chat-title"
        onClick={e => e.stopPropagation()}>
        <div className="confirm-head">
          <h2 id="del-chat-title">要删除聊天吗？</h2>
          <button type="button" className="confirm-close" disabled={busy} aria-label="关闭" onClick={() => setDeleting(null)}>
            <CloseIcon />
          </button>
        </div>
        <p className="confirm-desc">{`此操作将永久删除「${deleting.title}」的本地聊天记录，删除后无法恢复。`}</p>
        <div className="confirm-actions">
          <button type="button" className="confirm-cancel" disabled={busy} onClick={() => setDeleting(null)}>取消</button>
          <button type="button" className="confirm-delete" disabled={busy} onClick={() => void confirmDelete()}>删除</button>
        </div>
      </div>
    </div>}

    {menu && <div className="context-menu" role="menu" style={{ left: menu.x, top: menu.y }}
      onContextMenu={e => e.preventDefault()}>
      <button type="button" role="menuitem" onClick={() => void togglePin(menu.chat)}>
        <PinIcon />
        <span>{menu.chat.pinned ? "取消置顶" : "置顶"}</span>
      </button>
      <button type="button" role="menuitem" onClick={() => startRename(menu.chat)}>
        <EditIcon />
        <span>重命名</span>
      </button>
      <hr />
      <button type="button" role="menuitem" className="danger" onClick={() => { setDeleting(menu.chat); setMenu(null); }}>
        <TrashIcon />
        <span>删除</span>
      </button>
    </div>}
  </div>;
}

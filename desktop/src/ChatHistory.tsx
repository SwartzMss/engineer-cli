import { useEffect, useState, type MouseEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { ActiveChatRun, AgentProfile } from "./agentsStore";

export type WorkspaceView = "chat" | "knowledge" | "agents" | "inbox" | "automation" | "settings";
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
function BookIcon() {
  return <svg viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4.2 3.2A1.2 1.2 0 0 1 5.4 2h7.8a1.2 1.2 0 0 1 1.2 1.2v11.6a1.2 1.2 0 0 1-1.2 1.2H5.4a1.2 1.2 0 0 1-1.2-1.2V3.2Z" />
    <path d="M7 6h4.5M7 9h4.5M7 12h3" />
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
  return <svg viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="9" cy="9" r="2.4" />
    <path d="M9 2.4v1.5M9 14.1v1.5M4.3 4.3l1.1 1.1M12.6 12.6l1.1 1.1M2.4 9h1.5M14.1 9h1.5M4.3 13.7l1.1-1.1M12.6 5.4l1.1-1.1" />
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
  activeRunCount,
  navigate,
}: {
  view: WorkspaceView;
  unreadBadge: number;
  waitingBadge: number;
  activeRunCount: number;
  navigate: (page: string) => void;
}) {
  const inboxCount = waitingBadge > 0 ? waitingBadge : unreadBadge;
  return <aside className="app-rail" aria-label="主导航栏">
    <div className="rail-top">
      <button type="button" className="rail-btn" aria-current={view === "inbox" ? "page" : undefined}
        title="收件箱" aria-label="收件箱" onClick={() => navigate("inbox")}>
        <InboxIcon />
        {inboxCount > 0 && <span className={"rail-badge" + (waitingBadge > 0 ? " warn" : "")}>
          {inboxCount > 99 ? "99+" : inboxCount}
        </span>}
      </button>

      <button type="button" className="rail-btn" aria-current={view === "knowledge" ? "page" : undefined}
        title="知识库" aria-label="知识库" onClick={() => navigate("knowledge")}>
        <BookIcon />
      </button>

      <button type="button" className="rail-btn" aria-current={view === "agents" ? "page" : undefined}
        title="团队" aria-label="团队" onClick={() => navigate("agents")}>
        <TeamIcon />
      </button>

      <button type="button" className="rail-btn" aria-current={view === "chat" ? "page" : undefined}
        title="聊天" aria-label="聊天" onClick={() => navigate("chat")}>
        <ChatIcon />
        {activeRunCount > 0 && <span className="rail-badge">{activeRunCount}</span>}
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
  current,
  currentRunKey,
  refreshKey,
  open,
  openRun,
  createNew,
  removed,
}: {
  agents: AgentProfile[];
  activeRuns: ActiveChatRun[];
  current?: number;
  currentRunKey?: string;
  refreshKey: number;
  open: (c: Conversation) => Promise<void>;
  openRun: (run: ActiveChatRun) => Promise<void>;
  createNew: () => void;
  removed: () => void;
}) {
  const [items, setItems] = useState<Conversation[]>([]);
  const [search, setSearch] = useState("");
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

  function agentName(personaId?: string) {
    if (!personaId || personaId === "general") return "";
    return agents.find(a => a.id === personaId)?.name ?? "";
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

  return <div className="mc-list-pane">
    <div className="mc-pane-head">
      <h1>聊天</h1>
      <div className="mc-pane-head-actions">
        <button type="button" className="mc-icon-btn" title="新建对话" aria-label="新建对话" onClick={createNew}>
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
          const roleLabel = agents.find(a => a.id === run.persona)?.name ?? "通用助手";
          const isCurrent = (currentRunKey && currentRunKey === run.runKey) || (run.conversation != null && current === run.conversation);
          return <button type="button" key={run.runKey} className={"mc-row" + (isCurrent ? " is-active" : "")}
            onClick={() => void perform(() => openRun(run))}>
            <div className="mc-row-top">
              <div className="mc-row-title-wrap">
                <span className={"mc-dot " + (run.approval ? "waiting" : "running")} />
                <span className="mc-row-title">{run.title || run.question}</span>
              </div>
            </div>
            <span className="mc-row-sub">{roleLabel}{run.approval ? " · 待确认" : " · 运行中"}</span>
          </button>;
        })}
      </>}

      {sections.map(section => <div key={section.label} className="thread-sec">
        <div className="mc-list-group">{section.label}</div>
        {section.entries.map(c => {
          const roleLabel = agentName(c.persona);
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
            </form> : <button type="button" className={"mc-row" + (c.id === current ? " is-active" : "")} disabled={busy}
              title={`${c.title}${roleLabel ? ` · ${roleLabel}` : ""} · 右键可置顶、重命名或删除`}
              onClick={() => void perform(() => open(c))}>
              <div className="mc-row-top">
                <span className="mc-row-title">{c.title}</span>
                <span className="mc-row-meta">{formatTime(c.updated, section.earlier || group(c.updated) === "更早")}</span>
              </div>
              {roleLabel && <span className="mc-row-sub">{roleLabel}</span>}
            </button>}
          </div>;
        })}
      </div>)}

      {!filteredRuns.length && !sections.length && !error && <div className="mc-empty">
        <p>{q ? "未找到匹配的会话" : "暂无历史会话"}</p>
      </div>}
    </div>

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

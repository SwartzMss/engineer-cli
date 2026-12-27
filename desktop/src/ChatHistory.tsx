import { useEffect, useState, type MouseEvent } from "react";
import { invoke } from "@tauri-apps/api/core";

export type WorkspaceView = "chat" | "workbench" | "inbox" | "automation" | "settings";
export type Conversation = { id: number; title: string; agent: string; updated: number; pinned?: boolean };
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

function SidebarIcon() {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5Zm6-2v18" />
  </svg>;
}
function ComposeIcon() {
  return <svg className="nav-ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M11.8 2.2a1.4 1.4 0 0 1 2 2L6.6 11.4 4 12l.6-2.6 7.2-7.2Z" />
    <path d="M3 13.5h10" />
  </svg>;
}
function WorkbenchIcon() {
  return <svg className="nav-ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="2.2" y="2.2" width="4.8" height="4.8" rx="1.1" />
    <rect x="9" y="2.2" width="4.8" height="4.8" rx="1.1" />
    <rect x="2.2" y="9" width="4.8" height="4.8" rx="1.1" />
    <rect x="9" y="9" width="4.8" height="4.8" rx="1.1" />
  </svg>;
}
function ClockIcon() {
  return <svg className="nav-ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="8" cy="8" r="5.5" />
    <path d="M8 5v3.2l2.2 1.3" />
  </svg>;
}
function BellIcon() {
  return <svg className="nav-ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 6.5a4 4 0 0 0-8 0c0 3-1.2 4-1.2 5h10.4c0-1-1.2-2-1.2-5ZM6.7 13.5a1.5 1.5 0 0 0 2.6 0" />
  </svg>;
}
function SettingsIcon() {
  return <svg className="nav-ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="8" cy="8" r="2.2" />
    <path d="M8 2.2v1.3M8 12.5v1.3M3.9 3.9l.9.9M11.2 11.2l.9.9M2.2 8h1.3M12.5 8h1.3M3.9 12.1l.9-.9M11.2 4.8l.9-.9" />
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

export function ChatHistory({
  overlay,
  view,
  unreadBadge,
  waitingBadge,
  current,
  refreshKey,
  disabled,
  collapse,
  navigate,
  open,
  createNew,
  removed,
}: {
  overlay?: boolean;
  view: WorkspaceView;
  unreadBadge: number;
  waitingBadge: number;
  current?: number;
  refreshKey: number;
  disabled?: boolean;
  collapse: () => void;
  navigate: (page: string) => void;
  open: (c: Conversation) => Promise<void>;
  createNew: () => Promise<void>;
  removed: () => Promise<void>;
}) {
  const [items, setItems] = useState<Conversation[]>([]);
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

  const locked = busy || !!disabled;

  async function perform(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    try { await fn(); } catch (e) { setError(String(e)); }
    finally { setBusy(false); }
  }

  async function reloadList() {
    setItems(await history<Conversation[]>("list"));
  }

  function openMenu(e: MouseEvent, chat: Conversation) {
    e.preventDefault();
    e.stopPropagation();
    if (locked) return;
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
      if (current && target.id === current) await removed();
      setDeleting(null);
      await reloadList();
    });
  }

  const pinnedItems = items.filter(c => c.pinned);
  const regularItems = items.filter(c => !c.pinned);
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

  return <aside className={"chat-sidebar" + (overlay ? " is-overlay" : "")} aria-label="主导航">
    <div className="drawer">
      <div className="sidebarTop">
        <button type="button" className="navPrimary" disabled={locked}
          onClick={() => void perform(createNew)}>
          <ComposeIcon />
          <span>新建对话</span>
        </button>
        <button type="button" className="icon-btn collapse-btn" disabled={busy} aria-label="隐藏侧边栏" title="隐藏侧边栏" onClick={collapse}>
          <SidebarIcon />
        </button>
      </div>

      <nav className="sidebarNav" aria-label="工作台导航">
        <button type="button" className="navItem" aria-current={view === "workbench" ? "page" : undefined}
          onClick={() => navigate("workbench")}>
          <WorkbenchIcon />
          <span>能力中心</span>
        </button>
        <button type="button" className="navItem" aria-current={view === "automation" ? "page" : undefined}
          onClick={() => navigate("automation")}>
          <ClockIcon />
          <span>任务中心</span>
        </button>
        <button type="button" className="navItem" aria-current={view === "inbox" ? "page" : undefined}
          onClick={() => navigate("inbox")}>
          <BellIcon />
          <span>消息中心</span>
          {(waitingBadge > 0 || unreadBadge > 0) && <em className={"navCount" + (waitingBadge > 0 ? " urgent" : "")}>
            {waitingBadge > 0 ? `${waitingBadge} 待批` : unreadBadge > 99 ? "99+" : unreadBadge}
          </em>}
        </button>
      </nav>

      {error && <p className="historyError" role="alert">{error}</p>}

      <div className="past" onScroll={() => menu && setMenu(null)}>
        {!items.length && !error && <p className="pastEmpty">暂无聊天记录</p>}
        {sections.map(section => <div key={section.label} className="pastGroup">
          <h2>{section.label}</h2>
          {section.entries.map(c => <div
            className={"saved" + (menu?.chat.id === c.id ? " menu-open" : "")}
            key={c.id}
            data-context-menu="chat"
            aria-current={view === "chat" && c.id === current ? "true" : undefined}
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
            </form> : <button type="button" className="openChat" disabled={locked}
              title={`${c.title} · 右键可置顶、重命名或删除`}
              onClick={() => void perform(() => open(c))}>
              <span className="subject">{c.title}</span>
              <time>{formatTime(c.updated, section.earlier || group(c.updated) === "更早")}</time>
            </button>}
          </div>)}
        </div>)}
      </div>

      <div className="sidebarBottom">
        <button type="button" className="navItem" aria-current={view === "settings" ? "page" : undefined}
          onClick={() => navigate("settings")}>
          <SettingsIcon />
          <span>设置</span>
        </button>
      </div>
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
  </aside>;
}

import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useCharacter } from "./characters";
import { ChatHistory, type Conversation, type WorkspaceView } from "./ChatHistory";
import { Chat, type ChatHandle } from "./Chat";
import { Inbox } from "./Inbox";
import { Automation } from "./Automation";
import { Settings, isSettingsTab, type SettingsTab } from "./Settings";
import { Workbench, isWorkbenchTab, type WorkbenchTab } from "./Workbench";
import "./chat.css";
import "./settings.css";
import "./automation.css";
import "./workbench.css";

type Alerts = { quiet: boolean; unread: number; waiting: number; failed: boolean };
const emptyAlerts: Alerts = { quiet: false, unread: 0, waiting: 0, failed: false };
const SIDEBAR_KEY = "workspace.sidebar.open.v1";

function loadSidebarOpen() {
  try {
    return localStorage.getItem(SIDEBAR_KEY) !== "false";
  } catch {
    return true;
  }
}

function parseRoute(raw: string): {
  view: WorkspaceView;
  settingsTab?: SettingsTab;
  workbenchTab?: WorkbenchTab;
  automationTarget?: string;
} {
  if (!raw || raw === "chat") return { view: "chat" };
  if (raw === "workbench") return { view: "workbench", workbenchTab: "tasks" };
  if (isWorkbenchTab(raw)) return { view: "workbench", workbenchTab: raw };
  if (raw === "inbox") return { view: "inbox" };
  if (raw === "automation" || /^run-\d+$/.test(raw)) {
    return { view: "automation", automationTarget: raw };
  }
  if (raw === "settings") return { view: "settings" };
  if (isSettingsTab(raw)) return { view: "settings", settingsTab: raw };
  return { view: "chat" };
}

function ExpandSidebarButton({ onClick }: { onClick: () => void }) {
  return <button type="button" className="icon-btn expand-sidebar-btn"
    aria-label="展开侧边栏" title="展开侧边栏" onClick={onClick}>
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5Zm6-2v18" />
    </svg>
  </button>;
}

export function Workspace() {
  const initial = parseRoute(location.hash.slice(1));
  const character = useCharacter();
  const [view, setView] = useState<WorkspaceView>(initial.view);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>(initial.settingsTab ?? "general");
  const [workbenchTab, setWorkbenchTab] = useState<WorkbenchTab>(initial.workbenchTab ?? "tasks");
  const [automationTarget, setAutomationTarget] = useState(() => ({ name: initial.automationTarget ?? "automation" }));
  const [compact, setCompact] = useState(() => window.innerWidth < 600);
  const [sidebarOpen, setSidebarOpen] = useState(() => window.innerWidth >= 600 && loadSidebarOpen());
  const [alerts, setAlerts] = useState<Alerts>(emptyAlerts);
  const [conversation, setConversation] = useState<number>();
  const [chatBusy, setChatBusy] = useState(false);
  const [historyVersion, setHistoryVersion] = useState(0);
  const chatRef = useRef<ChatHandle>(null);

  const navigate = useCallback((page: string) => {
    const parsed = parseRoute(page);
    if (parsed.settingsTab) setSettingsTab(parsed.settingsTab);
    if (parsed.workbenchTab) setWorkbenchTab(parsed.workbenchTab);
    if (parsed.automationTarget) setAutomationTarget({ name: parsed.automationTarget });
    setView(parsed.view);
    if (compact) setSidebarOpen(false);
  }, [compact]);

  useEffect(() => {
    const media = window.matchMedia("(max-width: 599px)");
    const sync = () => setCompact(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    const win = getCurrentWindow();
    const navListener = win.listen<string>("navigate", ({ payload }) => {
      if (payload) navigate(payload);
    });
    const alertListener = win.listen<Alerts>("pet-alerts", ({ payload }) => {
      if (payload) setAlerts(payload);
    });
    void invoke<Alerts>("inbox_state")
      .then(s => setAlerts({ quiet: !!s.quiet, unread: s.unread ?? 0, waiting: s.waiting ?? 0, failed: !!s.failed }))
      .catch(() => {});
    return () => {
      void navListener.then(stop => stop());
      void alertListener.then(stop => stop());
    };
  }, [navigate]);

  function toggleSidebar() {
    setSidebarOpen(open => {
      const next = !open;
      try { localStorage.setItem(SIDEBAR_KEY, String(next)); } catch {}
      return next;
    });
  }

  async function openConversation(c: Conversation) {
    setView("chat");
    if (compact) setSidebarOpen(false);
    await chatRef.current?.openConversation(c);
  }

  async function newConversation() {
    setView("chat");
    if (compact) setSidebarOpen(false);
    await chatRef.current?.reset();
  }

  async function removedConversation() {
    await chatRef.current?.reset();
  }

  function sendToChat(prompt: string) {
    setView("chat");
    if (compact) setSidebarOpen(false);
    chatRef.current?.prefill(prompt);
  }

  const unreadBadge = alerts.quiet ? 0 : alerts.unread;
  const sidebarToggle = !sidebarOpen ? <ExpandSidebarButton onClick={toggleSidebar} /> : null;

  return <div className={"chat-layout workspace" + (sidebarOpen && !compact ? " has-sidebar" : "")}>
    {sidebarOpen && <>
      {compact && <div className="sidebar-backdrop" onClick={() => setSidebarOpen(false)} />}
      <ChatHistory
        overlay={compact}
        view={view}
        unreadBadge={unreadBadge}
        waitingBadge={alerts.quiet ? 0 : alerts.waiting}
        current={conversation}
        refreshKey={historyVersion}
        disabled={chatBusy}
        collapse={toggleSidebar}
        navigate={navigate}
        open={openConversation}
        createNew={newConversation}
        removed={removedConversation}
      />
    </>}

    <div className="workspace-stage">
      {/* Keep Chat mounted so active generations survive switching to Inbox / Automation / Settings */}
      <div className="stage-pane stage-chat" hidden={view !== "chat"}>
        <Chat
          ref={chatRef}
          character={character}
          sidebarOpen={sidebarOpen && !compact}
          alerts={alerts}
          onToggleSidebar={toggleSidebar}
          onNavigate={navigate}
          onConversationChange={setConversation}
          onBusyChange={setChatBusy}
          onHistorySaved={() => setHistoryVersion(v => v + 1)}
        />
      </div>

      {view === "workbench" && <div className="stage-pane stage-scroll">
        <div className="stage-container">
          <Workbench
            tab={workbenchTab}
            onTabChange={setWorkbenchTab}
            sidebarToggle={sidebarToggle}
            onNavigate={navigate}
            onSendToChat={sendToChat}
          />
        </div>
      </div>}

      {view === "inbox" && <div className="stage-pane stage-scroll">
        <Inbox character={character} sidebarToggle={sidebarToggle} onNavigate={navigate} />
      </div>}

      {view === "automation" && <div className="stage-pane stage-scroll">
        <div className="stage-container">
          <Automation target={automationTarget} sidebarToggle={sidebarToggle} onNavigate={navigate} />
        </div>
      </div>}

      {view === "settings" && <div className="stage-pane stage-scroll">
        <div className="stage-container">
          <Settings tab={settingsTab} onTabChange={setSettingsTab} sidebarToggle={sidebarToggle} />
        </div>
      </div>}
    </div>
  </div>;
}

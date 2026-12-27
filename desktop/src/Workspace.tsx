import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useCharacter } from "./characters";
import { AppRail, type WorkspaceView } from "./ChatHistory";
import { Chat, type ChatHandle } from "./Chat";
import { Inbox } from "./Inbox";
import { Automation } from "./Automation";
import { Settings, isSettingsTab, type SettingsTab } from "./Settings";
import { Agents, type TeamSection } from "./Agents";
import {
  listAgents,
  type ActiveChatRun,
  type AgentProfile,
} from "./agentsStore";
import "./multica.css";
import "./chat.css";
import "./settings.css";
import "./automation.css";
import "./agents.css";

type Alerts = { quiet: boolean; unread: number; waiting: number; failed: boolean };
type ChatStreamEvent = {
  runKey: string;
  conversation?: number | null;
  persona?: string;
  tool?: string;
  text?: string;
  approval?: { id: number; title: string; input?: unknown; locations?: unknown } | null;
};

const emptyAlerts: Alerts = { quiet: false, unread: 0, waiting: 0, failed: false };

function parseRoute(raw: string): {
  view: WorkspaceView;
  chatId?: number;
  settingsTab?: SettingsTab;
  teamSection?: TeamSection;
  automationTarget?: string;
} {
  if (!raw || raw === "chat") return { view: "chat" };
  const chatMatch = /^chat-(\d+)$/.exec(raw);
  if (chatMatch) return { view: "chat", chatId: Number(chatMatch[1]) };
  if (raw === "agents" || raw === "workbench") return { view: "agents", teamSection: "all" };
  if (raw === "skills") return { view: "agents", teamSection: "skills" };
  if (raw === "preferences" || raw === "memory") return { view: "agents", teamSection: "memory" };
  if (raw === "runtime") return { view: "agents", teamSection: "runtime" };
  if (raw === "inbox") return { view: "inbox" };
  if (raw === "automation" || /^run-\d+$/.test(raw)) {
    return { view: "automation", automationTarget: raw };
  }
  if (raw === "settings") return { view: "settings", settingsTab: "general" };
  if (raw === "capabilities") return { view: "settings", settingsTab: "capabilities" };
  if (isSettingsTab(raw)) return { view: "settings", settingsTab: raw };
  return { view: "chat" };
}

export function Workspace() {
  const initial = parseRoute(location.hash.slice(1));
  const character = useCharacter();
  const [view, setView] = useState<WorkspaceView>(initial.view);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>(initial.settingsTab ?? "general");
  const [teamSection, setTeamSection] = useState<TeamSection>(initial.teamSection ?? "all");
  const [automationTarget, setAutomationTarget] = useState(() => ({ name: initial.automationTarget ?? "automation" }));
  const [alerts, setAlerts] = useState<Alerts>(emptyAlerts);
  const [agents, setAgents] = useState<AgentProfile[]>([]);
  const [activeRuns, setActiveRuns] = useState<ActiveChatRun[]>([]);
  const [unreadChats, setUnreadChats] = useState<number[]>([]);
  const [historyVersion, setHistoryVersion] = useState(0);
  const chatRef = useRef<ChatHandle>(null);
  const viewRef = useRef(view);
  viewRef.current = view;

  const markChatRead = useCallback((id: number) => {
    setUnreadChats(old => (old.includes(id) ? old.filter(x => x !== id) : old));
  }, []);

  const reloadAgents = useCallback(async () => {
    try { setAgents(await listAgents()); } catch {}
  }, []);

  const reloadActiveRuns = useCallback(async () => {
    try { setActiveRuns(await invoke<ActiveChatRun[]>("active_chats")); } catch {}
  }, []);

  const navigate = useCallback((page: string) => {
    const parsed = parseRoute(page);
    if (parsed.settingsTab) setSettingsTab(parsed.settingsTab);
    if (parsed.teamSection) setTeamSection(parsed.teamSection);
    if (parsed.automationTarget) setAutomationTarget({ name: parsed.automationTarget });
    setView(parsed.view);
    if (parsed.chatId != null) {
      void chatRef.current?.openConversationById(parsed.chatId);
    }
  }, []);

  useEffect(() => {
    void reloadAgents();
    void reloadActiveRuns();
    if (initial.chatId != null) {
      void chatRef.current?.openConversationById(initial.chatId);
    }
  }, [reloadAgents, reloadActiveRuns]);

  useEffect(() => {
    const win = getCurrentWindow();
    const navListener = win.listen<string>("navigate", ({ payload }) => {
      if (payload) navigate(payload);
    });
    const alertListener = win.listen<Alerts>("pet-alerts", ({ payload }) => {
      if (payload) setAlerts(payload);
    });
    const chatsChanged = win.listen("chats-changed", () => {
      void reloadActiveRuns();
      setHistoryVersion(v => v + 1);
    });
    const chatStream = win.listen<ChatStreamEvent>("chat-stream", ({ payload }) => {
      if (!payload) return;
      setActiveRuns(old => old.map(run => {
        if (run.runKey !== payload.runKey) return run;
        return {
          ...run,
          tools: payload.tool ? [...run.tools, payload.tool] : run.tools,
          partial: payload.text ? run.partial + payload.text : run.partial,
          approval: payload.approval !== undefined ? payload.approval : run.approval,
        };
      }));
    });
    const chatFinished = win.listen<{ runKey: string; conversation?: number | null; error?: string }>("chat-finished", ({ payload }) => {
      if (!payload || payload.conversation == null) return;
      const viewing = viewRef.current === "chat"
        && document.hasFocus()
        && Boolean(chatRef.current?.isViewingRun(payload.runKey, payload.conversation));
      if (!viewing) {
        const cid = payload.conversation;
        setUnreadChats(old => (old.includes(cid) ? old : [...old, cid]));
      }
    });
    void invoke<Alerts>("inbox_state")
      .then(s => setAlerts({ quiet: !!s.quiet, unread: s.unread ?? 0, waiting: s.waiting ?? 0, failed: !!s.failed }))
      .catch(() => {});
    return () => {
      void navListener.then(stop => stop());
      void alertListener.then(stop => stop());
      void chatsChanged.then(stop => stop());
      void chatStream.then(stop => stop());
      void chatFinished.then(stop => stop());
    };
  }, [navigate, reloadActiveRuns]);

  function startWithAgent(agent: AgentProfile) {
    setView("chat");
    chatRef.current?.startWithAgent(agent);
  }

  const unreadBadge = alerts.quiet ? 0 : alerts.unread;
  const waitingChatCount = activeRuns.filter(r => !!r.approval).length;

  return <div className="chat-layout workspace">
    <AppRail
      view={view}
      unreadBadge={unreadBadge}
      waitingBadge={alerts.quiet ? 0 : alerts.waiting}
      unreadChatCount={alerts.quiet ? 0 : unreadChats.length}
      waitingChatCount={alerts.quiet ? 0 : waitingChatCount}
      navigate={navigate}
    />

    <div className="workspace-stage">
      {/* Keep Chat mounted so background runs & switching stay instant */}
      <div className="stage-pane stage-chat" hidden={view !== "chat"}>
        <Chat
          ref={chatRef}
          active={view === "chat"}
          character={character}
          agents={agents}
          activeRuns={activeRuns}
          unreadChatIds={unreadChats}
          refreshKey={historyVersion}
          contextOpen={true}
          onNavigate={navigate}
          onHistorySaved={() => setHistoryVersion(v => v + 1)}
          onReadConversation={markChatRead}
        />
      </div>

      {view === "agents" && <div className="stage-pane">
        <Agents
          section={teamSection}
          onSectionChange={setTeamSection}
          agents={agents}
          activeRuns={activeRuns}
          contextOpen={true}
          onAgentsChanged={reloadAgents}
          onStartChat={startWithAgent}
        />
      </div>}

      {view === "inbox" && <div className="stage-pane">
        <Inbox character={character} contextOpen={true} onNavigate={navigate} />
      </div>}

      {view === "automation" && <div className="stage-pane">
        <Automation target={automationTarget} agents={agents} contextOpen={true} onNavigate={navigate} />
      </div>}

      {view === "settings" && <div className="stage-pane">
        <Settings tab={settingsTab} onTabChange={setSettingsTab} />
      </div>}
    </div>
  </div>;
}

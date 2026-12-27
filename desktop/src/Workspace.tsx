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
import { Knowledge } from "./Knowledge";
import {
  listAgents,
  listKnowledgeDocs,
  type ActiveChatRun,
  type AgentProfile,
  type KnowledgeDoc,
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
  settingsTab?: SettingsTab;
  teamSection?: TeamSection;
  automationTarget?: string;
} {
  if (!raw || raw === "chat") return { view: "chat" };
  if (raw === "agents" || raw === "workbench") return { view: "agents", teamSection: "all" };
  if (raw === "skills") return { view: "agents", teamSection: "skills" };
  if (raw === "preferences" || raw === "memory") return { view: "agents", teamSection: "memory" };
  if (raw === "runtime") return { view: "agents", teamSection: "runtime" };
  if (raw === "knowledge" || raw === "docs") return { view: "knowledge" };
  if (raw === "inbox") return { view: "inbox" };
  if (raw === "automation" || /^run-\d+$/.test(raw)) {
    return { view: "automation", automationTarget: raw };
  }
  if (raw === "settings" || raw === "capabilities") {
    return { view: "settings", settingsTab: raw === "capabilities" ? "about" : "general" };
  }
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
  const [docs, setDocs] = useState<KnowledgeDoc[]>([]);
  const [activeRuns, setActiveRuns] = useState<ActiveChatRun[]>([]);
  const [historyVersion, setHistoryVersion] = useState(0);
  const chatRef = useRef<ChatHandle>(null);

  const reloadAgents = useCallback(async () => {
    try { setAgents(await listAgents()); } catch {}
  }, []);

  const reloadDocs = useCallback(async () => {
    try { setDocs(await listKnowledgeDocs()); } catch {}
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
  }, []);

  useEffect(() => {
    void reloadAgents();
    void reloadDocs();
    void reloadActiveRuns();
  }, [reloadAgents, reloadDocs, reloadActiveRuns]);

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
    void invoke<Alerts>("inbox_state")
      .then(s => setAlerts({ quiet: !!s.quiet, unread: s.unread ?? 0, waiting: s.waiting ?? 0, failed: !!s.failed }))
      .catch(() => {});
    return () => {
      void navListener.then(stop => stop());
      void alertListener.then(stop => stop());
      void chatsChanged.then(stop => stop());
      void chatStream.then(stop => stop());
    };
  }, [navigate, reloadActiveRuns]);

  function startWithAgent(agent: AgentProfile) {
    setView("chat");
    chatRef.current?.startWithAgent(agent);
  }

  function chatWithDoc(doc: KnowledgeDoc) {
    setView("chat");
    chatRef.current?.prefill(`请参考以下知识文档「${doc.title}」回答或协助处理我的需求：\n\n${doc.content}\n\n我的需求：`);
  }

  const unreadBadge = alerts.quiet ? 0 : alerts.unread;

  return <div className="chat-layout workspace">
    <AppRail
      view={view}
      unreadBadge={unreadBadge}
      waitingBadge={alerts.quiet ? 0 : alerts.waiting}
      activeRunCount={activeRuns.length}
      navigate={navigate}
    />

    <div className="workspace-stage">
      {/* Keep Chat mounted so background runs & switching stay instant */}
      <div className="stage-pane stage-chat" hidden={view !== "chat"}>
        <Chat
          ref={chatRef}
          character={character}
          agents={agents}
          activeRuns={activeRuns}
          refreshKey={historyVersion}
          contextOpen={true}
          onNavigate={navigate}
          onHistorySaved={() => setHistoryVersion(v => v + 1)}
        />
      </div>

      {view === "knowledge" && <div className="stage-pane">
        <Knowledge
          docs={docs}
          contextOpen={true}
          onDocsChanged={reloadDocs}
          onChatWithDoc={chatWithDoc}
        />
      </div>}

      {view === "agents" && <div className="stage-pane">
        <Agents
          section={teamSection}
          onSectionChange={setTeamSection}
          agents={agents}
          docs={docs}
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

      {view === "settings" && <div className="stage-pane stage-scroll">
        <div className="stage-container">
          <Settings tab={settingsTab} onTabChange={setSettingsTab} />
        </div>
      </div>}
    </div>
  </div>;
}

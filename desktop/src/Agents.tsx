import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { PlusIcon } from "./ChatHistory";
import { AgentGlyph } from "./AgentGlyph";
import { PERMISSION_OPTIONS, permissionHint, usePermissionMode } from "./PermissionPicker";
import {
  AGENT_PERMISSIONS,
  agentPermissionLabel,
  deleteAgent,
  resetAgent,
  saveAgent,
  type ActiveChatRun,
  type AgentAvatar,
  type AgentPermission,
  type AgentProfile,
} from "./agentsStore";

export type TeamSection = "all" | "custom" | "skills" | "memory" | "runtime";

type PreferenceItem = { id: string; text: string };
type PreferencesPayload = { preferences: PreferenceItem[] };
type DetectedSkill = {
  name: string;
  description: string;
  source: string;
  path: string;
  system: boolean;
};
type DetectedSkillsPayload = { roots: string[]; skills: DetectedSkill[] };
type RuntimeInfo = { version: string; nodeVersion: string; platform: string; architecture: string };
type AgentBin = { name: string; available: boolean };

const PREFERENCE_STARTERS = [
  "默认使用简洁中文回答，代码评审先指出高优先级真实问题",
  "生成 PPT 或文档时保持结构清晰、要点精炼，避免空泛措辞",
  "修改代码前先说明改动范围和影响，优先给出可验证的测试命令",
];

function CloseIcon() {
  return <svg className="close-ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
    <path d="M4 4l8 8M12 4l-8 8" />
  </svg>;
}
function BotIcon() {
  return <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="2.5" y="4" width="11" height="8.5" rx="2" />
    <path d="M6 8.2h.01M10 8.2h.01M8 2.2V4" />
  </svg>;
}
function UserIcon() {
  return <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="8" cy="5.5" r="2.5" />
    <path d="M3.2 13.2a4.8 4.8 0 0 1 9.6 0" />
  </svg>;
}
function SkillIcon() {
  return <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3.5 3A1.5 1.5 0 0 1 5 1.5h7.5v13H5A1.5 1.5 0 0 1 3.5 13V3Z" />
    <path d="M6.2 5.2h4M6.2 8h3" />
  </svg>;
}
function MemoryIcon() {
  return <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="8" cy="8" r="5.5" />
    <path d="M8 5.2v3l2 1.2" />
  </svg>;
}
function TerminalIcon() {
  return <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="2" y="3" width="12" height="10" rx="2" />
    <path d="M5 7l2 1.8L5 10.6M8.6 10.6h2.4" />
  </svg>;
}

export { AgentGlyph } from "./AgentGlyph";

type DraftAgent = {
  id?: string;
  builtin?: boolean;
  name: string;
  role: string;
  avatar: AgentAvatar;
  description: string;
  instructions: string;
  skills: string[];
  docs: string[];
  permission: AgentPermission;
  needsRepo: boolean;
};

const emptyDraft: DraftAgent = {
  name: "",
  role: "",
  avatar: "teal",
  description: "",
  instructions: "",
  skills: [],
  docs: [],
  permission: "inherit",
  needsRepo: false,
};

export function Agents({
  section,
  onSectionChange,
  agents,
  activeRuns,
  contextOpen,
  onAgentsChanged,
  onStartChat,
}: {
  section: TeamSection;
  onSectionChange: (s: TeamSection) => void;
  agents: AgentProfile[];
  activeRuns: ActiveChatRun[];
  contextOpen: boolean;
  onAgentsChanged: () => Promise<void>;
  onStartChat: (agent: AgentProfile) => void;
}) {
  const [editingId, setEditingId] = useState<string | "new" | null>(null);
  const [draft, setDraft] = useState<DraftAgent>({ ...emptyDraft });
  const [agentSkillQuery, setAgentSkillQuery] = useState("");
  const [deletingAgent, setDeletingAgent] = useState<AgentProfile | null>(null);

  // Auto-detected TRAE CLI skills state
  const [skillsData, setSkillsData] = useState<DetectedSkillsPayload | null>(null);
  const [skillsLoading, setSkillsLoading] = useState(false);
  const [skillQuery, setSkillQuery] = useState("");
  const [selectedSkill, setSelectedSkill] = useState<DetectedSkill | null>(null);
  const [skillDoc, setSkillDoc] = useState<{ content: string; loading: boolean } | null>(null);

  // Preferences resource state
  const [prefs, setPrefs] = useState<PreferenceItem[] | null>(null);
  const [prefsLoading, setPrefsLoading] = useState(false);
  const [newPref, setNewPref] = useState("");
  const [editingPrefId, setEditingPrefId] = useState<string | null>(null);
  const [editingPrefText, setEditingPrefText] = useState("");
  const [deletingPref, setDeletingPref] = useState<PreferenceItem | null>(null);

  // Runtime resource state
  const [traeOnline, setTraeOnline] = useState<boolean | null>(null);
  const [runtimeInfo, setRuntimeInfo] = useState<RuntimeInfo | null>(null);
  const perm = usePermissionMode();

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadSkills = useCallback(async () => {
    setSkillsLoading(true);
    try {
      const data = await invoke<DetectedSkillsPayload>("detect_trae_skills");
      setSkillsData(data);
    } catch (e) {
      if (section === "skills") setError(String(e));
    } finally {
      setSkillsLoading(false);
    }
  }, [section]);

  const loadPreferences = useCallback(async () => {
    setPrefsLoading(true);
    try {
      const data = await invoke<PreferencesPayload>("cli_preferences", { action: "list" });
      setPrefs(data.preferences ?? []);
    } catch (e) { setError(String(e)); }
    finally { setPrefsLoading(false); }
  }, []);

  useEffect(() => {
    void loadSkills();
    void invoke<AgentBin[]>("agents")
      .then(list => setTraeOnline(list.some(a => a.name === "TRAE CLI" && a.available)))
      .catch(() => setTraeOnline(false));
  }, [loadSkills]);

  useEffect(() => {
    setError("");
    setNotice("");
    if (section === "memory" && prefs === null) void loadPreferences();
    if (section === "runtime" && runtimeInfo === null) {
      void invoke<RuntimeInfo>("settings_info", { topic: "runtime" })
        .then(setRuntimeInfo)
        .catch(() => {});
    }
  }, [section, prefs, runtimeInfo, loadPreferences]);

  useEffect(() => {
    if (!selectedSkill) { setSkillDoc(null); return; }
    let live = true;
    setSkillDoc({ content: "", loading: true });
    void invoke<{ content: string }>("read_trae_skill_doc", { path: selectedSkill.path })
      .then(data => { if (live) setSkillDoc({ content: data.content || "（暂无文档）", loading: false }); })
      .catch(e => { if (live) setSkillDoc({ content: `读取失败：${String(e)}`, loading: false }); });
    return () => { live = false; };
  }, [selectedSkill]);

  function openNewAgent() {
    onSectionChange("all");
    setEditingId("new");
    setDraft({ ...emptyDraft });
    setAgentSkillQuery("");
    setError("");
    setNotice("");
  }

  function openEditAgent(agent: AgentProfile) {
    setEditingId(agent.id);
    setAgentSkillQuery("");
    setDraft({ ...agent, skills: [...agent.skills], docs: [...(agent.docs ?? [])] });
    setError("");
    setNotice("");
  }

  async function submitAgent() {
    if (!draft.name.trim() || saving) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const saved = await saveAgent({
        id: editingId === "new" ? undefined : draft.id,
        name: draft.name.trim(),
        role: draft.role,
        avatar: draft.avatar,
        description: draft.description,
        instructions: draft.instructions.trim(),
        skills: draft.skills,
        docs: draft.docs,
        permission: draft.permission,
        needsRepo: draft.needsRepo,
      });
      await onAgentsChanged();
      setEditingId(saved.id);
      setDraft({ ...saved, skills: [...saved.skills], docs: [...(saved.docs ?? [])] });
      setNotice(editingId === "new" ? `已创建智能体「${saved.name}」` : `已保存「${saved.name}」配置`);
    } catch (e) { setError(String(e)); }
    finally { setSaving(false); }
  }

  async function handleResetBuiltin() {
    if (!draft.id || !draft.builtin || saving) return;
    setSaving(true);
    setError("");
    try {
      const restored = await resetAgent(draft.id);
      await onAgentsChanged();
      setDraft({ ...restored, skills: [...restored.skills], docs: [...(restored.docs ?? [])] });
      setNotice(`已将「${restored.name}」恢复默认`);
    } catch (e) { setError(String(e)); }
    finally { setSaving(false); }
  }

  async function confirmDeleteAgent() {
    if (!deletingAgent || saving) return;
    setSaving(true);
    setError("");
    try {
      const name = deletingAgent.name;
      await deleteAgent(deletingAgent.id);
      setDeletingAgent(null);
      setEditingId(null);
      await onAgentsChanged();
      setNotice(`已删除「${name}」`);
    } catch (e) { setError(String(e)); }
    finally { setSaving(false); }
  }

  async function addPreference() {
    const text = newPref.trim();
    if (!text || saving) return;
    setSaving(true);
    setError("");
    try {
      await invoke("cli_preferences", { action: "add", text });
      setNewPref("");
      await loadPreferences();
      setNotice("已记住偏好");
    } catch (e) { setError(String(e)); }
    finally { setSaving(false); }
  }

  async function savePreferenceEdit(id: string) {
    const text = editingPrefText.trim();
    if (!text || saving) return;
    setSaving(true);
    setError("");
    try {
      await invoke("cli_preferences", { action: "edit", id, text });
      setEditingPrefId(null);
      setEditingPrefText("");
      await loadPreferences();
    } catch (e) { setError(String(e)); }
    finally { setSaving(false); }
  }

  async function confirmRemovePreference() {
    if (!deletingPref || saving) return;
    setSaving(true);
    setError("");
    try {
      await invoke("cli_preferences", { action: "remove", id: deletingPref.id });
      setDeletingPref(null);
      await loadPreferences();
    } catch (e) { setError(String(e)); }
    finally { setSaving(false); }
  }

  const detectedSkills = skillsData?.skills ?? [];
  const sq = skillQuery.trim().toLowerCase();
  const filteredSkills = detectedSkills.filter(s =>
    !sq || s.name.toLowerCase().includes(sq) || s.description.toLowerCase().includes(sq) || s.source.toLowerCase().includes(sq),
  );
  const asq = agentSkillQuery.trim().toLowerCase();
  const pickableSkills = detectedSkills.filter(s =>
    !asq || s.name.toLowerCase().includes(asq) || s.description.toLowerCase().includes(asq),
  );
  const customAgents = agents.filter(a => !a.builtin);
  const shownAgents = section === "custom" ? customAgents : agents;
  const activeAgent = editingId && editingId !== "new" ? agents.find(a => a.id === editingId) ?? null : null;

  return <div className="mc-view">
    <div className={"mc-split" + (contextOpen ? "" : " sidebar-hidden")}>
      {/* Column 2: Exact Multica Team Context Sidebar */}
      {contextOpen && <div className="mc-list-pane">
        <div className="mc-pane-head">
          <h1>团队</h1>
          <div className="mc-pane-head-actions">
            <button type="button" className="mc-icon-btn" title="新建智能体" aria-label="新建智能体" onClick={openNewAgent}>
              <PlusIcon />
            </button>
          </div>
        </div>

        <div className="mc-list-scroll">
          <div className="mc-list-group">智能体</div>
          <button type="button" className={"mc-nav-row" + (section === "all" ? " is-active" : "")}
            onClick={() => { onSectionChange("all"); setEditingId(null); }}>
            <BotIcon />
            <span className="mc-row-label">全部智能体</span>
            <span className="mc-row-count">{agents.length}</span>
          </button>
          <button type="button" className={"mc-nav-row" + (section === "custom" ? " is-active" : "")}
            onClick={() => { onSectionChange("custom"); setEditingId(null); }}>
            <UserIcon />
            <span className="mc-row-label">自定义智能体</span>
            <span className="mc-row-count">{customAgents.length}</span>
          </button>

          <div className="mc-list-group">资源</div>
          <button type="button" className={"mc-nav-row" + (section === "skills" ? " is-active" : "")}
            onClick={() => { onSectionChange("skills"); setEditingId(null); setSelectedSkill(null); }}>
            <SkillIcon />
            <span className="mc-row-label">Skills</span>
            <span className="mc-row-count">{skillsData ? detectedSkills.length : "…"}</span>
          </button>
          <button type="button" className={"mc-nav-row" + (section === "memory" ? " is-active" : "")}
            onClick={() => { onSectionChange("memory"); setEditingId(null); }}>
            <MemoryIcon />
            <span className="mc-row-label">偏好记忆</span>
            {prefs && <span className="mc-row-count">{prefs.length}</span>}
          </button>
          <button type="button" className={"mc-nav-row" + (section === "runtime" ? " is-active" : "")}
            onClick={() => { onSectionChange("runtime"); setEditingId(null); }}>
            <TerminalIcon />
            <span className="mc-row-label">运行时</span>
            <span className={"mc-row-count" + (traeOnline ? " online" : "")}>
              {traeOnline === null ? "…" : traeOnline ? "1 个在线" : "离线"}
            </span>
          </button>
        </div>
      </div>}

      {/* Column 3: Main Canvas */}
      <div className="mc-canvas">
        {(section === "all" || section === "custom") && <>
          <div className="mc-topbar">
            <div className="mc-topbar-left">
              {editingId ? <>
                <button type="button" className="mc-btn-ghost" onClick={() => setEditingId(null)}>返回列表</button>
                <h2>{editingId === "new" ? "新建智能体" : draft.name}</h2>
              </> : <>
                <BotIcon />
                <h2>{section === "all" ? "全部智能体" : "自定义智能体"}</h2>
              </>}
            </div>
            <div className="mc-topbar-right">
              {editingId ? <>
                {activeAgent && <button type="button" className="mc-btn-primary" onClick={() => onStartChat(activeAgent)}>发起对话</button>}
                {activeAgent?.builtin && <button type="button" className="mc-btn-ghost" disabled={saving} onClick={() => void handleResetBuiltin()}>恢复默认</button>}
                {activeAgent && !activeAgent.builtin && <button type="button" className="mc-btn-ghost danger" disabled={saving} onClick={() => setDeletingAgent(activeAgent)}>删除</button>}
              </> : <button type="button" className="mc-btn-primary" onClick={openNewAgent}>新建智能体</button>}
            </div>
          </div>

          {error && <div className="mc-banner error" role="alert">{error}</div>}
          {notice && <div className="mc-banner info" role="status">{notice}</div>}

          <div className="mc-detail-pane">
            {editingId ? <div className="mc-detail-inner">
              <form className="mc-form" onSubmit={e => { e.preventDefault(); void submitAgent(); }}>
                <label className="mc-field">
                  <span>Agent 名称</span>
                  <input required maxLength={24} placeholder="例如：周报助手 / SQL 性能专家"
                    value={draft.name} onChange={e => setDraft(old => ({ ...old, name: e.target.value }))} />
                </label>

                <label className="mc-field">
                  <span>角色提示词（System Prompt）</span>
                  <textarea rows={5} maxLength={6000}
                    placeholder="定义这位 Agent 的职责、风格与输出规范…"
                    value={draft.instructions} onChange={e => setDraft(old => ({ ...old, instructions: e.target.value }))} />
                </label>

                <div className="mc-field">
                  <div className="ag-skill-head">
                    <span className="mc-field-label">优先使用的 TRAE CLI Skills（选填 · {draft.skills.length}/12）</span>
                    {draft.skills.length > 0 && <button type="button" className="mc-btn-ghost"
                      onClick={() => setDraft(old => ({ ...old, skills: [] }))}>清空</button>}
                  </div>
                  {draft.skills.length > 0 ? <div className="mc-chips">
                    {draft.skills.map(name => <button
                      type="button"
                      key={name}
                      className="mc-chip-toggle mono"
                      aria-pressed={true}
                      title="点击移除该技能"
                      onClick={() => setDraft(old => ({ ...old, skills: old.skills.filter(s => s !== name) }))}>
                      <span>{name}</span>
                      <span aria-hidden="true" style={{ opacity: 0.75, marginLeft: 2 }}>×</span>
                    </button>)}
                  </div> : <span className="ag-skill-hint">未指定时，默认可使用本机 TRAE CLI 全部已安装的技能</span>}

                  <div className="ag-skill-picker">
                    <input
                      type="search"
                      className="ag-skill-search"
                      placeholder={`搜索本机检测到的 ${detectedSkills.length} 个 TRAE CLI 技能（如 lark / tavily / wiki）…`}
                      value={agentSkillQuery}
                      onChange={e => setAgentSkillQuery(e.target.value)}
                    />
                    <div className="ag-skill-list">
                      {!pickableSkills.length ? <div className="ag-skill-empty">
                        {agentSkillQuery ? "未找到匹配的本机技能" : "暂未检测到本机 TRAE CLI 技能"}
                      </div> : pickableSkills.map(skill => {
                        const checked = draft.skills.includes(skill.name);
                        const maxed = !checked && draft.skills.length >= 12;
                        return <button
                          type="button"
                          key={`${skill.source}:${skill.name}`}
                          className={"ag-skill-opt" + (checked ? " is-selected" : "")}
                          disabled={maxed}
                          onClick={() => setDraft(old => ({
                            ...old,
                            skills: checked
                              ? old.skills.filter(s => s !== skill.name)
                              : [...old.skills, skill.name],
                          }))}>
                          <span className={"ag-skill-check" + (checked ? " is-checked" : "")} aria-hidden="true">
                            {checked && <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M2.5 6.2 5 8.6 9.5 3.6" />
                            </svg>}
                          </span>
                          <div className="ag-skill-meta">
                            <div className="ag-skill-top">
                              <code>{skill.name}</code>
                              <span className="ag-skill-src">{skill.source}</span>
                            </div>
                            {skill.description && <small>{skill.description}</small>}
                          </div>
                        </button>;
                      })}
                    </div>
                  </div>
                </div>

                <label className="mc-field">
                  <span>默认执行权限</span>
                  <select value={draft.permission} onChange={e => setDraft(old => ({ ...old, permission: e.target.value as AgentPermission }))}>
                    {AGENT_PERMISSIONS.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
                  </select>
                </label>

                <div className="mc-detail-actions" style={{ justifyContent: "flex-end", paddingTop: 4 }}>
                  <button type="button" className="mc-btn-secondary" onClick={() => setEditingId(null)}>取消</button>
                  <button type="submit" className="mc-btn-primary" disabled={saving || !draft.name.trim()}>
                    {saving ? "保存中…" : editingId === "new" ? "创建智能体" : "保存配置"}
                  </button>
                </div>
              </form>
            </div> : <div className="mc-detail-inner">
              {!shownAgents.length ? <div className="mc-empty">
                <p>还没有自定义智能体</p>
                <button type="button" className="mc-btn-primary" onClick={openNewAgent}>新建智能体</button>
              </div> : <div className="mc-roster-list">
                {shownAgents.map(agent => {
                  const runs = activeRuns.filter(r => r.persona === agent.id);
                  const waiting = runs.some(r => !!r.approval);
                  const running = runs.length > 0;
                  return <div key={agent.id} className="mc-roster-row" onClick={() => openEditAgent(agent)}>
                    <div className="mc-roster-left">
                      <div className="mc-roster-avatar-wrap">
                        <AgentGlyph id={agent.id} avatar={agent.avatar} />
                        <span className={"mc-dot " + (waiting ? "waiting" : running ? "running" : "ready")} />
                      </div>
                      <div className="mc-roster-info">
                        <strong>{agent.name}</strong>
                        <span>
                          {agent.skills.length
                            ? (agent.skills.length <= 3 ? agent.skills.join(" · ") : `${agent.skills.slice(0, 2).join(" · ")} 等 ${agent.skills.length} 个技能`)
                            : (agent.role || "默认可用全部 TRAE CLI 技能")}
                          {agent.permission !== "inherit" ? ` · ${agentPermissionLabel(agent.permission)}` : ""}
                        </span>
                      </div>
                    </div>
                    <div className="mc-roster-right" onClick={e => e.stopPropagation()}>
                      {running && <span className={"mc-pill " + (waiting ? "warn" : "info")}>{waiting ? "待确认" : "运行中"}</span>}
                      <button type="button" className="mc-btn-ghost" onClick={() => openEditAgent(agent)}>配置</button>
                      <button type="button" className="mc-btn-secondary" onClick={() => onStartChat(agent)}>对话</button>
                    </div>
                  </div>;
                })}
              </div>}
            </div>}
          </div>
        </>}

        {section === "skills" && <>
          <div className="mc-topbar">
            <div className="mc-topbar-left">
              {selectedSkill ? <>
                <button type="button" className="mc-btn-ghost" onClick={() => setSelectedSkill(null)}>返回 Skills</button>
                <h2 style={{ fontFamily: "var(--font-mono)" }}>{selectedSkill.name}</h2>
              </> : <>
                <SkillIcon />
                <h2>TRAE CLI 已安装 Skills · {detectedSkills.length}</h2>
              </>}
            </div>
            <div className="mc-topbar-right">
              {!selectedSkill && (
                <button type="button" className="mc-btn-secondary" disabled={skillsLoading}
                  onClick={() => void loadSkills()}>刷新检测</button>
              )}
            </div>
          </div>
          {error && <div className="mc-banner error" role="alert">{error}</div>}
          <div className="mc-detail-pane">
            <div className="mc-detail-inner">
              {selectedSkill ? <>
                <p style={{ margin: 0, fontSize: 12, color: "var(--on-surface-variant)", fontFamily: "var(--font-mono)" }}>
                  {selectedSkill.source} · {selectedSkill.path}
                </p>
                <pre className="mc-pre">{skillDoc?.loading ? "正在读取 SKILL.md…" : (skillDoc?.content || "")}</pre>
              </> : <>
                <input
                  className="mc-search"
                  type="search"
                  placeholder="搜索本机 TRAE CLI 已安装的技能名称或说明…"
                  value={skillQuery}
                  onChange={e => setSkillQuery(e.target.value)}
                />
                {!filteredSkills.length ? <div className="mc-empty">
                  <p>{skillQuery ? "未找到匹配的技能" : "暂未在 TRAE CLI 技能目录检测到已安装的 Skill"}</p>
                </div> : <div className="mc-roster-list">
                  {filteredSkills.map(skill => <div key={`${skill.source}:${skill.name}`} className="mc-roster-row"
                    onClick={() => setSelectedSkill(skill)}>
                    <div className="mc-roster-left">
                      <div className="mc-roster-info">
                        <strong style={{ fontFamily: "var(--font-mono)" }}>{skill.name}</strong>
                        <span>{skill.description || skill.path}</span>
                      </div>
                    </div>
                    <div className="mc-roster-right">
                      <span className={"mc-pill" + (skill.system ? "" : " success")}>{skill.source}</span>
                    </div>
                  </div>)}
                </div>}
              </>}
            </div>
          </div>
        </>}

        {section === "memory" && <>
          <div className="mc-topbar">
            <div className="mc-topbar-left">
              <MemoryIcon />
              <h2>偏好记忆</h2>
            </div>
            <div className="mc-topbar-right">
              <button type="button" className="mc-btn-secondary" disabled={prefsLoading} onClick={() => void loadPreferences()}>刷新</button>
            </div>
          </div>
          {error && <div className="mc-banner error" role="alert">{error}</div>}
          {notice && <div className="mc-banner info" role="status">{notice}</div>}
          <div className="mc-detail-pane">
            <div className="mc-detail-inner">
              <form className="ag-pref-form" onSubmit={e => { e.preventDefault(); void addPreference(); }}>
                <input type="text" maxLength={280} disabled={saving}
                  placeholder="记录一条全体智能体共享的个人协作偏好…"
                  value={newPref} onChange={e => setNewPref(e.target.value)} />
                <button type="submit" className="mc-btn-primary" disabled={saving || !newPref.trim()}>记住</button>
              </form>
              {prefsLoading && prefs === null ? <div className="mc-empty"><p>读取中…</p></div> : !prefs?.length ? <div className="ag-empty-box">
                <p>还没有保存偏好记忆</p>
                <div className="ag-starter-list">
                  {PREFERENCE_STARTERS.map(sample => <button type="button" key={sample} className="ag-starter-chip" onClick={() => setNewPref(sample)}>{sample}</button>)}
                </div>
              </div> : <div className="ag-pref-list">
                {prefs.map(item => <article key={item.id} className="ag-pref-card">
                  {editingPrefId === item.id ? <form className="ag-pref-edit" onSubmit={e => { e.preventDefault(); void savePreferenceEdit(item.id); }}>
                    <input autoFocus maxLength={280} value={editingPrefText} disabled={saving}
                      onChange={e => setEditingPrefText(e.target.value)}
                      onKeyDown={e => { if (e.key === "Escape") { e.preventDefault(); setEditingPrefId(null); } }} />
                    <div className="ag-pref-edit-actions">
                      <button type="button" className="mc-btn-secondary" disabled={saving} onClick={() => setEditingPrefId(null)}>取消</button>
                      <button type="submit" className="mc-btn-primary" disabled={saving || !editingPrefText.trim()}>保存</button>
                    </div>
                  </form> : <>
                    <div className="ag-pref-main">
                      <span className="mc-dot ready" style={{ marginTop: 6 }} aria-hidden="true" />
                      <p>{item.text}</p>
                    </div>
                    <div className="ag-pref-actions">
                      <button type="button" className="mc-btn-ghost" disabled={saving} onClick={() => { setEditingPrefId(item.id); setEditingPrefText(item.text); }}>编辑</button>
                      <button type="button" className="mc-btn-ghost danger" disabled={saving} onClick={() => setDeletingPref(item)}>删除</button>
                    </div>
                  </>}
                </article>)}
              </div>}
            </div>
          </div>
        </>}

        {section === "runtime" && <>
          <div className="mc-topbar">
            <div className="mc-topbar-left">
              <TerminalIcon />
              <h2>运行时</h2>
            </div>
          </div>
          <div className="mc-detail-pane">
            <div className="mc-detail-inner">
              <div className="mc-roster-list">
                <div className="mc-roster-row" style={{ cursor: "default" }}>
                  <div className="mc-roster-left">
                    <span className={"mc-dot " + (traeOnline ? "ready" : "error")} />
                    <div className="mc-roster-info">
                      <strong>TRAE CLI (ACP)</strong>
                      <span>本地智能体执行引擎 · 沿用本机 traecli login 登录状态</span>
                    </div>
                  </div>
                  <span className={"mc-pill " + (traeOnline ? "success" : "error")}>{traeOnline ? "在线" : "未检测到"}</span>
                </div>
                <div className="mc-roster-row" style={{ cursor: "default" }}>
                  <div className="mc-roster-left">
                    <div className="mc-roster-info">
                      <strong>全局默认执行权限</strong>
                      <span>{permissionHint(perm.mode)}</span>
                    </div>
                  </div>
                  <div className="mc-seg inline" role="group" aria-label="默认执行权限">
                    {PERMISSION_OPTIONS.map(opt => <button type="button" key={opt.id} aria-pressed={perm.mode === opt.id}
                      disabled={perm.saving} onClick={() => void perm.setMode(opt.id)}>
                      {opt.id === "full" ? "Full 自动" : opt.label}
                    </button>)}
                  </div>
                </div>
                {runtimeInfo && <div className="mc-roster-row" style={{ cursor: "default" }}>
                  <div className="mc-roster-left">
                    <div className="mc-roster-info">
                      <strong>engineer-cli v{runtimeInfo.version}</strong>
                      <span>Node.js {runtimeInfo.nodeVersion} · {runtimeInfo.platform === "win32" ? "Windows" : runtimeInfo.platform} {runtimeInfo.architecture}</span>
                    </div>
                  </div>
                  <span className="mc-pill success">就绪</span>
                </div>}
              </div>
            </div>
          </div>
        </>}
      </div>
    </div>

    {deletingAgent && <div className="confirm-backdrop" onClick={() => !saving && setDeletingAgent(null)}>
      <div className="confirm-card" role="alertdialog" aria-modal="true" aria-labelledby="del-agent-title" onClick={e => e.stopPropagation()}>
        <div className="confirm-head">
          <h2 id="del-agent-title">要删除这位智能体吗？</h2>
          <button type="button" className="confirm-close" disabled={saving} aria-label="关闭" onClick={() => setDeletingAgent(null)}><CloseIcon /></button>
        </div>
        <p className="confirm-desc">{`将移除自定义智能体「${deletingAgent.name}」，已有聊天记录不会被删除。`}</p>
        <div className="confirm-actions">
          <button type="button" className="confirm-cancel" disabled={saving} onClick={() => setDeletingAgent(null)}>取消</button>
          <button type="button" className="confirm-delete" disabled={saving} onClick={() => void confirmDeleteAgent()}>删除</button>
        </div>
      </div>
    </div>}

    {deletingPref && <div className="confirm-backdrop" onClick={() => !saving && setDeletingPref(null)}>
      <div className="confirm-card" role="alertdialog" aria-modal="true" aria-labelledby="del-pref-title" onClick={e => e.stopPropagation()}>
        <div className="confirm-head">
          <h2 id="del-pref-title">要删除这条偏好吗？</h2>
          <button type="button" className="confirm-close" disabled={saving} aria-label="关闭" onClick={() => setDeletingPref(null)}><CloseIcon /></button>
        </div>
        <p className="confirm-desc">{`「${deletingPref.text}」将被从本机偏好记忆中移除。`}</p>
        <div className="confirm-actions">
          <button type="button" className="confirm-cancel" disabled={saving} onClick={() => setDeletingPref(null)}>取消</button>
          <button type="button" className="confirm-delete" disabled={saving} onClick={() => void confirmRemovePreference()}>删除</button>
        </div>
      </div>
    </div>}
  </div>;
}

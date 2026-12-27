import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { basename, openLocalArtifact } from "./artifacts";

const tabs = {
  tasks: "快捷任务",
  preferences: "偏好记忆",
  skills: "Skill 中心",
  capabilities: "CLI 能力",
} as const;

export type WorkbenchTab = keyof typeof tabs;

export function isWorkbenchTab(value: string): value is WorkbenchTab {
  return Object.hasOwn(tabs, value);
}

type ScenarioId = "review" | "ppt" | "wrapped";

type PreferenceItem = { id: string; text: string };
type PreferencesPayload = { preferences: PreferenceItem[] };

type SkillItem = {
  name: string;
  description?: string;
  status: "installed" | "not-installed" | "conflict" | string;
  path?: string;
};
type SkillsPayload = {
  agent?: string;
  scope?: string;
  targetDirectory?: string;
  packageVersion?: string;
  skills: SkillItem[];
};
type SkillShowPayload = { name: string; content: string };

type CapabilityCommand = {
  name: string;
  access: "read" | "local" | "write" | string;
  writePolicy?: string;
  description?: string;
};
type CapabilitiesPayload = { commands: CapabilityCommand[] };

type DispatchResult = { task: number; run: number | null; queued: boolean };

const SKILL_STATUS: Record<string, string> = {
  installed: "已安装",
  "not-installed": "未安装",
  conflict: "目录冲突",
};

const ACCESS_LABEL: Record<string, string> = {
  read: "只读",
  local: "本地",
  write: "写入",
};

const DOMAIN_LABEL: Record<string, string> = {
  review: "代码评审",
  ppt: "PPT 制作",
  skills: "技能管理",
  preferences: "偏好记忆",
  personality: "十六型人格",
  feedback: "反馈建议",
  system: "系统工具",
};

const PREFERENCE_STARTERS = [
  "默认使用简洁中文回答，代码评审先指出高优先级真实问题",
  "生成 PPT 或文档时保持结构清晰、要点精炼，避免空泛措辞",
  "修改代码前先说明改动范围和影响，优先给出可验证的测试命令",
];

const WRAPPED_PERIODS = ["最近 30 天", "最近 90 天", "今年", "全部历史"] as const;

function RefreshIcon() {
  return <svg className="wb-ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M13.2 8a5.2 5.2 0 1 1-1.4-3.5M13.2 2.8v2.7h-2.7" />
  </svg>;
}
function CloseIcon() {
  return <svg className="close-ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
    <path d="M4 4l8 8M12 4l-8 8" />
  </svg>;
}
function ReviewIcon() {
  return <svg className="wb-card-ic" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M6.5 6.5 3 10l3.5 3.5M13.5 6.5 17 10l-3.5 3.5M11.2 4.5l-2.4 11" />
  </svg>;
}
function SlidesIcon() {
  return <svg className="wb-card-ic" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="2.5" y="3.5" width="15" height="10.5" rx="2" />
    <path d="M10 14v3M6.5 17h7M6 7.5h4.5M6 10.5h8" />
  </svg>;
}
function ChartIcon() {
  return <svg className="wb-card-ic" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3.5 16.5h13M5.5 13V9.5M10 13V6M14.5 13V4.5" />
  </svg>;
}
function SparkIcon() {
  return <svg className="wb-card-ic" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M10 2.5 11.9 7.8 17.5 10l-5.6 2.2L10 17.5l-1.9-5.3L2.5 10l5.6-2.2L10 2.5Z" />
  </svg>;
}
function EditIcon() {
  return <svg className="wb-ic-sm" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M11.5 2.5a1.5 1.5 0 0 1 2.1 2.1L6 12.2l-3 .8.8-3 7.7-7.5Z" />
  </svg>;
}
function TrashIcon() {
  return <svg className="wb-ic-sm" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 4.5h10M6 4.5V3.2c0-.4.3-.7.7-.7h2.6c.4 0 .7.3.7.7v1.3M4.5 4.5l.6 8.3c0 .4.4.7.8.7h4.2c.4 0 .8-.3.8-.7l.6-8.3" />
  </svg>;
}
function DocIcon() {
  return <svg className="wb-ic-sm" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 2.5h5.5L12.5 5.5v8a1 1 0 0 1-1 1h-7.5a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1Z" />
    <path d="M9.5 2.5v3h3M5.5 8h5M5.5 10.5h3.5" />
  </svg>;
}
function SearchIcon() {
  return <svg className="wb-ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="7.2" cy="7.2" r="4.5" />
    <path d="m10.7 10.7 2.8 2.8" />
  </svg>;
}
function OpenFileIcon() {
  return <svg className="wb-ic-sm" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M6.5 3.5H3.8a1.3 1.3 0 0 0-1.3 1.3v7.4a1.3 1.3 0 0 0 1.3 1.3h7.4a1.3 1.3 0 0 0 1.3-1.3V9.5M9.5 2.5h4v4M8 8l5.2-5.2" />
  </svg>;
}

function buildScenarioTask(
  scenario: ScenarioId,
  fields: { repo: string; ref: string; focus: string; topic: string; outline: string; style: string; period: string },
): { name: string; content: string } {
  if (scenario === "review") {
    const repo = fields.repo.trim();
    const ref = fields.ref.trim();
    const focus = fields.focus.trim();
    const repoLabel = basename(repo) || "代码仓库";
    const lines = [
      `请使用 engineer-cli 的 code-review 技能对本地 Git 仓库进行证据化代码评审。`,
      `仓库路径：${repo}`,
      ref ? `评审范围：${ref}` : `评审范围：当前未提交改动（若工作区干净，则评审最近一次提交 HEAD~1..HEAD）`,
      focus ? `重点关注：${focus}` : "",
      `输出要求：先给整体结论，再按严重程度列出有文件路径和行号证据的问题及修复建议；不要直接修改仓库代码。`,
    ].filter(Boolean);
    return { name: `代码评审 · ${repoLabel}`, content: lines.join("\n") };
  }

  if (scenario === "ppt") {
    const topic = fields.topic.trim();
    const outline = fields.outline.trim();
    const style = fields.style.trim();
    const lines = [
      `请使用 engineer-cli 的 pptx 技能制作一份结构清晰、视觉精致的演示文稿（.pptx）。`,
      `演示主题：${topic}`,
      outline ? `核心内容与大纲：\n${outline}` : "",
      style ? `页数与风格要求：${style}` : `页数与风格要求：8-10 页，配色克制统一，每页突出核心信息`,
      `输出要求：完成后请在最终回复中直接给出生成的 .pptx 文件完整本地路径，方便我一键打开查看。`,
    ].filter(Boolean);
    return { name: `PPT 制作 · ${topic.slice(0, 24)}`, content: lines.join("\n") };
  }

  const repo = fields.repo.trim();
  const repoLabel = basename(repo) || "代码仓库";
  const focus = fields.focus.trim();
  const lines = [
    `请使用 engineer-cli 的 dev-wrapped 技能分析本地 Git 仓库提交历史并生成开发者复盘报告与可视化卡片。`,
    `仓库路径：${repo}`,
    `统计周期：${fields.period}`,
    focus ? `补充要求：${focus}` : "",
    `输出要求：总结核心贡献、开发节奏与技术亮点；若生成了本地 HTML/SVG/PNG 卡片文件，请在回复中给出完整文件路径。`,
  ].filter(Boolean);
  return { name: `开发者复盘 · ${repoLabel}`, content: lines.join("\n") };
}

export function Workbench({
  tab,
  onTabChange,
  sidebarToggle,
  onNavigate,
  onSendToChat,
}: {
  tab: WorkbenchTab;
  onTabChange: (tab: WorkbenchTab) => void;
  sidebarToggle?: ReactNode;
  onNavigate: (page: string) => void;
  onSendToChat: (prompt: string) => void;
}) {
  // Scenario modal state
  const [scenario, setScenario] = useState<ScenarioId | null>(null);
  const [repo, setRepo] = useState("");
  const [refRange, setRefRange] = useState("");
  const [focus, setFocus] = useState("");
  const [topic, setTopic] = useState("");
  const [outline, setOutline] = useState("");
  const [styleNote, setStyleNote] = useState("");
  const [period, setPeriod] = useState<string>(WRAPPED_PERIODS[0]);
  const [dispatching, setDispatching] = useState(false);

  // Personality card state
  const [personalityBusy, setPersonalityBusy] = useState(false);
  const [personalityPath, setPersonalityPath] = useState("");

  // Preferences state
  const [prefs, setPrefs] = useState<PreferenceItem[] | null>(null);
  const [prefsLoading, setPrefsLoading] = useState(false);
  const [newPref, setNewPref] = useState("");
  const [editingPrefId, setEditingPrefId] = useState<string | null>(null);
  const [editingPrefText, setEditingPrefText] = useState("");
  const [deletingPref, setDeletingPref] = useState<PreferenceItem | null>(null);

  // Skills state
  const [skillsData, setSkillsData] = useState<SkillsPayload | null>(null);
  const [skillsLoading, setSkillsLoading] = useState(false);
  const [skillBusy, setSkillBusy] = useState<string | null>(null);
  const [viewingSkill, setViewingSkill] = useState<{ name: string; content: string; loading: boolean } | null>(null);
  const [uninstallingSkill, setUninstallingSkill] = useState<string | null>(null);
  const [copiedDoc, setCopiedDoc] = useState(false);

  // Capabilities state
  const [caps, setCaps] = useState<CapabilityCommand[] | null>(null);
  const [capsLoading, setCapsLoading] = useState(false);
  const [capSearch, setCapSearch] = useState("");
  const [capDomain, setCapDomain] = useState("all");

  // Feedback banners
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [mutating, setMutating] = useState(false);

  const loadPreferences = useCallback(async () => {
    setPrefsLoading(true);
    setError("");
    try {
      const data = await invoke<PreferencesPayload>("cli_preferences", { action: "list" });
      setPrefs(data.preferences ?? []);
    } catch (e) {
      setError(String(e));
    } finally {
      setPrefsLoading(false);
    }
  }, []);

  const loadSkills = useCallback(async () => {
    setSkillsLoading(true);
    setError("");
    try {
      const data = await invoke<SkillsPayload>("settings_info", { topic: "skills" });
      setSkillsData(data);
    } catch (e) {
      setError(String(e));
    } finally {
      setSkillsLoading(false);
    }
  }, []);

  const loadCapabilities = useCallback(async () => {
    setCapsLoading(true);
    setError("");
    try {
      const data = await invoke<CapabilitiesPayload>("settings_info", { topic: "capabilities" });
      setCaps(data.commands ?? []);
    } catch (e) {
      setError(String(e));
    } finally {
      setCapsLoading(false);
    }
  }, []);

  useEffect(() => {
    setError("");
    setNotice("");
    if (tab === "preferences" && prefs === null) void loadPreferences();
    if (tab === "skills" && skillsData === null) void loadSkills();
    if (tab === "capabilities" && caps === null) void loadCapabilities();
  }, [tab, prefs, skillsData, caps, loadPreferences, loadSkills, loadCapabilities]);

  useEffect(() => {
    const hasModal = !!scenario || !!viewingSkill || !!deletingPref || !!uninstallingSkill;
    if (!hasModal) return;
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      if (dispatching || mutating) return;
      if (deletingPref) setDeletingPref(null);
      else if (uninstallingSkill) setUninstallingSkill(null);
      else if (viewingSkill) setViewingSkill(null);
      else if (scenario) setScenario(null);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [scenario, viewingSkill, deletingPref, uninstallingSkill, dispatching, mutating]);

  function openScenario(id: ScenarioId) {
    setError("");
    setNotice("");
    setScenario(id);
  }

  function currentScenarioValid() {
    if (scenario === "review" || scenario === "wrapped") return repo.trim().length > 0;
    if (scenario === "ppt") return topic.trim().length > 0;
    return false;
  }

  async function dispatchScenario(mode: "background" | "chat") {
    if (!scenario || !currentScenarioValid() || dispatching) return;
    const built = buildScenarioTask(scenario, {
      repo,
      ref: refRange,
      focus,
      topic,
      outline,
      style: styleNote,
      period,
    });
    if (mode === "chat") {
      setScenario(null);
      onSendToChat(built.content);
      return;
    }
    setDispatching(true);
    setError("");
    try {
      const res = await invoke<DispatchResult>("automation_action", {
        action: "dispatch",
        id: 0,
        input: built,
      });
      setScenario(null);
      if (res.run != null) onNavigate("run-" + res.run);
      else onNavigate("automation");
    } catch (e) {
      setError(String(e));
    } finally {
      setDispatching(false);
    }
  }

  async function launchPersonality() {
    if (personalityBusy) return;
    setPersonalityBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await invoke<{ path: string }>("cli_personality_html");
      setPersonalityPath(res.path);
      setNotice(`已生成并在浏览器打开：${basename(res.path)}`);
    } catch (e) {
      setError(String(e));
    } finally {
      setPersonalityBusy(false);
    }
  }

  async function addPreference() {
    const text = newPref.trim();
    if (!text || mutating) return;
    setMutating(true);
    setError("");
    try {
      await invoke("cli_preferences", { action: "add", text });
      setNewPref("");
      await loadPreferences();
      setNotice("已记住这条偏好");
    } catch (e) {
      setError(String(e));
    } finally {
      setMutating(false);
    }
  }

  async function savePreferenceEdit(id: string) {
    const text = editingPrefText.trim();
    if (!text || mutating) return;
    setMutating(true);
    setError("");
    try {
      await invoke("cli_preferences", { action: "edit", id, text });
      setEditingPrefId(null);
      setEditingPrefText("");
      await loadPreferences();
    } catch (e) {
      setError(String(e));
    } finally {
      setMutating(false);
    }
  }

  async function confirmRemovePreference() {
    if (!deletingPref || mutating) return;
    setMutating(true);
    setError("");
    try {
      await invoke("cli_preferences", { action: "remove", id: deletingPref.id });
      setDeletingPref(null);
      await loadPreferences();
    } catch (e) {
      setError(String(e));
    } finally {
      setMutating(false);
    }
  }

  async function runSkillAction(action: "install" | "update" | "uninstall", name?: string) {
    if (skillBusy) return;
    setSkillBusy(name ? `${action}:${name}` : `${action}:all`);
    setError("");
    setNotice("");
    try {
      await invoke("cli_skill_action", { action, name: name ?? null });
      setUninstallingSkill(null);
      await loadSkills();
      const label = action === "install" ? "安装" : action === "update" ? "更新" : "卸载";
      setNotice(name ? `已完成 ${name} 的${label}` : `已完成全部技能${label}`);
    } catch (e) {
      setError(String(e));
    } finally {
      setSkillBusy(null);
    }
  }

  async function openSkillDoc(name: string) {
    setCopiedDoc(false);
    setViewingSkill({ name, content: "", loading: true });
    try {
      const data = await invoke<SkillShowPayload>("cli_skill_action", { action: "show", name });
      setViewingSkill({ name: data.name || name, content: data.content || "（暂无文档内容）", loading: false });
    } catch (e) {
      setViewingSkill({ name, content: `读取失败：${String(e)}`, loading: false });
    }
  }

  function refreshActiveTab() {
    if (tab === "preferences") void loadPreferences();
    else if (tab === "skills") void loadSkills();
    else if (tab === "capabilities") void loadCapabilities();
  }

  const skills = skillsData?.skills ?? [];
  const installedCount = skills.filter(s => s.status === "installed").length;
  const notInstalledCount = skills.filter(s => s.status === "not-installed").length;
  const conflictCount = skills.filter(s => s.status === "conflict").length;

  const groupedCaps = useMemo(() => {
    const list = caps ?? [];
    const q = capSearch.trim().toLowerCase();
    const filtered = list.filter(c => {
      const domain = c.name.split(" ")[0] || "other";
      if (capDomain !== "all" && domain !== capDomain) return false;
      if (!q) return true;
      return c.name.toLowerCase().includes(q) || (c.description ?? "").toLowerCase().includes(q);
    });
    const map = new Map<string, CapabilityCommand[]>();
    for (const cmd of filtered) {
      const domain = cmd.name.split(" ")[0] || "other";
      const arr = map.get(domain) ?? [];
      arr.push(cmd);
      map.set(domain, arr);
    }
    return Array.from(map.entries());
  }, [caps, capSearch, capDomain]);

  const domains = useMemo(() => {
    const set = new Set<string>();
    for (const cmd of caps ?? []) {
      set.add(cmd.name.split(" ")[0] || "other");
    }
    return Array.from(set);
  }, [caps]);

  return <div className="wb-page">
    <div className="wb-header">
      <div className="view-header-left">
        {sidebarToggle}
        <h1>能力中心</h1>
      </div>
      {tab !== "tasks" && <button type="button" className="wb-btn-secondary"
        disabled={prefsLoading || skillsLoading || capsLoading || !!skillBusy}
        onClick={refreshActiveTab}>
        <RefreshIcon />
        <span>刷新</span>
      </button>}
    </div>

    <div className="wb-tabs" role="tablist" aria-label="能力中心分类">
      {(Object.keys(tabs) as WorkbenchTab[]).map(key => {
        const badge = key === "preferences" && prefs && prefs.length > 0
          ? String(prefs.length)
          : key === "skills" && skillsData
            ? `${installedCount}/${skills.length}`
            : null;
        return <button
          type="button"
          key={key}
          role="tab"
          aria-selected={tab === key}
          onClick={() => onTabChange(key)}>
          <span>{tabs[key]}</span>
          {badge && <em className="wb-tab-badge">{badge}</em>}
        </button>;
      })}
    </div>

    {error && <p className="wb-alert" role="alert">{error}</p>}
    {notice && <div className="wb-notice" role="status">
      <span>{notice}</span>
      {personalityPath && tab === "tasks" && <button type="button" className="wb-link-btn"
        onClick={() => void openLocalArtifact(personalityPath).catch(e => setError(String(e)))}>
        <OpenFileIcon />
        <span>重新打开</span>
      </button>}
    </div>}

    {tab === "tasks" && <section className="wb-section" aria-label="快捷任务">
      <div className="wb-grid">
        <article className="wb-card" onClick={() => openScenario("review")}>
          <div className="wb-card-top">
            <span className="wb-icon-box tone-teal"><ReviewIcon /></span>
            <code className="wb-tag">code-review</code>
          </div>
          <h2>代码评审</h2>
          <p>指定本机 Git 仓库与分支范围，发起基于文件与行号证据的只读评审，可后台执行并推送结论。</p>
          <div className="wb-card-foot">
            <button type="button" className="wb-btn-card" onClick={e => { e.stopPropagation(); openScenario("review"); }}>
              发起评审
            </button>
          </div>
        </article>

        <article className="wb-card" onClick={() => openScenario("ppt")}>
          <div className="wb-card-top">
            <span className="wb-icon-box tone-indigo"><SlidesIcon /></span>
            <code className="wb-tag">pptx</code>
          </div>
          <h2>PPT 制作</h2>
          <p>输入主题与核心大纲，调用内置演示技能生成精美 .pptx 文件，完成后在任务详情中一键打开。</p>
          <div className="wb-card-foot">
            <button type="button" className="wb-btn-card" onClick={e => { e.stopPropagation(); openScenario("ppt"); }}>
              开始制作
            </button>
          </div>
        </article>

        <article className="wb-card" onClick={() => openScenario("wrapped")}>
          <div className="wb-card-top">
            <span className="wb-icon-box tone-amber"><ChartIcon /></span>
            <code className="wb-tag">dev-wrapped</code>
          </div>
          <h2>开发者复盘</h2>
          <p>基于本地仓库提交历史生成阶段工作复盘与可视化卡片，提炼技术亮点与交付节奏。</p>
          <div className="wb-card-foot">
            <button type="button" className="wb-btn-card" onClick={e => { e.stopPropagation(); openScenario("wrapped"); }}>
              生成复盘
            </button>
          </div>
        </article>

        <article className="wb-card">
          <div className="wb-card-top">
            <span className="wb-icon-box tone-emerald"><SparkIcon /></span>
            <code className="wb-tag">personality</code>
          </div>
          <h2>十六型人格自测</h2>
          <p>直接生成完全离线的交互式中文人格测试页面，并在默认浏览器中打开，数据仅保留在本机。</p>
          <div className="wb-card-foot">
            <button type="button" className="wb-btn-card" disabled={personalityBusy}
              onClick={() => void launchPersonality()}>
              {personalityBusy ? "正在生成…" : "生成并打开"}
            </button>
            {personalityPath && <button type="button" className="wb-link-btn"
              onClick={() => void openLocalArtifact(personalityPath).catch(e => setError(String(e)))}>
              <OpenFileIcon />
              <span>再次打开</span>
            </button>}
          </div>
        </article>
      </div>
    </section>}

    {tab === "preferences" && <section className="wb-section" aria-label="协作偏好记忆">
      <form className="wb-pref-form" onSubmit={e => { e.preventDefault(); void addPreference(); }}>
        <input
          type="text"
          maxLength={280}
          disabled={mutating}
          placeholder="记录一条长期协作偏好，例如：默认用简洁中文回复，代码评审先指出高危问题…"
          value={newPref}
          onChange={e => setNewPref(e.target.value)}
        />
        <button type="submit" className="wb-btn-primary" disabled={mutating || !newPref.trim()}>
          记住
        </button>
      </form>

      {prefsLoading && prefs === null ? <p className="wb-status">读取偏好中…</p> : !prefs?.length ? <div className="wb-empty-box">
        <p>还没有保存协作偏好</p>
        <div className="wb-starter-list">
          {PREFERENCE_STARTERS.map(sample => <button type="button" key={sample} className="wb-starter-chip"
            onClick={() => setNewPref(sample)}>
            {sample}
          </button>)}
        </div>
      </div> : <div className="wb-pref-list">
        {prefs.map(item => <article key={item.id} className="wb-pref-card">
          {editingPrefId === item.id ? <form className="wb-pref-edit" onSubmit={e => { e.preventDefault(); void savePreferenceEdit(item.id); }}>
            <input
              autoFocus
              maxLength={280}
              value={editingPrefText}
              disabled={mutating}
              onChange={e => setEditingPrefText(e.target.value)}
              onKeyDown={e => { if (e.key === "Escape") { e.preventDefault(); setEditingPrefId(null); } }}
            />
            <div className="wb-pref-edit-actions">
              <button type="button" className="wb-btn-secondary" disabled={mutating} onClick={() => setEditingPrefId(null)}>取消</button>
              <button type="submit" className="wb-btn-primary" disabled={mutating || !editingPrefText.trim()}>保存</button>
            </div>
          </form> : <>
            <div className="wb-pref-main">
              <span className="wb-pref-dot" aria-hidden="true" />
              <p>{item.text}</p>
            </div>
            <div className="wb-pref-actions">
              <button type="button" className="wb-icon-action" title="编辑偏好" aria-label="编辑偏好"
                disabled={mutating}
                onClick={() => { setEditingPrefId(item.id); setEditingPrefText(item.text); }}>
                <EditIcon />
              </button>
              <button type="button" className="wb-icon-action danger" title="删除偏好" aria-label="删除偏好"
                disabled={mutating}
                onClick={() => setDeletingPref(item)}>
                <TrashIcon />
              </button>
            </div>
          </>}
        </article>)}
      </div>}
    </section>}

    {tab === "skills" && <section className="wb-section" aria-label="Skill 中心">
      {skillsLoading && !skillsData ? <p className="wb-status">读取技能状态中…</p> : skillsData && <>
        <div className="wb-summary-bar">
          <div className="wb-summary-meta">
            <strong>已安装 {installedCount} / {skills.length}</strong>
            {conflictCount > 0 && <span className="wb-pill warn">冲突 {conflictCount}</span>}
            {skillsData.targetDirectory && <code className="wb-dir" title={skillsData.targetDirectory}>{skillsData.targetDirectory}</code>}
          </div>
          <div className="wb-summary-actions">
            {notInstalledCount > 0 && <button type="button" className="wb-btn-primary" disabled={!!skillBusy}
              onClick={() => void runSkillAction("install")}>
              {skillBusy === "install:all" ? "安装中…" : "全部安装"}
            </button>}
            {installedCount > 0 && <button type="button" className="wb-btn-secondary" disabled={!!skillBusy}
              onClick={() => void runSkillAction("update")}>
              {skillBusy === "update:all" ? "更新中…" : "全部更新"}
            </button>}
          </div>
        </div>

        <div className="wb-skill-grid">
          {skills.map(skill => {
            const busyThis = skillBusy?.endsWith(":" + skill.name) || skillBusy?.endsWith(":all");
            return <article key={skill.name} className={"wb-skill-card" + (skill.status === "conflict" ? " is-conflict" : "")}>
              <div className="wb-skill-head">
                <strong>{skill.name}</strong>
                <span className="wb-pill" data-status={skill.status}>{SKILL_STATUS[skill.status] ?? skill.status}</span>
              </div>
              <p className="wb-skill-desc">{skill.description || "内置 CLI 扩展技能"}</p>
              {skill.status === "conflict" && skill.path && <code className="wb-conflict-path" title={skill.path}>{skill.path}</code>}
              <div className="wb-skill-foot">
                <button type="button" className="wb-btn-ghost" onClick={() => void openSkillDoc(skill.name)}>
                  <DocIcon />
                  <span>查看文档</span>
                </button>
                <div className="wb-skill-ops">
                  {skill.status === "not-installed" && <button type="button" className="wb-btn-primary sm" disabled={!!skillBusy}
                    onClick={() => void runSkillAction("install", skill.name)}>
                    {busyThis && skillBusy === `install:${skill.name}` ? "安装中…" : "安装"}
                  </button>}
                  {skill.status === "installed" && <>
                    <button type="button" className="wb-btn-secondary sm" disabled={!!skillBusy}
                      onClick={() => void runSkillAction("update", skill.name)}>
                      {busyThis && skillBusy === `update:${skill.name}` ? "更新中…" : "更新"}
                    </button>
                    <button type="button" className="wb-btn-ghost danger" disabled={!!skillBusy}
                      onClick={() => setUninstallingSkill(skill.name)}>
                      卸载
                    </button>
                  </>}
                </div>
              </div>
            </article>;
          })}
        </div>
      </>}
    </section>}

    {tab === "capabilities" && <section className="wb-section" aria-label="CLI 能力目录">
      <div className="wb-cap-toolbar">
        <label className="wb-search-box">
          <SearchIcon />
          <input
            type="search"
            placeholder="搜索命令名称或功能说明…"
            value={capSearch}
            onChange={e => setCapSearch(e.target.value)}
          />
        </label>
        {caps && <span className="wb-cap-count">共 {caps.length} 项</span>}
      </div>

      {domains.length > 0 && <div className="wb-domain-pills" role="group" aria-label="按命令域筛选">
        <button type="button" aria-pressed={capDomain === "all"} onClick={() => setCapDomain("all")}>全部</button>
        {domains.map(d => <button type="button" key={d} aria-pressed={capDomain === d} onClick={() => setCapDomain(d)}>
          {DOMAIN_LABEL[d] ?? d}
        </button>)}
      </div>}

      {capsLoading && caps === null ? <p className="wb-status">读取 CLI 能力目录中…</p> : !groupedCaps.length ? (
        <p className="wb-status">未找到匹配的 CLI 命令</p>
      ) : <div className="wb-cap-groups">
        {groupedCaps.map(([domain, items]) => <div key={domain} className="wb-cap-group">
          <h2 className="wb-group-title">{DOMAIN_LABEL[domain] ?? domain} <span>{domain}</span></h2>
          <div className="wb-cap-panel">
            {items.map(cmd => <div key={cmd.name} className="wb-cap-row">
              <div className="wb-cap-info">
                <div className="wb-cap-name-line">
                  <code>engineer-cli {cmd.name}</code>
                  <span className="wb-access-pill" data-access={cmd.access}>{ACCESS_LABEL[cmd.access] ?? cmd.access}</span>
                </div>
                {cmd.description && <p>{cmd.description}</p>}
              </div>
              <button type="button" className="wb-btn-ghost wb-cap-try"
                onClick={() => onSendToChat(`请帮我用 engineer-cli ${cmd.name} 完成相关操作，或先说明需要提供哪些参数。`)}>
                去对话使用
              </button>
            </div>)}
          </div>
        </div>)}
      </div>}
    </section>}

    {/* Scenario Dispatch Modal */}
    {scenario && <div className="confirm-backdrop" onClick={() => !dispatching && setScenario(null)}>
      <div className="confirm-card wb-modal" role="dialog" aria-modal="true" aria-labelledby="wb-modal-title"
        onClick={e => e.stopPropagation()}>
        <div className="confirm-head">
          <div className="wb-modal-head-left">
            <span className={"wb-icon-box sm " + (scenario === "review" ? "tone-teal" : scenario === "ppt" ? "tone-indigo" : "tone-amber")}>
              {scenario === "review" ? <ReviewIcon /> : scenario === "ppt" ? <SlidesIcon /> : <ChartIcon />}
            </span>
            <h2 id="wb-modal-title">
              {scenario === "review" ? "发起代码评审" : scenario === "ppt" ? "制作演示文稿" : "生成开发者复盘"}
            </h2>
          </div>
          <button type="button" className="confirm-close" disabled={dispatching} aria-label="关闭" onClick={() => setScenario(null)}>
            <CloseIcon />
          </button>
        </div>

        <form className="wb-modal-form" onSubmit={e => { e.preventDefault(); void dispatchScenario("background"); }}>
          {(scenario === "review" || scenario === "wrapped") && <label>
            <span>本地仓库路径</span>
            <input
              autoFocus
              required
              placeholder="例如：C:\Users\swart\projects\my-app"
              value={repo}
              onChange={e => setRepo(e.target.value)}
            />
          </label>}

          {scenario === "review" && <>
            <label>
              <span>评审范围（选填）</span>
              <input
                placeholder="例如：HEAD~1..HEAD 或 origin/main..HEAD，留空审当前改动"
                value={refRange}
                onChange={e => setRefRange(e.target.value)}
              />
            </label>
            <label>
              <span>重点关注（选填）</span>
              <textarea
                rows={3}
                placeholder="例如：并发安全、边界条件、性能回归或接口兼容性"
                value={focus}
                onChange={e => setFocus(e.target.value)}
              />
            </label>
          </>}

          {scenario === "ppt" && <>
            <label>
              <span>演示主题</span>
              <input
                autoFocus
                required
                placeholder="例如：2026 Q2 工程效能与架构演进汇报"
                value={topic}
                onChange={e => setTopic(e.target.value)}
              />
            </label>
            <label>
              <span>核心内容或大纲（选填）</span>
              <textarea
                rows={3}
                placeholder="列出关键章节、数据亮点或想强调的结论"
                value={outline}
                onChange={e => setOutline(e.target.value)}
              />
            </label>
            <label>
              <span>页数与风格（选填）</span>
              <input
                placeholder="例如：10 页 · 简洁商务风 · 保存到桌面"
                value={styleNote}
                onChange={e => setStyleNote(e.target.value)}
              />
            </label>
          </>}

          {scenario === "wrapped" && <>
            <div className="wb-field-group">
              <span className="wb-field-label">统计周期</span>
              <div className="wb-period-chips" role="group" aria-label="统计周期">
                {WRAPPED_PERIODS.map(item => <button type="button" key={item}
                  aria-pressed={period === item} onClick={() => setPeriod(item)}>
                  {item}
                </button>)}
              </div>
            </div>
            <label>
              <span>补充偏好（选填）</span>
              <textarea
                rows={2}
                placeholder="例如：重点回顾某个模块、指定输出目录或卡片风格"
                value={focus}
                onChange={e => setFocus(e.target.value)}
              />
            </label>
          </>}

          <div className="wb-modal-actions">
            <button type="button" className="confirm-cancel" disabled={dispatching || !currentScenarioValid()}
              onClick={() => void dispatchScenario("chat")}>
              发到对话
            </button>
            <button type="submit" className="wb-btn-primary lg" disabled={dispatching || !currentScenarioValid()}>
              {dispatching ? "正在启动…" : "后台执行"}
            </button>
          </div>
        </form>
      </div>
    </div>}

    {/* Skill Document Viewer Modal */}
    {viewingSkill && <div className="confirm-backdrop" onClick={() => setViewingSkill(null)}>
      <div className="confirm-card wb-doc-modal" role="dialog" aria-modal="true" aria-labelledby="wb-doc-title"
        onClick={e => e.stopPropagation()}>
        <div className="confirm-head">
          <h2 id="wb-doc-title">{viewingSkill.name} · SKILL.md</h2>
          <button type="button" className="confirm-close" aria-label="关闭" onClick={() => setViewingSkill(null)}>
            <CloseIcon />
          </button>
        </div>
        <div className="wb-doc-body">
          {viewingSkill.loading ? <p className="wb-status">读取技能文档中…</p> : <pre>{viewingSkill.content}</pre>}
        </div>
        <div className="confirm-actions">
          {!viewingSkill.loading && <button type="button" className="confirm-cancel" onClick={() => {
            void navigator.clipboard?.writeText(viewingSkill.content).then(() => setCopiedDoc(true)).catch(() => {});
          }}>{copiedDoc ? "已复制" : "复制文档"}</button>}
          <button type="button" className="wb-btn-primary lg" onClick={() => setViewingSkill(null)}>关闭</button>
        </div>
      </div>
    </div>}

    {/* Preference Delete Confirm Modal */}
    {deletingPref && <div className="confirm-backdrop" onClick={() => !mutating && setDeletingPref(null)}>
      <div className="confirm-card" role="alertdialog" aria-modal="true" aria-labelledby="del-pref-title"
        onClick={e => e.stopPropagation()}>
        <div className="confirm-head">
          <h2 id="del-pref-title">要删除这条偏好吗？</h2>
          <button type="button" className="confirm-close" disabled={mutating} aria-label="关闭" onClick={() => setDeletingPref(null)}>
            <CloseIcon />
          </button>
        </div>
        <p className="confirm-desc">{`「${deletingPref.text}」将被从本机偏好记忆中移除。`}</p>
        <div className="confirm-actions">
          <button type="button" className="confirm-cancel" disabled={mutating} onClick={() => setDeletingPref(null)}>取消</button>
          <button type="button" className="confirm-delete" disabled={mutating} onClick={() => void confirmRemovePreference()}>删除</button>
        </div>
      </div>
    </div>}

    {/* Skill Uninstall Confirm Modal */}
    {uninstallingSkill && <div className="confirm-backdrop" onClick={() => !skillBusy && setUninstallingSkill(null)}>
      <div className="confirm-card" role="alertdialog" aria-modal="true" aria-labelledby="del-skill-title"
        onClick={e => e.stopPropagation()}>
        <div className="confirm-head">
          <h2 id="del-skill-title">要卸载这项技能吗？</h2>
          <button type="button" className="confirm-close" disabled={!!skillBusy} aria-label="关闭" onClick={() => setUninstallingSkill(null)}>
            <CloseIcon />
          </button>
        </div>
        <p className="confirm-desc">{`将从当前 TRAE 技能目录移除「${uninstallingSkill}」，后续可随时在此重新安装。`}</p>
        <div className="confirm-actions">
          <button type="button" className="confirm-cancel" disabled={!!skillBusy} onClick={() => setUninstallingSkill(null)}>取消</button>
          <button type="button" className="confirm-delete" disabled={!!skillBusy}
            onClick={() => void runSkillAction("uninstall", uninstallingSkill)}>卸载</button>
        </div>
      </div>
    </div>}
  </div>;
}

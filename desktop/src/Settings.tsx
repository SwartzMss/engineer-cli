import { useEffect, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { load } from "./petWindow";
import { Character, characters, ids, type CharacterId } from "./characters";
import { petSide, type PetSize } from "./placement";
import { PERMISSION_OPTIONS, permissionHint, type PermissionMode } from "./PermissionPicker";

const tabs = {
  general: "常规",
  wardrobe: "外观与角色",
  notifications: "消息通知",
  capabilities: "CLI 能力目录",
  about: "关于与更新",
} as const;
export type SettingsTab = keyof typeof tabs;
export function isSettingsTab(value: string): value is SettingsTab {
  return Object.hasOwn(tabs, value);
}

type NavItem = {
  id: SettingsTab;
  label: string;
  group: "preferences" | "system";
  keywords: string;
  icon: () => ReactNode;
};

function GearIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
    <circle cx="12" cy="12" r="3" />
  </svg>;
}
function PaletteIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="13.5" cy="6.5" r=".7" fill="currentColor" />
    <circle cx="17.5" cy="10.5" r=".7" fill="currentColor" />
    <circle cx="8.5" cy="7.5" r=".7" fill="currentColor" />
    <circle cx="6.5" cy="12.5" r=".7" fill="currentColor" />
    <path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z" />
  </svg>;
}
function BellIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
    <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
  </svg>;
}
function PlugIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 22v-5" />
    <path d="M9 8V2" />
    <path d="M15 8V2" />
    <path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z" />
  </svg>;
}
function InfoIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="10" />
    <path d="M12 16v-4" />
    <path d="M12 8h.01" />
  </svg>;
}
function SearchIcon() {
  return <svg className="settings-search-ic" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="9" cy="9" r="5.5" />
    <path d="m13.2 13.2 3.3 3.3" />
  </svg>;
}

const NAV_ITEMS: NavItem[] = [
  {
    id: "general",
    label: "常规",
    group: "preferences",
    keywords: "开机自启动 桌宠置顶 重置位置 trae cli 执行权限 full 工作区 只读 引擎 窗口",
    icon: GearIcon,
  },
  {
    id: "wardrobe",
    label: "外观与角色",
    group: "preferences",
    keywords: "角色 装扮 皮肤 未来猫 小跃 悬浮球 桌宠 显示模式 大小 尺寸",
    icon: PaletteIcon,
  },
  {
    id: "notifications",
    label: "消息通知",
    group: "preferences",
    keywords: "免打扰 提示音 声音 铃声 消息中心 气泡 角标",
    icon: BellIcon,
  },
  {
    id: "capabilities",
    label: "CLI 能力目录",
    group: "system",
    keywords: "engineer-cli 子命令 能力 目录 权限 标签 只读 本地 写入",
    icon: PlugIcon,
  },
  {
    id: "about",
    label: "关于与更新",
    group: "system",
    keywords: "版本 本机环境 node windows 操作系统 自动更新 检查更新",
    icon: InfoIcon,
  },
];

type Preferences = {
  version: string;
  autostart: boolean | null;
  character: CharacterId;
  size: PetSize;
  compact: boolean | null;
  top: boolean;
  agent: string;
  sound?: boolean;
  permission?: PermissionMode;
};
type Agent = { name: string; available: boolean };
type Monitor = { quiet: boolean };

function Row({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return <div className="option"><div><strong>{title}</strong>{hint && <small>{hint}</small>}</div>{children}</div>;
}
function Switch({ title, hint, value, onChange }: { title: string; hint?: string; value: boolean | null; onChange: () => void }) {
  return <Row title={title} hint={hint}><button type="button" className="switch" role="switch" aria-label={title}
    aria-checked={!!value} disabled={value === null} onClick={onChange} /></Row>;
}

type Runtime = { version: string; nodeVersion: string; platform: string; architecture: string };
type Updates = { mode: "check" | "install" | "off"; registry?: string; checked?: number; outcome?: string; latest?: string };
type Capability = { name: string; access: string; description?: string };
const ACCESS_LABEL: Record<string, string> = { read: "只读", local: "本地", write: "写入" };
const UPDATE_MODES: { id: Updates["mode"]; label: string }[] = [
  { id: "check", label: "仅检查" },
  { id: "install", label: "自动安装" },
  { id: "off", label: "关闭" },
];
const outcomes: Record<string, string> = {
  checking: "检查中", available: "可更新", current: "已是最新", installed: "已安装", failed: "检查失败",
};

function Info<T>({ topic, children }: {
  topic: "runtime"; children: (data: T) => ReactNode;
}) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    void invoke<T>("settings_info", { topic })
      .then(value => { if (current) setData(value); })
      .catch(e => { if (current) setError(String(e)); });
    return () => { current = false; };
  }, [topic]);
  if (error) return <p role="alert">{error}</p>;
  return data ? children(data) : <p role="status">读取中…</p>;
}

export function Settings({
  tab,
  onTabChange,
}: {
  tab: SettingsTab;
  onTabChange: (tab: SettingsTab) => void;
}) {
  const [prefs, setPrefs] = useState<Preferences>();
  const [monitor, setMonitor] = useState<Monitor>();
  const [agents, setAgents] = useState<Agent[]>([]);
  const [revision, refresh] = useState(0);
  const [update, setUpdate] = useState("");
  const [updatesInfo, setUpdatesInfo] = useState<Updates | null>(null);
  const [registryDraft, setRegistryDraft] = useState("");
  const [desktopCheck, setDesktopCheck] = useState<{
    currentVersion: string;
    latestVersion: string;
    updateAvailable: boolean;
    packageName: string;
    registry?: string | null;
    notes?: string;
  } | null>(null);
  const [desktopStatus, setDesktopStatus] = useState("");
  const [desktopInstalling, setDesktopInstalling] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [navQuery, setNavQuery] = useState("");
  const [caps, setCaps] = useState<Capability[] | null>(null);
  const [capsLoading, setCapsLoading] = useState(false);
  const [capQuery, setCapQuery] = useState("");

  useEffect(() => {
    void Promise.all([invoke<Preferences>("preferences"), invoke<Monitor>("inbox_state"), invoke<Agent[]>("agents")])
      .then(([saved, box, list]) => {
        setPrefs({ ...saved, compact: saved.compact ?? load().compact });
        setMonitor(box);
        setAgents(list);
      }).catch(e => setError(String(e)));
  }, []);

  useEffect(() => {
    if (tab !== "capabilities") return;
    let live = true;
    setCapsLoading(true);
    setError("");
    void invoke<{ commands: Capability[] }>("settings_info", { topic: "capabilities" })
      .then(data => { if (live) setCaps(data.commands ?? []); })
      .catch(e => { if (live) setError(String(e)); })
      .finally(() => { if (live) setCapsLoading(false); });
    return () => { live = false; };
  }, [tab, revision]);

  useEffect(() => {
    if (tab !== "about") return;
    let live = true;
    void invoke<Updates>("settings_info", { topic: "updates" })
      .then(data => {
        if (!live) return;
        setUpdatesInfo(data);
        setRegistryDraft(data.registry ?? "");
      })
      .catch(e => { if (live) setError(String(e)); });
    return () => { live = false; };
  }, [tab, revision]);

  async function saveUpdateConfig(mode: Updates["mode"], registry?: string) {
    await perform(async () => {
      const updated = await invoke<Updates>("configure_cli_update", {
        mode,
        registry: registry === undefined ? null : registry,
      });
      setUpdatesInfo(updated);
      setRegistryDraft(updated.registry ?? "");
      setUpdate(
        registry === undefined
          ? `已将更新策略切换为「${UPDATE_MODES.find(m => m.id === mode)?.label ?? mode}」`
          : updated.registry
            ? `已保存自定义 npm 源：${updated.registry}`
            : "已恢复沿用本机 npm 默认源",
      );
    });
  }

  async function perform(action: () => Promise<void>) {
    if (saving) return;
    setSaving(true);
    setError("");
    try { await action(); } catch (e) { setError(String(e)); }
    finally { setSaving(false); }
  }
  function change(key: keyof Preferences, value: string | boolean) {
    void perform(async () => {
      await invoke("configure", { key, value });
      setPrefs(p => p && { ...p, [key]: value });
    });
  }
  function notify(action: "quiet") {
    void perform(async () => setMonitor(await invoke<Monitor>("inbox_action", { action })));
  }
  function check() {
    void perform(async () => {
      setUpdate("正在检查…");
      try {
        const result = await invoke<{ latest: string; available: boolean }>("check_update");
        setUpdate(result.available ? "可更新到 " + result.latest : "已是最新版本");
        refresh(n => n + 1);
      } catch (e) { setUpdate(String(e)); }
    });
  }
  function checkDesktop() {
    void perform(async () => {
      setDesktopStatus("正在从 npm 源检查桌面主程序版本…");
      setDesktopCheck(null);
      try {
        const result = await invoke<{
          currentVersion: string;
          latestVersion: string;
          updateAvailable: boolean;
          packageName: string;
          registry?: string | null;
          notes?: string;
        }>("check_desktop_update");
        setDesktopCheck(result);
        setDesktopStatus(
          result.updateAvailable
            ? `发现桌面端新版本 v${result.latestVersion}`
            : `桌面主程序已是最新版本（v${result.currentVersion}）`,
        );
      } catch (e) {
        setDesktopStatus(String(e));
      }
    });
  }
  function installDesktop() {
    if (desktopInstalling || saving) return;
    setDesktopInstalling(true);
    setError("");
    setDesktopStatus("正在下载更新包、校验哈希并原地替换，完成后将自动重启…");
    void invoke<{ installedVersion: string; restarting: boolean }>("install_desktop_update")
      .then(res => {
        setDesktopStatus(`已安装 v${res.installedVersion}，正在重启桌面助手…`);
      })
      .catch(e => {
        setError(String(e));
        setDesktopStatus("");
      })
      .finally(() => setDesktopInstalling(false));
  }

  const activeChar = prefs?.character ?? "robot";
  const activeName = characters[activeChar].name;
  const traeReady = agents.some(a => a.name === "TRAE CLI" && a.available);

  const q = navQuery.trim().toLowerCase();
  const visibleNav = NAV_ITEMS.filter(item =>
    !q || item.label.toLowerCase().includes(q) || item.keywords.toLowerCase().includes(q),
  );
  const prefItems = visibleNav.filter(item => item.group === "preferences");
  const systemItems = visibleNav.filter(item => item.group === "system");
  const activeNav = NAV_ITEMS.find(item => item.id === tab) ?? NAV_ITEMS[0];
  const ActiveIcon = activeNav.icon;

  const filteredCaps = (caps ?? []).filter(c => {
    const cq = capQuery.trim().toLowerCase();
    return !cq || c.name.toLowerCase().includes(cq) || (c.description ?? "").toLowerCase().includes(cq);
  });

  return <div className="mc-view settings-view">
    <div className="mc-split">
      {/* Column 2: Settings Context Sidebar */}
      <div className="mc-list-pane">
        <div className="mc-pane-head">
          <h1>设置</h1>
        </div>
        <div className="mc-list-tools">
          <div className="settings-search-wrap">
            <SearchIcon />
            <input
              className="mc-search settings-search"
              type="search"
              placeholder="搜索设置"
              value={navQuery}
              onChange={e => setNavQuery(e.target.value)}
            />
          </div>
        </div>
        <div className="mc-list-scroll" role="tablist" aria-label="设置分类" aria-orientation="vertical">
          {prefItems.length > 0 && <>
            <div className="mc-list-group">偏好</div>
            {prefItems.map(item => {
              const Icon = item.icon;
              return <button
                type="button"
                key={item.id}
                role="tab"
                aria-selected={tab === item.id}
                className={"mc-nav-row" + (tab === item.id ? " is-active" : "")}
                onClick={() => onTabChange(item.id)}>
                <Icon />
                <span className="mc-row-label">{item.label}</span>
              </button>;
            })}
          </>}

          {prefItems.length > 0 && systemItems.length > 0 && <hr className="settings-nav-sep" />}

          {systemItems.length > 0 && <>
            <div className="mc-list-group">系统</div>
            {systemItems.map(item => {
              const Icon = item.icon;
              return <button
                type="button"
                key={item.id}
                role="tab"
                aria-selected={tab === item.id}
                className={"mc-nav-row" + (tab === item.id ? " is-active" : "")}
                onClick={() => onTabChange(item.id)}>
                <Icon />
                <span className="mc-row-label">{item.label}</span>
                {item.id === "capabilities" && caps && <span className="mc-row-count">{caps.length}</span>}
              </button>;
            })}
          </>}

          {!visibleNav.length && <div className="mc-empty">
            <p>未找到匹配的设置项</p>
          </div>}
        </div>
      </div>

      {/* Column 3: Settings Main Canvas */}
      <div className="mc-canvas">
        <div className="mc-topbar">
          <div className="mc-topbar-left">
            <span className="settings-topbar-ic"><ActiveIcon /></span>
            <h2>{activeNav.label}</h2>
          </div>
          <div className="mc-topbar-right">
            {(tab === "about" || tab === "capabilities") ? (
              <button type="button" className="mc-btn-secondary" disabled={saving || capsLoading}
                onClick={() => refresh(n => n + 1)}>刷新</button>
            ) : (
              <span className="settings-save-hint" role="status">{saving ? "处理中…" : "更改自动保存"}</span>
            )}
          </div>
        </div>

        {error && <div className="mc-banner error" role="alert">{error}</div>}

        <div className="mc-detail-pane">
          <div className="mc-detail-inner settings-page">
            {prefs && monitor && <fieldset disabled={saving} key={tab}>
              {tab === "general" && <>
                <section className="settings-section">
                  <h3>启动与窗口</h3>
                  <div className="panel">
                    <Switch
                      title="开机自启动"
                      hint={prefs.autostart === null ? "无法读取系统启动项" : `登录 Windows 后运行${activeName}`}
                      value={prefs.autostart}
                      onChange={() => change("autostart", !prefs.autostart)}
                    />
                    <Switch title="桌宠置顶" value={prefs.top} onChange={() => change("top", !prefs.top)} />
                    <Row title="重置桌宠位置" hint="如果桌宠移出屏幕边缘，可一键移回主屏中央">
                      <button type="button" className="action" onClick={() => void perform(() => invoke("reset_position"))}>移回屏幕中央</button>
                    </Row>
                  </div>
                </section>

                <section className="settings-section">
                  <h3>AI 对话引擎</h3>
                  <div className="panel">
                    <Row title="TRAE CLI" hint="沿用本机登录状态；未登录可在终端运行 traecli login">
                      <span className="badge" data-status={traeReady ? "installed" : "not-installed"}>
                        {traeReady ? "已检测到" : "未检测到"}
                      </span>
                    </Row>
                    <Row title="默认执行权限" hint={permissionHint(prefs.permission ?? "full")}>
                      <div className="modes" role="group" aria-label="执行权限">
                        {PERMISSION_OPTIONS.map(opt => <button type="button" key={opt.id}
                          aria-pressed={(prefs.permission ?? "full") === opt.id}
                          onClick={() => change("permission", opt.id)}>
                          {opt.id === "full" ? "Full 自动" : opt.label}
                        </button>)}
                      </div>
                    </Row>
                  </div>
                </section>
              </>}

              {tab === "wardrobe" && <>
                <section className="settings-section">
                  <h3>选择桌宠角色</h3>
                  <div className="wardrobe" role="group" aria-label="选择角色">
                    {ids.map(id => <button type="button" key={id} className={"costume " + id}
                      aria-pressed={prefs.character === id} onClick={() => change("character", id)}>
                      <Character id={id} />
                      <span>{characters[id].name}</span>
                    </button>)}
                  </div>
                </section>

                <section className="settings-section">
                  <h3>窗口形态</h3>
                  <div className="panel">
                    <Row title="显示模式" hint="在桌面角色与轻量悬浮球之间切换">
                      <div className="modes" role="group" aria-label="显示模式">
                        {["桌宠", "悬浮球"].map((label, i) => <button type="button" key={label}
                          aria-pressed={!!prefs.compact === !!i} onClick={() => change("compact", !!i)}>{label}</button>)}
                      </div>
                    </Row>
                    <Row title="角色大小" hint={`当前约 ${petSide(prefs.size, !!prefs.compact)} 像素`}>
                      <div className="modes" role="group" aria-label="角色大小">
                        {(["small", "medium", "large"] as const).map((size, i) => <button type="button" key={size}
                          aria-pressed={prefs.size === size} onClick={() => change("size", size)}>{["小", "中", "大"][i]}</button>)}
                      </div>
                    </Row>
                  </div>
                </section>
              </>}

              {tab === "notifications" && <section className="settings-section">
                <h3>桌宠与动态提醒</h3>
                <div className="panel">
                  <Switch
                    title="免打扰"
                    hint="保留运行动态，不弹出桌宠气泡、未读角标与提示音"
                    value={monitor.quiet}
                    onChange={() => notify("quiet")}
                  />
                  <Switch
                    title="消息提示音"
                    hint="收到新消息或待授权请求时播放轻柔提示音"
                    value={prefs.sound !== false}
                    onChange={() => change("sound", prefs.sound === false)}
                  />
                </div>
              </section>}

              {tab === "capabilities" && <section className="settings-section">
                <div className="caps-head">
                  <div>
                    <h3>engineer-cli 内置子命令</h3>
                    <small>查看当前版本内置的全部命令与权限级别，供 Agent 团队与自动化调用</small>
                  </div>
                  <input
                    className="mc-search caps-search"
                    type="search"
                    placeholder="过滤命令名称或说明…"
                    value={capQuery}
                    onChange={e => setCapQuery(e.target.value)}
                  />
                </div>
                <div className="panel caps-panel">
                  {capsLoading && !caps ? (
                    <div className="option"><p role="status">读取中…</p></div>
                  ) : !filteredCaps.length ? (
                    <div className="option"><p>{capQuery ? "未找到匹配的命令" : "暂未读取到 CLI 能力列表"}</p></div>
                  ) : filteredCaps.map(c => <div key={c.name} className="option cap-row">
                    <div>
                      <code className="cap-name">engineer-cli {c.name}</code>
                      {c.description && <small>{c.description}</small>}
                    </div>
                    <span className="badge" data-status={c.access === "read" ? "installed" : c.access === "write" ? "conflict" : "not-installed"}>
                      {ACCESS_LABEL[c.access] ?? c.access}
                    </span>
                  </div>)}
                </div>
              </section>}

              {tab === "about" && <div className="about" key={revision}>
                <section className="settings-section">
                  <h3>本机环境</h3>
                  <div className="panel">
                    <Row title={activeName}><span className="settings-val">v{prefs.version}</span></Row>
                    <Info<Runtime> topic="runtime">{info => <>
                      <Row title="engineer-cli"><span className="settings-val">v{info.version}</span></Row>
                      <Row title="Node.js"><span className="settings-val">{info.nodeVersion}</span></Row>
                      <Row title="操作系统"><span className="settings-val">{info.platform === "win32" ? "Windows" : info.platform} · {info.architecture}</span></Row>
                    </>}</Info>
                  </div>
                </section>

                <section className="settings-section">
                  <h3>桌面主程序更新</h3>
                  <div className="panel">
                    <Row
                      title={`${activeName}桌面端 v${prefs.version}`}
                      hint="包名：@swartzmss/engineer-assistant-win32-x64，共用下方 npm 更新源，下载校验后原地替换并自动重启">
                      <button
                        type="button"
                        className="action"
                        disabled={saving || desktopInstalling}
                        onClick={checkDesktop}>
                        检查更新
                      </button>
                    </Row>
                    {desktopCheck?.updateAvailable && (
                      <div className="option option-stack">
                        <div className="settings-desktop-banner">
                          <div className="settings-desktop-banner-info">
                            <strong>发现新版本 v{desktopCheck.latestVersion}</strong>
                            <small>{desktopCheck.notes || "包含最新功能与修复，升级过程将完整保留本机聊天、智能体与自动化数据。"}</small>
                          </div>
                          <button
                            type="button"
                            className="mc-btn-primary"
                            disabled={desktopInstalling || saving}
                            onClick={installDesktop}>
                            {desktopInstalling ? "正在升级…" : "下载并重启升级"}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                  {desktopStatus && <p className="settings-update-note" role="status">{desktopStatus}</p>}
                </section>

                <section className="settings-section">
                  <h3>CLI 与共享 npm 更新源</h3>
                  <div className="panel">
                    {updatesInfo ? <>
                      <Row title="更新策略" hint="控制后台检查与自动升级行为">
                        <div className="modes" role="group" aria-label="更新策略">
                          {UPDATE_MODES.map(opt => <button
                            type="button"
                            key={opt.id}
                            aria-pressed={updatesInfo.mode === opt.id}
                            onClick={() => void saveUpdateConfig(opt.id)}>
                            {opt.label}
                          </button>)}
                        </div>
                      </Row>
                      <div className="option option-stack">
                        <div>
                          <strong>npm 更新源（Registry）</strong>
                          <small>同时用于 engineer-cli 与桌面主程序检查和升级；留空沿用本机 .npmrc 默认配置</small>
                        </div>
                        <div className="settings-registry-row">
                          <input
                            type="url"
                            className="mc-search settings-registry-input"
                            placeholder="留空沿用本机 npm 默认配置，例如 https://registry.npmmirror.com"
                            value={registryDraft}
                            onChange={e => setRegistryDraft(e.target.value)}
                            onKeyDown={e => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                void saveUpdateConfig(updatesInfo.mode, registryDraft.trim());
                              }
                            }}
                          />
                          <button
                            type="button"
                            className="action"
                            disabled={saving || registryDraft.trim() === (updatesInfo.registry ?? "")}
                            onClick={() => void saveUpdateConfig(updatesInfo.mode, registryDraft.trim())}>
                            保存源
                          </button>
                          {updatesInfo.registry && <button
                            type="button"
                            className="action"
                            disabled={saving}
                            onClick={() => void saveUpdateConfig(updatesInfo.mode, "")}>
                            恢复默认
                          </button>}
                        </div>
                      </div>
                      <Row title="上次检查" hint={updatesInfo.checked ? new Date(updatesInfo.checked).toLocaleString("zh-CN") : undefined}>
                        <span className="settings-val">{updatesInfo.outcome ? outcomes[updatesInfo.outcome] ?? updatesInfo.outcome : "暂无记录"}{updatesInfo.latest && " · " + updatesInfo.latest}</span>
                      </Row>
                    </> : <div className="option"><p role="status">读取中…</p></div>}
                    <Row title="手动检查 CLI" hint="仅检查最新可用版本，不自动安装">
                      <button type="button" className="action" onClick={check}>检查 CLI 更新</button>
                    </Row>
                  </div>
                  {update && <p className="settings-update-note" role="status">{update}</p>}
                </section>
              </div>}
            </fieldset>}
          </div>
        </div>
      </div>
    </div>
  </div>;
}

import { useEffect, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { load } from "./petWindow";
import { Character, characters, ids, type CharacterId } from "./characters";
import { petSide, type PetSize } from "./placement";
import { PERMISSION_OPTIONS, permissionHint, type PermissionMode } from "./PermissionPicker";

const tabs = {
  general: "常规",
  wardrobe: "角色装扮",
  notifications: "消息通知",
  about: "关于",
} as const;
export type SettingsTab = keyof typeof tabs;
export function isSettingsTab(value: string): value is SettingsTab {
  return Object.hasOwn(tabs, value);
}

type Preferences = {
  version: string; autostart: boolean | null;
  character: CharacterId; size: PetSize; compact: boolean | null; top: boolean; agent: string; sound?: boolean;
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
type Updates = { mode: string; checked?: number; outcome?: string; latest?: string };
type Capability = { name: string; access: string; description?: string };
const ACCESS_LABEL: Record<string, string> = { read: "只读", local: "本地", write: "写入" };
const modes: Record<string, string> = { check: "仅检查", install: "自动安装", off: "已关闭" };
const outcomes: Record<string, string> = {
  checking: "检查中", available: "可更新", current: "已是最新", installed: "已安装", failed: "检查失败",
};

function Info<T>({ topic, children }: {
  topic: "runtime" | "updates"; children: (data: T) => ReactNode;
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
  sidebarToggle,
}: {
  tab: SettingsTab;
  onTabChange: (tab: SettingsTab) => void;
  sidebarToggle?: ReactNode;
}) {
  const [prefs, setPrefs] = useState<Preferences>();
  const [monitor, setMonitor] = useState<Monitor>();
  const [agents, setAgents] = useState<Agent[]>([]);
  const [revision, refresh] = useState(0);
  const [update, setUpdate] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [capsOpen, setCapsOpen] = useState(false);
  const [caps, setCaps] = useState<Capability[] | null>(null);
  const [capQuery, setCapQuery] = useState("");

  async function openCapabilities() {
    setCapsOpen(true);
    if (caps !== null) return;
    try {
      const data = await invoke<{ commands: Capability[] }>("settings_info", { topic: "capabilities" });
      setCaps(data.commands ?? []);
    } catch (e) {
      setError(String(e));
    }
  }

  useEffect(() => {
    void Promise.all([invoke<Preferences>("preferences"), invoke<Monitor>("inbox_state"), invoke<Agent[]>("agents")])
      .then(([saved, box, list]) => {
        setPrefs({ ...saved, compact: saved.compact ?? load().compact });
        setMonitor(box);
        setAgents(list);
      }).catch(e => setError(String(e)));
  }, []);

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
      } catch (e) { setUpdate(String(e)); }
    });
  }

  const activeChar = prefs?.character ?? "robot";
  const activeName = characters[activeChar].name;
  const traeReady = agents.some(a => a.name === "TRAE CLI" && a.available);

  return <div className="settings-page">
    <div className="sectionTitle">
      <div className="view-header-left">
        {sidebarToggle}
        <h1>设置</h1>
      </div>
      {tab === "about"
        ? <button type="button" className="action" disabled={saving} onClick={() => refresh(n => n + 1)}>刷新</button>
        : <small role="status">{saving ? "处理中…" : "更改自动保存"}</small>}
    </div>

    <div className="settings-tabs" role="tablist" aria-label="设置分类">
      {(Object.keys(tabs) as SettingsTab[]).map(key => <button
        type="button"
        key={key}
        role="tab"
        aria-selected={tab === key}
        onClick={() => onTabChange(key)}>
        {tabs[key]}
      </button>)}
    </div>

    {error && <p role="alert">{error}</p>}

    {prefs && monitor && <fieldset disabled={saving} key={tab}>
      {tab === "general" && <>
        <h2>启动与窗口</h2>
        <div className="panel">
          <Switch title="开机自启动" hint={prefs.autostart === null ? "无法读取系统启动项" : `登录 Windows 后运行${activeName}`} value={prefs.autostart} onChange={() => change("autostart", !prefs.autostart)} />
          <Switch title="桌宠置顶" value={prefs.top} onChange={() => change("top", !prefs.top)} />
          <Row title="重置桌宠位置"><button type="button" className="action" onClick={() => void perform(() => invoke("reset_position"))}>移回屏幕中央</button></Row>
        </div>
        <h2>AI 对话引擎</h2>
        <div className="panel">
          <Row title="TRAE CLI" hint="沿用本机登录状态；未登录可在终端运行 traecli login">
            <span className="badge" data-status={traeReady ? "installed" : "not-installed"}>
              {traeReady ? "已检测到" : "未检测到"}
            </span>
          </Row>
          <Row title="执行权限" hint={permissionHint(prefs.permission ?? "full")}>
            <div className="modes" role="group" aria-label="执行权限">
              {PERMISSION_OPTIONS.map(opt => <button type="button" key={opt.id}
                aria-pressed={(prefs.permission ?? "full") === opt.id}
                onClick={() => change("permission", opt.id)}>
                {opt.id === "full" ? "Full 自动" : opt.label}
              </button>)}
            </div>
          </Row>
        </div>
      </>}

      {tab === "wardrobe" && <>
        <div className="wardrobe" role="group" aria-label="选择角色">
          {ids.map(id => <button type="button" key={id} className={"costume " + id}
            aria-pressed={prefs.character === id} onClick={() => change("character", id)}>
            <Character id={id} />
            <span>{characters[id].name}</span>
          </button>)}
        </div>
        <div className="panel">
          <Row title="显示模式"><div className="modes" role="group" aria-label="显示模式">
            {["桌宠", "悬浮球"].map((label, i) => <button type="button" key={label} aria-pressed={!!prefs.compact === !!i} onClick={() => change("compact", !!i)}>{label}</button>)}
          </div></Row>
          <Row title="角色大小" hint={petSide(prefs.size, !!prefs.compact) + " 像素"}>
            <div className="modes" role="group" aria-label="角色大小">
              {(["small", "medium", "large"] as const).map((size, i) => <button type="button" key={size}
                aria-pressed={prefs.size === size} onClick={() => change("size", size)}>{["小", "中", "大"][i]}</button>)}
            </div>
          </Row>
        </div>
      </>}

      {tab === "notifications" && <>
        <h2>消息中心</h2>
        <div className="panel">
          <Switch title="免打扰" hint="保留消息，不弹出桌宠气泡、未读角标与提示音" value={monitor.quiet} onChange={() => notify("quiet")} />
          <Switch title="消息提示音" hint="收到新消息或待授权请求时播放轻柔提示音" value={prefs.sound !== false} onChange={() => change("sound", prefs.sound === false)} />
        </div>
      </>}

      {tab === "about" && <div className="about" key={revision}>
        <h2>本机环境</h2>
        <div className="panel">
          <Row title={activeName}><span>v{prefs.version}</span></Row>
          <Info<Runtime> topic="runtime">{info => <>
            <Row title="engineer-cli"><span>v{info.version}</span></Row>
            <Row title="Node.js"><span>{info.nodeVersion}</span></Row>
            <Row title="操作系统"><span>{info.platform === "win32" ? "Windows" : info.platform} · {info.architecture}</span></Row>
          </>}</Info>
        </div>
        <h2>CLI 自动更新</h2>
        <div className="panel">
          <Info<Updates> topic="updates">{info => <>
            <Row title="更新策略"><span>{modes[info.mode] ?? info.mode}</span></Row>
            <Row title="上次检查" hint={info.checked ? new Date(info.checked).toLocaleString("zh-CN") : undefined}>
              <span>{info.outcome ? outcomes[info.outcome] ?? info.outcome : "暂无记录"}{info.latest && " · " + info.latest}</span>
            </Row>
          </>}</Info>
          <Row title="手动检查" hint="仅检查，不自动安装"><button type="button" className="action" onClick={check}>检查更新</button></Row>
          <Row title="CLI 能力目录" hint="查看当前版本内置的全部 engineer-cli 子命令与权限标签">
            <button type="button" className="action" onClick={() => void openCapabilities()}>查看能力目录</button>
          </Row>
        </div>
        {update && <p role="status">{update}</p>}
      </div>}
    </fieldset>}

    {capsOpen && <div className="confirm-backdrop" onClick={() => setCapsOpen(false)}>
      <div className="confirm-card ag-doc-modal" role="dialog" aria-modal="true" aria-labelledby="cli-caps-title"
        onClick={e => e.stopPropagation()}>
        <div className="confirm-head">
          <h2 id="cli-caps-title">CLI 能力目录{caps ? ` · ${caps.length} 项` : ""}</h2>
          <button type="button" className="confirm-close" aria-label="关闭" onClick={() => setCapsOpen(false)}>
            <svg className="close-ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
              <path d="M4 4l8 8M12 4l-8 8" />
            </svg>
          </button>
        </div>
        <input
          type="search"
          placeholder="搜索命令名称或功能说明…"
          value={capQuery}
          onChange={e => setCapQuery(e.target.value)}
          style={{ width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid var(--outline)", fontSize: 13 }}
        />
        <div className="ag-doc-body">
          {caps === null ? <p className="ag-status">读取中…</p> : (caps.filter(c => {
            const q = capQuery.trim().toLowerCase();
            return !q || c.name.toLowerCase().includes(q) || (c.description ?? "").toLowerCase().includes(q);
          })).map(c => <div key={c.name} style={{ padding: "8px 0", borderBottom: "1px solid var(--outline-variant)" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <code style={{ fontWeight: 600, color: "var(--on-surface)" }}>engineer-cli {c.name}</code>
              <span className="badge" data-status={c.access === "read" ? "installed" : c.access === "write" ? "conflict" : "not-installed"}>
                {ACCESS_LABEL[c.access] ?? c.access}
              </span>
            </div>
            {c.description && <div style={{ fontSize: 12, color: "var(--on-surface-variant)", marginTop: 3 }}>{c.description}</div>}
          </div>)}
        </div>
        <div className="confirm-actions">
          <button type="button" className="confirm-cancel" onClick={() => setCapsOpen(false)}>关闭</button>
        </div>
      </div>
    </div>}
  </div>;
}

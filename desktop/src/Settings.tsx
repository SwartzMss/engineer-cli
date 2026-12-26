import { useEffect, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { load } from "./petWindow";
import { Character, characters, ids, type CharacterId } from "./characters";
import { petSide, type PetSize } from "./placement";
import "./settings.css";
import { Automation } from "./Automation";

const pages = {
  general: ["常规", "M4 7h4m4 0h8M4 17h8m4 0h4M8 4v6m8 4v6"],
  wardrobe: ["角色装扮", "M8 4l-6 4 3 5 3-2v10h8V11l3 2 3-5-6-4a4 4 0 0 1-8 0Z"],
  ai: ["AI 对话", "M4 4h16v13H9l-5 4zM8 9h8m-8 4h4"],
  skills: ["技能管理", "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z"],
  automation: ["自动化", "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l4 2"],
  notifications: ["消息通知", "M5 11a7 7 0 1 1 14 0v3l2 3H3l2-3zM10 20q2 2 4 0"],
  about: ["关于", "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 11v5m0-9v.5"],
} as const;
type Page = keyof typeof pages;
type Preferences = {
  version: string; autostart: boolean | null;
  character: CharacterId; size: PetSize; compact: boolean | null; top: boolean; agent: string;
};
type Agent = {name:string; available:boolean};
type Monitor = {quiet:boolean};

function Row({title, hint, children}: {title:string; hint?:string; children:ReactNode}) {
  return <div className="option"><div><strong>{title}</strong>{hint && <small>{hint}</small>}</div>{children}</div>;
}
function Switch({title, hint, value, onChange}: {title:string;hint?:string;value:boolean|null;onChange:()=>void}) {
  return <Row title={title} hint={hint}><button className="switch" role="switch" aria-label={title}
    aria-checked={!!value} disabled={value === null} onClick={onChange} /></Row>;
}

type Skill = { name:string; status:string; path?:string };
type Runtime = { version:string; nodeVersion:string; platform:string; architecture:string };
type Updates = { mode:string; checked?:number; outcome?:string; latest?:string };
const modes: Record<string,string> = { check:"仅检查", install:"自动安装", off:"已关闭" };
const outcomes: Record<string,string> = {
  checking:"检查中", available:"可更新", current:"已是最新", installed:"已安装", failed:"检查失败",
};
const statuses: Record<string,string> = { installed:"已安装", "not-installed":"未安装", conflict:"目录冲突" };

function Info<T>({topic, children}: {
  topic:"runtime"|"updates"|"skills"; children:(data:T)=>ReactNode;
}) {
  const [data,setData] = useState<T>();
  const [error,setError] = useState("");
  useEffect(() => {
    let current = true;
    void invoke<T>("settings_info",{topic})
      .then(value => { if (current) setData(value); })
      .catch(e => { if (current) setError(String(e)); });
    return () => { current = false; };
  }, [topic]);
  if (error) return <p role="alert">{error}</p>;
  return data ? children(data) : <p role="status">读取中…</p>;
}

function Skills() {
  return <Info<{skills:Skill[]}> topic="skills">{({skills}) => {
    const installed = skills.filter(s=>s.status === "installed").length;
    const conflicts = skills.filter(s=>s.status === "conflict").length;
    return <>
      <h2>TRAE 技能 · 已安装 {installed} / {skills.length}{conflicts > 0 && " · 目录冲突 " + conflicts}</h2>
      {!skills.length ? <p>暂无技能</p> : <div className="panel">
        {skills.map(skill => <Row key={skill.name} title={skill.name}
          hint={skill.status === "conflict" ? skill.path : undefined}>
          <span className="badge" data-status={skill.status}>{statuses[skill.status] ?? skill.status}</span>
        </Row>)}
      </div>}
    </>;
  }}</Info>;
}

function destination(name:string):Page {
  if (/^run-\d+$/.test(name)) return "automation";
  return Object.hasOwn(pages, name) ? name as Page : "general";
}

export function Settings() {
  const [target, navigate] = useState(() => ({name:location.hash.slice(1)}));
  const page = destination(target.name);
  const [prefs, setPrefs] = useState<Preferences>();
  const [monitor, setMonitor] = useState<Monitor>();
  const [agents, setAgents] = useState<Agent[]>([]);
  const [revision, refresh] = useState(0);
  const [update, setUpdate] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const listener = getCurrentWindow().listen<string>("settings-page", ({payload}) => {
      navigate({name:payload});
      refresh(n=>n+1);
    });
    return () => { void listener.then(stop => stop()); };
  }, []);

  useEffect(() => {
    void Promise.all([invoke<Preferences>("preferences"), invoke<Monitor>("inbox_state"), invoke<Agent[]>("agents")])
      .then(([saved, box, list]) => {
        setPrefs({...saved, compact:saved.compact ?? load().compact});
        setMonitor(box);
        setAgents(list);
      }).catch(e => setError(String(e)));
  }, []);

  async function perform(action:()=>Promise<void>) {
    if (saving) return;
    setSaving(true);
    setError("");
    try { await action(); } catch (e) { setError(String(e)); }
    finally { setSaving(false); }
  }
  function change(key:keyof Preferences, value:string|boolean) {
    void perform(async () => {
      await invoke("configure",{key,value});
      setPrefs(p => p && {...p,[key]:value});
    });
  }
  function notify(action:"quiet") {
    void perform(async () => setMonitor(await invoke<Monitor>("inbox_action",{action})));
  }
  function check() {
    void perform(async () => {
      setUpdate("正在检查…");
      try {
        const result = await invoke<{latest:string;available:boolean}>("check_update");
        setUpdate(result.available ? "可更新到 "+result.latest : "已是最新版本");
      } catch (e) { setUpdate(String(e)); }
    });
  }

  return <div className="settings">
    <aside>
      <div className="brand"><img src={new URL("./pet.svg", import.meta.url).href} alt=""/>小跃</div>
      <div className="pages" aria-label="设置分类">{(Object.keys(pages) as Page[]).map(key=>
        <button key={key} aria-current={page === key ? "page" : undefined}
          onClick={()=>{if (key!==page) navigate({name:key})}}><svg width="19" height="19" viewBox="0 0 24 24" aria-hidden="true">
            <path d={pages[key][1]} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/>
          </svg>{pages[key][0]}</button>)}</div>
      {prefs && <small className="version">小跃 v{prefs.version}</small>}
    </aside>
    <div className="options" key={page}>
      {page === "automation" ? <Automation target={target} /> : <>
      <div className="sectionTitle"><h1>{pages[page][0]}</h1>{page === "skills" || page === "about"
        ? <button className="action" disabled={saving} onClick={()=>refresh(n=>n+1)}>刷新</button>
        : <small role="status">{saving ? "处理中…" : "更改自动保存"}</small>}</div>
      {error && <p role="alert">{error}</p>}
      {prefs && monitor && <fieldset disabled={saving}>
        {page === "general" && <>
          <h2>启动</h2>
          <div className="panel">
            <Switch title="开机自启动" hint={prefs.autostart === null ? "无法读取系统启动项" : "登录 Windows 后运行小跃"} value={prefs.autostart} onChange={()=>change("autostart",!prefs.autostart)} />
          </div>
          <h2>窗口</h2>
          <div className="panel">
            <Switch title="窗口置顶" value={prefs.top} onChange={()=>change("top",!prefs.top)} />
          </div>
          <h2>位置</h2>
          <div className="panel">
            <Row title="重置位置"><button className="action" onClick={()=>void perform(()=>invoke("reset_position"))}>移回屏幕中央</button></Row>
          </div>
        </>}
        {page === "wardrobe" && <>
          <div className="wardrobe" role="group" aria-label="选择角色">
            {ids.map(id => <button key={id} className={"costume " + id}
              aria-pressed={prefs.character === id} onClick={()=>change("character",id)}>
              <Character id={id} />
              <span>{characters[id].name}</span>
            </button>)}
          </div>
          <div className="panel">
            <Row title="显示模式"><div className="modes" role="group" aria-label="显示模式">
              {["桌宠","悬浮球"].map((label,i)=><button key={label} aria-pressed={!!prefs.compact === !!i} onClick={()=>change("compact",!!i)}>{label}</button>)}
            </div></Row>
            <Row title="角色大小" hint={petSide(prefs.size,!!prefs.compact)+" 像素"}>
              <div className="modes" role="group" aria-label="角色大小">
                {(["small","medium","large"] as const).map((size,i)=><button key={size}
                  aria-pressed={prefs.size === size} onClick={()=>change("size",size)}>{["小","中","大"][i]}</button>)}
              </div>
            </Row>
          </div>
        </>}
        {page === "ai" && <>
          <h2>本机客户端</h2>
          <div className="panel">
            <Row title="默认 CLI" hint="新对话生效，不打断当前会话">
              <select aria-label="默认 CLI" value={prefs.agent} onChange={e=>change("agent",e.target.value)}>
                {agents.map(a=><option key={a.name} disabled={!a.available} value={a.name}>{a.name}{!a.available && " · 未检测到"}</option>)}
              </select>
            </Row>
          </div>
          <p>小跃沿用所选 CLI 的登录状态、模型和工具权限。安装新的客户端后，请重启小跃。</p>
        </>}
        {page === "skills" && <Skills key={revision} />}
        {page === "notifications" && <>
          <h2>消息中心</h2>
          <div className="panel">
            <Switch title="免打扰" hint="保留消息，不弹出桌宠气泡" value={monitor.quiet} onChange={()=>notify("quiet")} />
          </div>
        </>}
        {page === "about" && <div className="about" key={revision}>
          <h2>本机环境</h2>
          <div className="panel">
            <Row title="小跃"><span>v{prefs.version}</span></Row>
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
            <Row title="手动检查" hint="仅检查，不自动安装"><button className="action" onClick={check}>检查更新</button></Row>
          </div>
          {update && <p role="status">{update}</p>}
        </div>}
      </fieldset>}
      </>}
    </div>
  </div>;
}

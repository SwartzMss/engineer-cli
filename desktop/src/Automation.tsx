import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import "./automation.css";

const kinds = { reminder:"定时提醒", cli:"CLI 查询", ai:"AI 自动化" };
const queries = { runtime:"本机环境", skills:"TRAE 技能状态", updates:"CLI 自动更新记录" };
const schedules = { interval:"按间隔", daily:"每天", workdays:"工作日", weekly:"每周" };
const policies = { always:"每次执行后", change:"首次及结果变化时", failure:"仅执行失败时", issues:"仅发现新异常或可用更新时" };
const statuses = { running:"执行中", waiting:"待授权", success:"已完成", failed:"执行失败", stopped:"已停止", interrupted:"已中断", skipped:"已跳过" };
type Spec = {
  name:string; kind:keyof typeof kinds; content:string; schedule:keyof typeof schedules;
  minutes:number; time:string; weekday:number; catchUp:boolean; notify:keyof typeof policies;
};
type Task = { id:number; spec:Spec; builtin:boolean; due:number|null; started:number|null; run:number|null; status:keyof typeof statuses|null };
type Run = { id:number; task:number; started:number; finished:number|null; status:keyof typeof statuses; manual:boolean;
  result:string; summary:string; approval?:{id:number;title:string;input?:unknown;locations?:unknown} };
type View = {page:"list"} | {page:"edit";task?:Task} | {page:"history";task:Task} | {page:"detail";id:number};
const empty:Spec = { name:"", kind:"reminder", content:"", schedule:"daily", minutes:15, time:"09:00", weekday:1, catchUp:false, notify:"always" };
const days = Array.from("一二三四五六日");
const filters = ["全部","已启用","已暂停"];
function command<T>(action:string,id=0,input?:unknown) {
  return invoke<T>("automation_action",{action,id,input});
}
function stamp(seconds:number) {
  return new Date(seconds*1000).toLocaleString("zh-CN",{month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"});
}
function frequency(s:Spec) {
  if (s.schedule==="interval") return "每 "+s.minutes+" 分钟";
  return schedules[s.schedule]+(s.schedule==="weekly"?days[s.weekday-1]:"")+" "+s.time;
}
const paths = {
  reminder:"M18 9a6 6 0 0 0-12 0c0 5-2 6-2 8h16c0-2-2-3-2-8M10 21h4",
  cli:"M4 6l6 6-6 6M12 18h8",
  ai:"M10 4q0 9 9 9-9 0-9 9 0-9-9-9 9 0 9-9ZM19 2v6m-3-3h6",
  clock:"M3 12a9 9 0 1 0 9-9H8M3 3v6h6M3 9l5-6m4 4v6l4 2",
  play:"M6 4l13 8-13 8z", plus:"M5 12h14M12 5v14",
};
function Icon({name}:{name:keyof typeof paths}) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]}/></svg>;
}
function Editor({task,save,back,busy}:{task?:Task;save:(s:Spec)=>void;back:()=>void;busy:boolean}) {
  const [s,set] = useState(task?.spec??empty);
  const update=(patch:Partial<Spec>)=>set(old=>({...old,...patch}));
  const issues=s.kind==="cli" && s.content!=="runtime";
  return <form onSubmit={e=>{e.preventDefault();save({...s,minutes:s.schedule==="interval"?s.minutes:empty.minutes,time:s.schedule==="interval"?empty.time:s.time,name:s.name.trim(),content:s.content.trim()})}}>
    <fieldset disabled={busy}>
      <div className="aChoices">{(Object.keys(kinds) as Spec["kind"][]).map(k=>
        <button type="button" key={k} disabled={task?.builtin} aria-pressed={s.kind===k}
          onClick={()=>s.kind!==k && update({kind:k,content:k==="cli"?"runtime":"",notify:"always"})}>
          <Icon name={k}/>{kinds[k]}</button>)}</div>
      <label>名称<input required maxLength={60} placeholder="给这条自动化起个名字" value={s.name} onChange={e=>update({name:e.target.value})}/></label>
      {s.kind==="cli" ? <label>只读查询<select disabled={task?.builtin} value={s.content}
        onChange={e=>update({content:e.target.value,notify:"change"})}>
        {Object.entries(queries).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label> :
        <label>{s.kind==="ai"?"任务描述 · TRAE CLI":"提醒内容"}
          <textarea rows={3} required maxLength={s.kind==="ai"?12000:2000} value={s.content}
          placeholder={s.kind==="ai"?"例如，整理今天的工作摘要，列出需要跟进的事项":"例如，起身活动一下，喝杯水"}
          onChange={e=>update({content:e.target.value})}/></label>}
      {s.kind==="ai" && <p className="hint">每轮使用独立的 TRAE CLI 会话和本机登录状态，会向模型发送任务内容。以只读模式启动，工具请求授权时需手动确认。请勿填写密钥。</p>}
      {s.kind==="cli" && s.content==="updates" && <p className="hint">仅查看本机已有的检查记录，不会联网检查或安装更新。</p>}
      <div className="aLine">
        <label>执行周期<select value={s.schedule} onChange={e=>update({schedule:e.target.value as Spec["schedule"]})}>
          {Object.entries(schedules).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
        {s.schedule==="weekly" && <label>星期<select value={s.weekday} onChange={e=>update({weekday:Number(e.target.value)})}>
          {days.map((d,i)=><option value={i+1} key={i}>周{d}</option>)}</select></label>}
        {s.schedule==="interval"? <label>间隔（分钟）<input type="number" min={1} max={10080} required value={s.minutes||""} onChange={e=>update({minutes:Number(e.target.value)})}/></label>:
          <label>本地时间<input type="time" required value={s.time} onChange={e=>update({time:e.target.value})}/></label>}
      </div>
      <div className="aLine">
        {s.kind!=="reminder" && <label>通知条件<select value={s.notify} onChange={e=>update({notify:e.target.value as Spec["notify"]})}>
          {Object.entries(policies).filter(([k])=>k!=="issues"||issues).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>}
        <label>错过计划时<select value={String(s.catchUp)} onChange={e=>update({catchUp:e.target.value==="true"})}>
          <option value="false">跳过，等下次执行</option><option value="true">恢复后补执行一次</option></select></label>
      </div>
      <footer><button type="button" onClick={back}>取消</button><button className="accent" type="submit">{task?"保存修改":"创建并启用"}</button></footer>
    </fieldset>
  </form>;
}

function initialView(hash:string):View {
  return /^run-\d+$/.test(hash)?{page:"detail",id:Number(hash.slice(4))}:{page:"list"};
}

export function Automation() {
  const [view,go]=useState<View>(()=>initialView(location.hash.slice(1)));
  const [tasks,setTasks]=useState<Task[]>([]);
  const [runs,setRuns]=useState<Run[]>([]);
  const [more,setMore]=useState(false);
  const [detail,setDetail]=useState<Run>();
  const [filter,setFilter]=useState(0);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const [deleting,setDeleting]=useState<number>();
  const [refresh,reload]=useState(0);
  const [queued,setQueued]=useState<View>();
  const current=useRef(view);
  current.current=view;
  const back=()=>{go({page:"list"});setError("");setDeleting(undefined)};
  const active=tasks.filter(t=>t.due!==null).length;
  const visible=tasks.filter(t=>!filter || (filter===1)===(t.due!==null));
  const run= view.page==="detail" && detail?.id===view.id ? detail : undefined;
  const owner=tasks.find(t=>t.id===run?.task);

  useEffect(()=>{
    const win=getCurrentWindow();
    const listeners=[
      win.listen("automation-changed",()=>reload(x=>x+1)),
      win.listen<string>("open-run",({payload})=>{
        const target=initialView(payload);
        if(current.current.page==="edit")setQueued(target);
        else {setError("");go(target);}
      })
    ];
    const timer=setInterval(()=>reload(x=>x+1),15000);
    return ()=>{clearInterval(timer);listeners.forEach(p=>void p.then(off=>off()))};
  },[]);
  useEffect(()=>{
    let live=true;
    async function load(){
      const list=await command<Task[]>("list");
      if(!live)return;
      setTasks(list);
      if(view.page==="detail"){
        const data=await command<Run>("detail",view.id);
        if(live)setDetail(data);
      }
      if(view.page==="history"){
        const page=await command<Run[]>("history",view.task.id);
        if(live){setRuns(old=>[...page,...old.filter(r=>r.id<(page.at(-1)?.id??0))]);if(page.length<30)setMore(false);}
      }
    }
    void load().catch(e=>{if(live)setError(String(e))});
    return ()=>{live=false};
  },[view,refresh]);

  async function act(action:string,id:number,input?:unknown) {
    if(busy)return;
    setBusy(true);setError("");
    try {
      const data=await command<Run[]>(action,id,input);
      if(action==="save"||action==="delete"){back();setFilter(0);}
      if(action==="history"){setRuns(old=>[...old,...data]);setMore(data.length===30);}
      if(action==="run"){setDeleting(undefined);}
      reload(x=>x+1);
    } catch(e){setError(String(e));}
    finally{setBusy(false);}
  }
  function history(task:Task){setError("");setRuns([]);setMore(true);go({page:"history",task})}
  function open(id:number){setError("");setDetail(undefined);go({page:"detail",id})}
  return <main className="automation">
    <div className="aTop">
      {view.page==="list"?<div className="aLogo"><Icon name="clock"/></div>:<button onClick={back}>← 全部</button>}
      <h1>{view.page==="list"?"自动化":view.page==="edit"?(view.task?"编辑自动化":"新建自动化"):view.page==="history"?view.task.spec.name:owner?.spec.name??"执行详情"}</h1>
      {view.page==="list" && <button className="accent" onClick={()=>{setError("");go({page:"edit"})}}><Icon name="plus"/>新建自动化</button>}
      {owner && <button onClick={()=>history(owner)}>执行历史</button>}
    </div>
    {error && <p role="alert">{error}</p>}
    {queued && <button onClick={()=>{go(queued);setQueued(undefined)}}>打开消息详情{view.page==="edit"?"（放弃未保存修改）":""}</button>}
    {view.page==="edit" && <Editor task={view.task} busy={busy} back={back} save={s=>void act("save",view.task?.id??0,s)}/>}
    {view.page==="list" && <>
      <div className="aFilters">{filters.map((name,i)=><button key={name} aria-pressed={filter===i} onClick={()=>setFilter(i)}>
        {name} <small>{[tasks.length,active,tasks.length-active][i]}</small></button>)}</div>
      {!visible.length && <p className="aEmpty">暂无{filter?filters[filter]+"的":""}自动化</p>}
      {visible.map(t=>{
        const running=t.status==="running" || t.status==="waiting";
        return <article className="aCard" key={t.id}>
          <div className="aLine">
            <div className={"aIcon "+t.spec.kind}><Icon name={t.spec.kind}/></div>
            <div className="aName"><strong>{t.spec.name}</strong>{t.builtin && <small>内置</small>}
              <p>{kinds[t.spec.kind]}　·　{frequency(t.spec)}　·　{t.due?"下次 "+stamp(t.due):"已暂停"}</p>
            </div>
            <button disabled={busy} role="switch" aria-label={t.spec.name} aria-checked={!!t.due}
              onClick={()=>void act(t.due?"pause":"enable",t.id)}/>
          </div>
          <div className="aActions">
            {t.run && t.status ? <button data-state={t.status} onClick={()=>open(t.run!)}>{statuses[t.status]} · {stamp(t.started!)} ›</button>:<small>尚未执行</small>}
            {running ? <button disabled={busy} onClick={()=>void act("stop",t.run!)}>停止</button> :
              <button disabled={busy} onClick={()=>void act("run",t.id)}><Icon name="play"/>立即执行</button>}
            <button onClick={()=>history(t)}>历史</button>
            <button disabled={running} onClick={()=>{setError("");go({page:"edit",task:t})}}>编辑</button>
            {!t.builtin && <button disabled={running} onClick={()=>setDeleting(t.id)}>删除</button>}
          </div>
          {deleting===t.id && <footer>同时删除历史和相关消息？<button onClick={()=>setDeleting(undefined)}>取消</button>
            <button className="danger" disabled={busy||running} onClick={()=>void act("delete",t.id)}>确认删除</button></footer>}
        </article>
      })}
      <p className="hint">小跃运行时执行计划，退出后停止。工作日为周一至周五，使用本机时间。执行记录保留 30 天。</p>
    </>}
    {view.page==="history" && <>
      {!runs.length && <p className="aEmpty">暂无执行记录</p>}
      {runs.map(r=><button key={r.id} className="aHistory" onClick={()=>open(r.id)}>
        <span data-state={r.status}>{statuses[r.status]}</span><time>{stamp(r.started)}</time>
        {r.manual?"手动":"计划"}<span>{r.summary}</span>›</button>)}
      {runs.length>=30 && more && <button disabled={busy} onClick={()=>void act("history",view.task.id,runs.at(-1)?.id)}>加载更早记录</button>}
    </>}
    {run && <article className="aCard">
      <div className="aLine"><strong data-state={run.status}>{statuses[run.status]}</strong>
        <small>{run.manual?"手动":"计划"} · {stamp(run.started)} {run.finished!=null && " · 耗时 "+(run.finished-run.started)+" 秒"}</small>
        {!run.finished && <button disabled={busy} onClick={()=>void act("stop",run.id)}>停止</button>}</div>
      {run.approval ? <>
        <h2>TRAE CLI 请求授权</h2><strong>{run.approval.title}</strong>
        <pre>{JSON.stringify({input:run.approval.input,locations:run.approval.locations},null,2)}</pre>
        <footer>{[false,true].map(allow=><button key={String(allow)} disabled={busy} className={allow?"accent":""}
          onClick={()=>void act("decide",run.id,{id:run.approval!.id,allow})}>{allow?"仅允许这次":"拒绝"}</button>)}</footer>
      </>:<pre>{run.result || "正在执行…"}</pre>}
      {owner?.spec.kind==="cli" && owner.spec.content!=="runtime" &&
        <button onClick={()=>void invoke("show_status",{page:owner.spec.content==="skills"?"skills":"about"})}>在设置中查看当前状态 ↗</button>}
    </article>}
  </main>;
}

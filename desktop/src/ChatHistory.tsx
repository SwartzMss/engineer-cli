import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

export type Conversation = { id:number; title:string; agent:string; updated:number };
type Turn = { id:number; question:string; answer:string; tools:string[] };

function history<T>(op:string,id=0,title="",before=0) {
  return invoke<T>("chat_history",{op,id,title,before});
}
export function readTurns(id:number,before=0) {
  return history<Turn[]>("read",id,"",before);
}

function group(seconds:number) {
  const date=new Date();
  date.setHours(0,0,0,0);
  if(seconds*1000>=date.getTime())return "今天";
  date.setDate(date.getDate()-1);
  return seconds*1000>=date.getTime()?"昨天":"更早";
}

export function ChatHistory({current,close,open,removed}:{
  current?:number;close:()=>void; open:(c:Conversation)=>Promise<void>;removed:()=>Promise<void>
}) {
  const [items,setItems]=useState<Conversation[]>([]);
  const [action,setAction]=useState<{op:"rename"|"delete"|"clear";id:number}>();
  const [managing,setManaging]=useState(false);
  const [title,setTitle]=useState("");
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  useEffect(()=>{
    void history<Conversation[]>("list").then(setItems).catch(e=>setError(String(e)));
  },[]);
  async function perform(fn:()=>Promise<void>){
    setBusy(true);setError("");
    try {await fn()} catch(e){setError(String(e))} finally{setBusy(false)}
  }
  async function confirm(){
    if(!action)return;
    const {op,id}=action;
    await history(op,id,title.trim());
    if(op!=="rename" && current && (!id||id===current))await removed();
    setAction(undefined);
    const next=await history<Conversation[]>("list");
    setItems(next);
    if(!next.length)setManaging(false);
  }
  return <dialog className="history" aria-label="历史记录" ref={node=>{if(node&&!node.open)node.showModal()}}
    onCancel={e=>{e.preventDefault();if(!busy){if(action)setAction(undefined);else if(managing)setManaging(false);else close()}}} onClick={e=>{if(!busy&&e.target===e.currentTarget)close()}}>
    <div className="drawer">
      <div className="historyHead">
        <h1>历史记录</h1>
        {items.length>0 && <button disabled={busy||!!action} onClick={()=>setManaging(!managing)}>{managing?"完成":"管理"}</button>}
        <button disabled={busy} onClick={close} autoFocus>关闭</button>
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="past">
        {!items.length && !error && <p>暂无聊天记录</p>}
        {["今天","昨天","更早"].map(label=>{
          const entries=items.filter(c=>group(c.updated)===label);
          return entries.length>0 && <div key={label}><h2>{label}</h2>
            {entries.map(c=><div className="saved" key={c.id} aria-current={c.id===current}>
              {managing ? <>
                <span className="subject" title={c.title}>{c.title}</span>
                <button disabled={busy||!!action} onClick={()=>{setTitle(c.title);setAction({op:"rename",id:c.id})}}>改名</button>
                <button className="danger" disabled={busy||!!action} onClick={()=>setAction({op:"delete",id:c.id})}>删除</button>
              </> : <button className="openChat" disabled={busy} title={c.title+" · "+c.agent} onClick={()=>void perform(()=>open(c))}>
                <span className="subject">{c.title}</span>
                <time>{new Date(c.updated*1000).toLocaleString("zh-CN",label==="更早"
                  ?{month:"numeric",day:"numeric"}:{hour:"2-digit",minute:"2-digit"})}</time>
              </button>}
            </div>)}</div>
        })}
      </div>
      {action?<form onSubmit={e=>{e.preventDefault();void perform(confirm)}}>
        {action.op==="rename"?<input autoFocus aria-label="对话标题" required maxLength={60} value={title} onChange={e=>setTitle(e.target.value)}/>:
          <p>{action.op==="clear"?"清空全部本地聊天记录？":"删除「"+items.find(c=>c.id===action.id)?.title+"」的本地记录？"}此操作无法撤销。</p>}
        <div className="bar"><button type="button" disabled={busy} onClick={()=>setAction(undefined)}>取消</button>
          <button className={action.op==="rename"?"primary":"danger"} disabled={busy||(action.op==="rename"&&!title.trim())}>
            {action.op==="rename"?"保存":action.op==="clear"?"确认清空":"确认删除"}</button></div>
      </form>:managing && <div className="bar"><small>记录保存在本机</small>
        <button className="danger" disabled={busy||!items.length} onClick={()=>setAction({op:"clear",id:0})}>清空历史</button></div>}
    </div>
  </dialog>;
}

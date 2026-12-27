import { useEffect, useRef, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { basename, extractArtifactPaths, openLocalArtifact } from "./artifacts";
import "./automation.css";

const kinds = { reminder: "提醒", ai: "AI 任务" };
const queries = { runtime: "本机环境", skills: "TRAE 技能状态", updates: "CLI 自动更新记录" };
const schedules = { interval: "按间隔", daily: "每天", workdays: "工作日", weekly: "每周" };
const policies = {
  always: "每次执行后",
  change: "首次及结果变化时",
  failure: "仅执行失败时",
  issues: "仅发现新异常或可用更新时",
};
const statuses = {
  running: "执行中",
  waiting: "待授权",
  success: "已完成",
  failed: "执行失败",
  stopped: "已停止",
  interrupted: "已中断",
  skipped: "已跳过",
};
type StatusKey = keyof typeof statuses;
type Spec = {
  name: string;
  kind: keyof typeof kinds | "cli";
  content: string;
  schedule: keyof typeof schedules;
  minutes: number;
  time: string;
  weekday: number;
  catchUp: boolean;
  notify: keyof typeof policies;
};
type Task = {
  id: number;
  spec: Spec;
  builtin: boolean;
  due: number | null;
  started: number | null;
  run: number | null;
  status: StatusKey | null;
};
type Run = {
  id: number;
  task: number;
  started: number;
  finished: number | null;
  status: StatusKey;
  manual: boolean;
  result: string;
  summary: string;
  name?: string;
  kind?: "reminder" | "ai" | "cli";
  content?: string;
  schedule?: string;
  approval?: { id: number; title: string; input?: unknown; locations?: unknown };
};
type RunFeedItem = {
  id: number;
  task: number;
  started: number;
  finished: number | null;
  status: StatusKey;
  manual: boolean;
  summary: string;
  name: string;
  kind: string;
  schedule: string;
  hasApproval?: boolean;
};
type DispatchResult = { task: number; run: number | null; queued: boolean };
type View =
  | { page: "list" }
  | { page: "edit"; task?: Task }
  | { page: "history"; task: Task }
  | { page: "detail"; id: number };
type ListTab = "runs" | "schedules";

const empty: Spec = {
  name: "",
  kind: "reminder",
  content: "",
  schedule: "daily",
  minutes: 15,
  time: "09:00",
  weekday: 1,
  catchUp: false,
  notify: "always",
};
const days = Array.from("一二三四五六日");
const filters = ["全部", "已启用", "已暂停"];

function command<T>(action: string, id = 0, input?: unknown) {
  return invoke<T>("automation_action", { action, id, input });
}

function stamp(seconds: number) {
  return new Date(seconds * 1000).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function compactTime(seconds: number) {
  const diff = Date.now() - seconds * 1000;
  if (diff >= 0 && diff < 60_000) return "刚刚";
  if (diff >= 60_000 && diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  return stamp(seconds);
}

function durationText(started: number, finished: number | null) {
  if (finished == null) return "进行中";
  const sec = Math.max(0, finished - started);
  if (sec < 60) return `${sec} 秒`;
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return rem > 0 ? `${min} 分 ${rem} 秒` : `${min} 分钟`;
}

function frequency(s: Spec) {
  if (s.schedule === "interval") return "每 " + s.minutes + " 分钟";
  return schedules[s.schedule] + (s.schedule === "weekly" ? days[s.weekday - 1] : "") + " " + s.time;
}

function CloseIcon() {
  return <svg className="close-ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
    <path d="M4 4l8 8M12 4l-8 8" />
  </svg>;
}
function FileIcon() {
  return <svg className="a-ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 2.5h5.5L12.5 5.5v8a1 1 0 0 1-1 1h-7.5a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1Z" />
    <path d="M9.5 2.5v3h3" />
  </svg>;
}
function PlayIcon() {
  return <svg className="a-ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4.8 3.4 12.6 8l-7.8 4.6V3.4Z" />
  </svg>;
}

function Editor({ task, save, back, busy }: { task?: Task; save: (s: Spec) => void; back: () => void; busy: boolean }) {
  const [s, set] = useState(task?.spec ?? empty);
  const update = (patch: Partial<Spec>) => set(old => ({ ...old, ...patch }));
  const issues = s.kind === "cli" && s.content !== "runtime";
  return <form onSubmit={e => {
    e.preventDefault();
    save({
      ...s,
      minutes: s.schedule === "interval" ? s.minutes : empty.minutes,
      time: s.schedule === "interval" ? empty.time : s.time,
      name: s.name.trim(),
      content: s.content.trim(),
    });
  }}>
    <fieldset disabled={busy}>
      {s.kind !== "cli" && <div className="aChoices" role="group" aria-label="任务类型">{(Object.keys(kinds) as (keyof typeof kinds)[]).map(k =>
        <button type="button" key={k} aria-pressed={s.kind === k}
          onClick={() => s.kind !== k && update({ kind: k, content: "", notify: "always" })}>
          {kinds[k]}</button>)}</div>}
      <label>名称<input required maxLength={60} placeholder="给这条定时计划起个名字" value={s.name} onChange={e => update({ name: e.target.value })} /></label>
      {s.kind === "cli" ? <p className="hint">检查项：{queries[s.content as keyof typeof queries]}</p> :
        <label>{s.kind === "ai" ? "任务描述" : "提醒内容"}
          <textarea rows={3} required maxLength={s.kind === "ai" ? 12000 : 2000} value={s.content}
            placeholder={s.kind === "ai" ? "例如，整理今天的工作摘要，列出需要跟进的事项" : "例如，起身活动一下，喝杯水"}
            onChange={e => update({ content: e.target.value })} /></label>}
      {s.kind === "ai" && <p className="hint">每轮使用独立的 TRAE CLI 会话和本机登录状态，以只读模式启动，工具请求授权时需手动确认。请勿填写密钥。</p>}
      {s.kind === "cli" && s.content === "updates" && <p className="hint">仅查看本机已有的检查记录，不会联网检查或安装更新。</p>}
      <div className="aLine">
        <label>执行周期<select value={s.schedule} onChange={e => update({ schedule: e.target.value as Spec["schedule"] })}>
          {Object.entries(schedules).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        {s.schedule === "weekly" && <label>星期<select value={s.weekday} onChange={e => update({ weekday: Number(e.target.value) })}>
          {days.map((d, i) => <option value={i + 1} key={i}>周{d}</option>)}</select></label>}
        {s.schedule === "interval" ? <label>间隔（分钟）<input type="number" min={1} max={10080} required value={s.minutes || ""} onChange={e => update({ minutes: Number(e.target.value) })} /></label> :
          <label>本地时间<input type="time" required value={s.time} onChange={e => update({ time: e.target.value })} /></label>}
      </div>
      <div className="aLine">
        {s.kind !== "reminder" && <label>通知条件<select value={s.notify} onChange={e => update({ notify: e.target.value as Spec["notify"] })}>
          {Object.entries(policies).filter(([k]) => k !== "issues" || issues).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>}
        <label>错过计划时<select value={String(s.catchUp)} onChange={e => update({ catchUp: e.target.value === "true" })}>
          <option value="false">跳过，等下次执行</option><option value="true">恢复后补执行一次</option></select></label>
      </div>
      <footer><button type="button" className="secondary" onClick={back}>取消</button><button className="accent" type="submit">{task ? "保存修改" : "创建并启用"}</button></footer>
    </fieldset>
  </form>;
}

function initialView(hash: string): View {
  return /^run-\d+$/.test(hash) ? { page: "detail", id: Number(hash.slice(4)) } : { page: "list" };
}

export function Automation({
  target,
  sidebarToggle,
  onNavigate,
}: {
  target: { name: string };
  sidebarToggle?: ReactNode;
  onNavigate: (page: string) => void;
}) {
  const [view, go] = useState<View>(() => initialView(target.name));
  const [listTab, setListTab] = useState<ListTab>("runs");
  const [tasks, setTasks] = useState<Task[]>([]);
  const [feed, setFeed] = useState<RunFeedItem[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [more, setMore] = useState(false);
  const [detail, setDetail] = useState<Run>();
  const [filter, setFilter] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState<number>();
  const [dispatchOpen, setDispatchOpen] = useState(false);
  const [onceName, setOnceName] = useState("");
  const [onceContent, setOnceContent] = useState("");
  const [refresh, reload] = useState(0);
  const [queued, setQueued] = useState<View>();
  const lastTarget = useRef(target);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (lastTarget.current === target) return;
    lastTarget.current = target;
    const next = initialView(target.name);
    if (view.page === "edit") setQueued(next);
    else { setError(""); go(next); }
  }, [target, view.page]);

  useEffect(() => { root.current?.parentElement?.scrollTo(0, 0); }, [view]);

  const back = () => { go({ page: "list" }); setError(""); setNotice(""); setDeleting(undefined); };
  const activeSchedules = tasks.filter(t => t.due !== null).length;
  const visibleTasks = tasks.filter(t => !filter || (filter === 1) === (t.due !== null));
  const activeFeed = feed.filter(r => r.finished === null || r.status === "running" || r.status === "waiting");
  const recentFeed = feed.filter(r => r.finished !== null && r.status !== "running" && r.status !== "waiting");

  const run = view.page === "detail" && detail?.id === view.id ? detail : undefined;
  const owner = tasks.find(t => t.id === run?.task);
  const deletingTask = deleting != null ? tasks.find(t => t.id === deleting) : undefined;
  const artifacts = run ? extractArtifactPaths(run.result) : [];

  useEffect(() => {
    if (!deletingTask && !dispatchOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || busy) return;
      if (deletingTask) setDeleting(undefined);
      else if (dispatchOpen) setDispatchOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [deletingTask, dispatchOpen, busy]);

  useEffect(() => {
    const win = getCurrentWindow();
    const listener = win.listen("automation-changed", () => reload(x => x + 1));
    const timer = setInterval(() => reload(x => x + 1), 10000);
    return () => { clearInterval(timer); void listener.then(off => off()); };
  }, []);

  useEffect(() => {
    let live = true;
    async function load() {
      const [list, feedItems] = await Promise.all([
        command<Task[]>("list"),
        command<RunFeedItem[]>("runs"),
      ]);
      if (!live) return;
      setTasks(list);
      setFeed(feedItems);
      if (view.page === "detail") {
        const data = await command<Run>("detail", view.id);
        if (live) setDetail(data);
      }
      if (view.page === "history") {
        const page = await command<Run[]>("history", view.task.id);
        if (live) {
          setRuns(old => [...page, ...old.filter(r => r.id < (page.at(-1)?.id ?? 0))]);
          if (page.length < 30) setMore(false);
        }
      }
    }
    void load().catch(e => { if (live) setError(String(e)); });
    return () => { live = false; };
  }, [view, refresh]);

  async function act(action: string, id: number, input?: unknown) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const data = await command<Run[]>(action, id, input);
      if (action === "save" || action === "delete") {
        back();
        setListTab("schedules");
        setFilter(0);
      }
      if (action === "history") {
        setRuns(old => [...old, ...data]);
        setMore(data.length === 30);
      }
      if (action === "run") {
        setDeleting(undefined);
        if (view.page === "detail") {
          setNotice("已重新触发执行，请稍候查看结果");
        }
      }
      reload(x => x + 1);
    } catch (e) { setError(String(e)); }
    finally { setBusy(false); }
  }

  async function submitOnceTask() {
    const name = onceName.trim();
    const content = onceContent.trim();
    if (!name || !content || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await command<DispatchResult>("dispatch", 0, { name, content });
      setDispatchOpen(false);
      setOnceName("");
      setOnceContent("");
      setListTab("runs");
      reload(x => x + 1);
      if (res.run != null) {
        setDetail(undefined);
        go({ page: "detail", id: res.run });
      } else {
        setNotice("已加入后台队列，当前任务结束后将自动开始执行。");
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  function history(task: Task) {
    setError("");
    setRuns([]);
    setMore(true);
    go({ page: "history", task });
  }

  function open(id: number) {
    setError("");
    setNotice("");
    setDetail(undefined);
    go({ page: "detail", id });
  }

  const pageTitle = view.page === "list"
    ? "任务中心"
    : view.page === "edit"
      ? (view.task ? "编辑定时计划" : "新建定时计划")
      : view.page === "history"
        ? view.task.spec.name
        : run?.name || owner?.spec.name || "执行详情";

  return <div ref={root} className="automation">
    <div className="aTop">
      <div className="view-header-left">
        {sidebarToggle}
        <h1>{pageTitle}</h1>
      </div>
      <div className="aTopActions">
        {view.page !== "list" && <button type="button" className="secondary" onClick={back}>返回列表</button>}
        {view.page === "list" && <>
          <button type="button" className="secondary" onClick={() => { setError(""); go({ page: "edit" }); }}>
            新建定时计划
          </button>
          <button type="button" className="accent" onClick={() => { setError(""); setDispatchOpen(true); }}>
            新建后台任务
          </button>
        </>}
        {view.page === "detail" && owner && <button type="button" className="secondary" onClick={() => history(owner)}>执行历史</button>}
      </div>
    </div>

    {error && <p role="alert">{error}</p>}
    {notice && <p className="aNotice" role="status">{notice}</p>}
    {queued && <button type="button" className="secondary" onClick={() => { go(queued); setQueued(undefined); }}>
      打开消息详情{view.page === "edit" ? "（放弃未保存修改）" : ""}
    </button>}

    {view.page === "edit" && <Editor task={view.task} busy={busy} back={back} save={s => void act("save", view.task?.id ?? 0, s)} />}

    {view.page === "list" && <>
      <div className="aSubHead">
        <div className="aFilters" role="tablist" aria-label="任务视图">
          <button type="button" role="tab" aria-selected={listTab === "runs"} aria-pressed={listTab === "runs"}
            onClick={() => setListTab("runs")}>
            后台任务 {activeFeed.length > 0 && <em className="aLiveBadge">{activeFeed.length} 运行中</em>}
          </button>
          <button type="button" role="tab" aria-selected={listTab === "schedules"} aria-pressed={listTab === "schedules"}
            onClick={() => setListTab("schedules")}>
            定时计划 <small>{activeSchedules}/{tasks.length}</small>
          </button>
        </div>

        {listTab === "schedules" && <div className="aMiniFilters" role="group" aria-label="计划筛选">
          {filters.map((name, i) => <button type="button" key={name} aria-pressed={filter === i} onClick={() => setFilter(i)}>
            {name} <small>{[tasks.length, activeSchedules, tasks.length - activeSchedules][i]}</small>
          </button>)}
        </div>}
      </div>

      {listTab === "runs" && <>
        {activeFeed.length > 0 && <div className="aRunSection">
          <h2 className="aSectionLabel">进行中 · {activeFeed.length}</h2>
          {activeFeed.map(item => <article key={item.id} className={"aRunCard is-active" + (item.status === "waiting" ? " is-waiting" : "")}
            onClick={() => open(item.id)}>
            <div className="aRunTop">
              <div className="aRunTitle">
                <span className={"aPulse" + (item.status === "waiting" ? " warn" : "")} aria-hidden="true" />
                <strong>{item.name}</strong>
                <span className="aOriginTag">{item.schedule === "once" ? "后台任务" : "定时计划"}</span>
              </div>
              <div className="aRunRight">
                <span className="aStatePill" data-state={item.status}>{statuses[item.status]}</span>
                <time>{compactTime(item.started)}</time>
              </div>
            </div>
            {item.summary && <p className="aRunSummary">{item.summary}</p>}
            <div className="aRunFoot">
              <button type="button" className={item.hasApproval || item.status === "waiting" ? "accent sm" : "secondary sm"}
                onClick={e => { e.stopPropagation(); open(item.id); }}>
                {item.hasApproval || item.status === "waiting" ? "查看并授权" : "查看实时进度"}
              </button>
              <button type="button" className="danger sm" disabled={busy}
                onClick={e => { e.stopPropagation(); void act("stop", item.id); }}>
                停止
              </button>
            </div>
          </article>)}
        </div>}

        <div className="aRunSection">
          {activeFeed.length > 0 && recentFeed.length > 0 && <h2 className="aSectionLabel">最近执行</h2>}
          {!feed.length ? <div className="aEmptyBox">
            <p>暂无后台任务记录</p>
            <div className="aEmptyActions">
              <button type="button" className="accent" onClick={() => setDispatchOpen(true)}>新建后台任务</button>
              <button type="button" className="secondary" onClick={() => onNavigate("workbench")}>去能力中心发起</button>
            </div>
          </div> : recentFeed.map(item => <article key={item.id} className="aRunCard" onClick={() => open(item.id)}>
            <div className="aRunTop">
              <div className="aRunTitle">
                <strong>{item.name}</strong>
                <span className="aOriginTag">{item.schedule === "once" ? "后台任务" : "定时计划"}</span>
              </div>
              <div className="aRunRight">
                <span className="aStatePill" data-state={item.status}>{statuses[item.status]}</span>
                <time title={stamp(item.started)}>{compactTime(item.started)}</time>
                <span className="aDur">{durationText(item.started, item.finished)}</span>
              </div>
            </div>
            {item.summary && <p className="aRunSummary">{item.summary}</p>}
          </article>)}
        </div>
      </>}

      {listTab === "schedules" && <>
        {!visibleTasks.length && <p className="aEmpty">暂无{filter ? filters[filter] + "的" : ""}定时计划</p>}
        {visibleTasks.map(t => {
          const running = t.status === "running" || t.status === "waiting";
          return <article className="aCard" key={t.id}>
            <div className="aLine">
              <div className="aName"><strong>{t.spec.name}</strong>{t.builtin && <small>内置</small>}
                <p>{t.spec.kind !== "cli" && kinds[t.spec.kind] + "　·　"}{frequency(t.spec)}　·　{t.due ? "下次 " + stamp(t.due) : "已暂停"}</p>
              </div>
              <button type="button" disabled={busy} role="switch" aria-label={t.spec.name} aria-checked={!!t.due}
                onClick={() => void act(t.due ? "pause" : "enable", t.id)} />
            </div>
            <div className="aActions">
              {t.run && t.status ? <button type="button" data-state={t.status} onClick={() => open(t.run!)}>{statuses[t.status]} · {stamp(t.started!)}</button> : <small>尚未执行</small>}
              {running ? <button type="button" disabled={busy} onClick={() => void act("stop", t.run!)}>停止</button> :
                <button type="button" disabled={busy} onClick={() => void act("run", t.id)}>立即执行</button>}
              <button type="button" onClick={() => history(t)}>历史</button>
              <button type="button" disabled={running} onClick={() => { setError(""); go({ page: "edit", task: t }); }}>编辑</button>
              {!t.builtin && <button type="button" disabled={running} onClick={() => setDeleting(t.id)}>删除</button>}
            </div>
          </article>;
        })}
      </>}

      {deletingTask && <div className="confirm-backdrop" onClick={() => !busy && setDeleting(undefined)}>
        <div className="confirm-card" role="alertdialog" aria-modal="true" aria-labelledby="del-auto-title"
          onClick={e => e.stopPropagation()}>
          <div className="confirm-head">
            <h2 id="del-auto-title">要删除定时计划吗？</h2>
            <button type="button" className="confirm-close" disabled={busy} aria-label="关闭" onClick={() => setDeleting(undefined)}>
              <CloseIcon />
            </button>
          </div>
          <p className="confirm-desc">{`此操作将同时删除「${deletingTask.spec.name}」的执行历史和关联消息，删除后无法恢复。`}</p>
          <div className="confirm-actions">
            <button type="button" className="confirm-cancel" disabled={busy} onClick={() => setDeleting(undefined)}>取消</button>
            <button type="button" className="confirm-delete" disabled={busy} onClick={() => void act("delete", deletingTask.id)}>删除</button>
          </div>
        </div>
      </div>}
    </>}

    {dispatchOpen && <div className="confirm-backdrop" onClick={() => !busy && setDispatchOpen(false)}>
      <div className="confirm-card wb-modal" role="dialog" aria-modal="true" aria-labelledby="new-once-title"
        onClick={e => e.stopPropagation()}>
        <div className="confirm-head">
          <h2 id="new-once-title">新建后台任务</h2>
          <button type="button" className="confirm-close" disabled={busy} aria-label="关闭" onClick={() => setDispatchOpen(false)}>
            <CloseIcon />
          </button>
        </div>
        <form className="aModalForm" onSubmit={e => { e.preventDefault(); void submitOnceTask(); }}>
          <label>
            <span>任务名称</span>
            <input
              autoFocus
              required
              maxLength={60}
              disabled={busy}
              placeholder="例如：评审 auth 模块近期改动"
              value={onceName}
              onChange={e => setOnceName(e.target.value)}
            />
          </label>
          <label>
            <span>任务描述</span>
            <textarea
              rows={4}
              required
              maxLength={12000}
              disabled={busy}
              placeholder="描述要交给 TRAE CLI 在后台完成的任务；以只读模式启动，需要工具授权或完成后会第一时间提醒你。"
              value={onceContent}
              onChange={e => setOnceContent(e.target.value)}
            />
          </label>
          <div className="confirm-actions">
            <button type="button" className="confirm-cancel" disabled={busy} onClick={() => setDispatchOpen(false)}>取消</button>
            <button type="submit" className="accent" disabled={busy || !onceName.trim() || !onceContent.trim()}>
              {busy ? "启动中…" : "后台执行"}
            </button>
          </div>
        </form>
      </div>
    </div>}

    {view.page === "history" && <>
      {!runs.length && <p className="aEmpty">暂无执行记录</p>}
      {runs.map(r => <button type="button" key={r.id} className="aHistory" onClick={() => open(r.id)}>
        <span data-state={r.status}>{statuses[r.status]}</span><time>{stamp(r.started)}</time>
        {r.manual ? "手动" : "计划"}<span>{r.summary}</span></button>)}
      {runs.length >= 30 && more && <button type="button" className="secondary" disabled={busy} onClick={() => void act("history", view.task.id, runs.at(-1)?.id)}>加载更早记录</button>}
    </>}

    {run && <article className="aCard aDetail">
      <div className="aDetailHead">
        <div className="aDetailStatus">
          <strong className="aStatePill" data-state={run.status}>{statuses[run.status]}</strong>
          <span className="aOriginTag">{run.schedule === "once" ? "后台任务" : run.manual ? "手动触发" : "定时计划"}</span>
        </div>
        <div className="aDetailOps">
          {run.finished != null && <button type="button" className="secondary" disabled={busy}
            onClick={() => void act("run", run.task)}>
            <PlayIcon />
            <span>重新执行</span>
          </button>}
          {!run.finished && <button type="button" className="danger" disabled={busy} onClick={() => void act("stop", run.id)}>停止执行</button>}
        </div>
      </div>

      <dl className="aMetaGrid">
        <div><dt>触发时间</dt><dd>{stamp(run.started)}</dd></div>
        <div><dt>任务来源</dt><dd>{run.schedule === "once" ? "一次性后台任务" : run.manual ? "手动触发" : "定时计划"}</dd></div>
        <div><dt>执行耗时</dt><dd>{durationText(run.started, run.finished)}</dd></div>
      </dl>

      {artifacts.length > 0 && <div className="aArtifacts">
        <span className="aArtifactsLabel">检测到的产物文件</span>
        <div className="aArtifactList">
          {artifacts.map(path => <button type="button" key={path} className="aArtifactBtn" title={path}
            onClick={() => void openLocalArtifact(path).catch(e => setError(String(e)))}>
            <FileIcon />
            <span>{basename(path)}</span>
          </button>)}
        </div>
      </div>}

      {run.approval ? <div className="aApproval" role="alert">
        <div className="aApprovalHead"><strong>工具权限请求</strong><span>只读模式</span></div>
        <p className="aApprovalTitle">{run.approval.title}</p>
        <pre>{JSON.stringify({ input: run.approval.input, locations: run.approval.locations }, null, 2)}</pre>
        <footer>{[false, true].map(allow => <button type="button" key={String(allow)} disabled={busy} className={allow ? "accent" : "secondary"}
          onClick={() => void act("decide", run.id, { id: run.approval!.id, allow })}>{allow ? "仅允许这次" : "拒绝"}</button>)}</footer>
      </div> : <pre>{run.result || "正在执行…"}</pre>}

      {owner?.spec.kind === "cli" && owner.spec.content !== "runtime" &&
        <button type="button" className="secondary" onClick={() => onNavigate(owner.spec.content === "skills" ? "skills" : "about")}>查看当前状态</button>}
    </article>}
  </div>;
}

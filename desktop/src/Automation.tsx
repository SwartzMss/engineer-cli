import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { PlusIcon } from "./ChatHistory";
import { AgentGlyph } from "./AgentGlyph";
import { basename, extractArtifactPaths, openLocalArtifact } from "./artifacts";
import type { AgentProfile } from "./agentsStore";
import "./automation.css";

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
  kind: "reminder" | "ai" | "cli";
  content: string;
  persona?: string;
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
  tools?: string[];
  approval?: { id: number; title: string; input?: unknown; locations?: unknown };
};
type RunStreamEvent = { run: number; tool?: string; text?: string };
type IntervalUnit = "minute" | "hour" | "day";
const UNIT_FACTOR: Record<IntervalUnit, number> = { minute: 1, hour: 60, day: 1440 };
const UNIT_MAX: Record<IntervalUnit, number> = { minute: 10080, hour: 168, day: 7 };

const empty: Spec = {
  name: "",
  kind: "ai",
  content: "",
  persona: "general",
  schedule: "daily",
  minutes: 15,
  time: "09:00",
  weekday: 1,
  catchUp: false,
  notify: "always",
};
const days = Array.from("一二三四五六日");
const filters = ["全部", "已启用", "已暂停"];
const RUNBOOK_PLACEHOLDER = `# 目标
你希望智能体完成什么？

# 上下文
这是给谁的？有什么约束？

# 步骤
1. ...
2. ...`;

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

function durationText(started: number, finished: number | null) {
  if (finished == null) return "进行中";
  const sec = Math.max(0, finished - started);
  if (sec < 60) return `${sec} 秒`;
  const hours = Math.floor(sec / 3600);
  const min = Math.floor((sec % 3600) / 60);
  const rem = sec % 60;
  if (hours > 0) return min > 0 ? `${hours} 小时 ${min} 分钟` : `${hours} 小时`;
  return rem > 0 ? `${min} 分 ${rem} 秒` : `${min} 分钟`;
}

function formatInterval(minutes: number) {
  const m = Math.max(1, Math.round(minutes));
  if (m >= 1440) {
    const d = Math.floor(m / 1440);
    const remH = Math.floor((m % 1440) / 60);
    const remM = m % 60;
    let out = `每 ${d} 天`;
    if (remH > 0) out += ` ${remH} 小时`;
    if (remM > 0) out += ` ${remM} 分钟`;
    return out;
  }
  if (m >= 60) {
    const h = Math.floor(m / 60);
    const remM = m % 60;
    return remM > 0 ? `每 ${h} 小时 ${remM} 分钟` : `每 ${h} 小时`;
  }
  return `每 ${m} 分钟`;
}

function frequency(s: Spec) {
  if (s.schedule === "interval") return formatInterval(s.minutes);
  return schedules[s.schedule] + (s.schedule === "weekly" ? days[s.weekday - 1] : "") + " " + s.time;
}

function splitInterval(minutes: number): { value: number; unit: IntervalUnit } {
  if (minutes >= 1440 && minutes % 1440 === 0) return { value: minutes / 1440, unit: "day" };
  if (minutes >= 60 && minutes % 60 === 0) return { value: minutes / 60, unit: "hour" };
  return { value: Math.max(1, minutes), unit: "minute" };
}

function CloseIcon() {
  return <svg className="close-ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
    <path d="M4 4l8 8M12 4l-8 8" />
  </svg>;
}
function FileIcon() {
  return <svg className="mc-ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 2.5h5.5L12.5 5.5v8a1 1 0 0 1-1 1h-7.5a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1Z" />
    <path d="M9.5 2.5v3h3" />
  </svg>;
}
function AutopilotBadgeIcon() {
  return <svg viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M14.8 9a5.8 5.8 0 1 1-1.6-4" />
    <path d="M14.8 3.2v2.8H12" />
    <path d="M9.6 6.2 7.5 9.4h2.6L8.4 12.4" />
  </svg>;
}
function CheckCircleIcon({ checked }: { checked: boolean }) {
  return checked ? <span className="auto-radio-dot is-checked" aria-hidden="true">
    <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2.6 6.3 5 8.6 9.4 3.6" />
    </svg>
  </span> : <span className="auto-radio-dot" aria-hidden="true" />;
}

function AutomationStudioModal({
  task,
  agents,
  busy,
  error,
  onSave,
  onClose,
}: {
  task?: Task;
  agents: AgentProfile[];
  busy: boolean;
  error: string;
  onSave: (s: Spec) => void;
  onClose: () => void;
}) {
  const [s, set] = useState<Spec>(() => ({
    ...empty,
    ...(task?.spec ?? {}),
    persona: task?.spec.persona || "general",
  }));
  const [unit, setUnit] = useState<IntervalUnit>(() => splitInterval(task?.spec.minutes ?? empty.minutes).unit);
  const [intervalVal, setIntervalVal] = useState<number>(() => splitInterval(task?.spec.minutes ?? empty.minutes).value);
  const [lastFixedSchedule, setLastFixedSchedule] = useState<"daily" | "workdays" | "weekly">(
    task && task.spec.schedule !== "interval" ? task.spec.schedule : "daily",
  );
  const update = (patch: Partial<Spec>) => set(old => ({ ...old, ...patch }));
  const issues = s.kind === "cli" && s.content !== "runtime";
  const selectedAgent = agents.find(a => a.id === (s.persona || "general")) ?? agents[0];
  const isFixed = s.schedule !== "interval";

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && !busy) onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  function switchScheduleMode(mode: "fixed" | "interval") {
    if (mode === "interval") {
      if (s.schedule !== "interval") setLastFixedSchedule(s.schedule);
      update({ schedule: "interval", minutes: Math.max(1, Math.round(intervalVal || 15)) * UNIT_FACTOR[unit] });
    } else {
      update({ schedule: lastFixedSchedule });
    }
  }

  function changeUnit(next: IntervalUnit) {
    const clamped = Math.max(1, Math.min(UNIT_MAX[next], intervalVal || 1));
    setUnit(next);
    setIntervalVal(clamped);
    update({ minutes: clamped * UNIT_FACTOR[next] });
  }

  function changeIntervalVal(raw: number) {
    const val = Number.isFinite(raw) ? raw : 0;
    setIntervalVal(val);
    update({ minutes: Math.round(val) * UNIT_FACTOR[unit] });
  }

  const canSubmit = !busy && s.name.trim().length > 0 && (s.kind === "cli" || s.content.trim().length > 0);

  return <div className="auto-studio-backdrop" onClick={() => !busy && onClose()}>
    <form
      className="auto-studio-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auto-studio-heading"
      onClick={e => e.stopPropagation()}
      onSubmit={e => {
        e.preventDefault();
        if (!canSubmit) return;
        onSave({
          ...s,
          persona: s.kind === "ai" ? (s.persona || "general") : "general",
          minutes: s.schedule === "interval" ? Math.round(intervalVal) * UNIT_FACTOR[unit] : empty.minutes,
          time: s.schedule === "interval" ? empty.time : s.time,
          name: s.name.trim(),
          content: s.content.trim(),
        });
      }}>
      {/* Header */}
      <div className="auto-studio-head">
        <div className="auto-studio-crumb">
          <span className="auto-studio-badge"><AutopilotBadgeIcon /></span>
          <strong id="auto-studio-heading">{task ? "编辑自动化" : "新建自动化"}</strong>
          <span className="auto-studio-sep">·</span>
          <span className="auto-studio-sub">定时触发的智能体与桌面提醒工作流</span>
        </div>
        <button type="button" className="confirm-close" disabled={busy} aria-label="关闭" onClick={onClose}>
          <CloseIcon />
        </button>
      </div>

      {error && <div className="mc-banner error" style={{ margin: "10px 20px 0" }} role="alert">{error}</div>}

      {/* Two-column Studio Body */}
      <div className="auto-studio-body">
        {/* Left: Title + Runbook Editor */}
        <div className="auto-studio-main">
          <input
            autoFocus
            required
            maxLength={60}
            className="auto-studio-title"
            aria-label="自动化名称"
            placeholder="自动化名称"
            disabled={busy}
            value={s.name}
            onChange={e => update({ name: e.target.value })}
          />

          <div className="auto-studio-label-row">
            <strong>{s.kind === "ai" ? "运行指令" : s.kind === "reminder" ? "提醒内容" : "巡检项"}</strong>
            <span>
              {s.kind === "ai"
                ? "智能体每次运行时读取"
                : s.kind === "reminder"
                  ? "到点后自动推送至收件箱与桌宠"
                  : "内置定时巡检任务，可调整周期与通知策略"}
            </span>
          </div>

          {s.kind === "cli" ? (
            <div className="auto-studio-readonly">
              <strong>{queries[s.content as keyof typeof queries] ?? s.content}</strong>
              <p>该任务由系统内置提供，会在设定的时间自动执行对应检查，并在满足通知条件时汇报到收件箱。</p>
            </div>
          ) : (
            <textarea
              required
              disabled={busy}
              className="auto-studio-editor"
              maxLength={s.kind === "ai" ? 12000 : 2000}
              placeholder={s.kind === "ai" ? RUNBOOK_PLACEHOLDER : "输入到点提醒文案，例如：已经专注一小时了，起身喝杯水并整理下一步计划。"}
              value={s.content}
              onChange={e => update({ content: e.target.value })}
            />
          )}
        </div>

        {/* Right: Configuration Rail */}
        <div className="auto-studio-rail">
          {s.kind !== "cli" && <div className="auto-rail-group">
            <span className="auto-rail-label">输出模式</span>
            <div className="auto-radio-stack" role="radiogroup" aria-label="自动化类型">
              <button
                type="button"
                role="radio"
                aria-checked={s.kind === "ai"}
                disabled={busy}
                className={"auto-radio-card" + (s.kind === "ai" ? " is-selected" : "")}
                onClick={() => s.kind !== "ai" && update({ kind: "ai", notify: "always" })}>
                <CheckCircleIcon checked={s.kind === "ai"} />
                <div>
                  <strong>AI 智能体</strong>
                  <small>定时唤醒智能体执行指令并输出报告</small>
                </div>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={s.kind === "reminder"}
                disabled={busy}
                className={"auto-radio-card" + (s.kind === "reminder" ? " is-selected" : "")}
                onClick={() => s.kind !== "reminder" && update({ kind: "reminder", notify: "always" })}>
                <CheckCircleIcon checked={s.kind === "reminder"} />
                <div>
                  <strong>桌面提醒</strong>
                  <small>仅推送轻柔提醒，不调用 AI 模型</small>
                </div>
              </button>
            </div>
          </div>}

          {s.kind === "ai" && agents.length > 0 && <div className="auto-rail-group">
            <label className="auto-rail-label" htmlFor="auto-agent-select">
              执行者 <em>*</em>
            </label>
            <div className="auto-agent-select-wrap">
              {selectedAgent && <AgentGlyph id={selectedAgent.id} avatar={selectedAgent.avatar} size="sm" />}
              <select
                id="auto-agent-select"
                disabled={busy}
                value={s.persona || "general"}
                onChange={e => update({ persona: e.target.value })}>
                {agents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </div>
          </div>}

          <div className="auto-rail-group">
            <span className="auto-rail-label">时间表</span>
            <div className="mc-seg" role="group" aria-label="调度模式">
              <button type="button" disabled={busy} aria-pressed={isFixed} onClick={() => switchScheduleMode("fixed")}>定点</button>
              <button type="button" disabled={busy} aria-pressed={!isFixed} onClick={() => switchScheduleMode("interval")}>按间隔</button>
            </div>

            {isFixed ? <div className="auto-schedule-box">
              <div className="auto-freq-pills" role="group" aria-label="重复频率">
                {(["daily", "workdays", "weekly"] as const).map(key => <button
                  type="button"
                  key={key}
                  disabled={busy}
                  aria-pressed={s.schedule === key}
                  onClick={() => { setLastFixedSchedule(key); update({ schedule: key }); }}>
                  {schedules[key]}
                </button>)}
              </div>

              {s.schedule === "weekly" && <div className="auto-weekdays" role="group" aria-label="选择星期">
                {days.map((d, i) => <button
                  type="button"
                  key={d}
                  disabled={busy}
                  aria-pressed={s.weekday === i + 1}
                  onClick={() => update({ weekday: i + 1 })}>
                  {d}
                </button>)}
              </div>}

              <label className="auto-sub-field">
                <span>本地时间</span>
                <input type="time" required disabled={busy} value={s.time} onChange={e => update({ time: e.target.value })} />
              </label>
            </div> : <div className="auto-schedule-box">
              <div className="aIntervalRow">
                <input
                  type="number"
                  min={1}
                  max={UNIT_MAX[unit]}
                  required
                  disabled={busy}
                  aria-label="间隔数值"
                  value={intervalVal || ""}
                  onChange={e => changeIntervalVal(Number(e.target.value))}
                />
                <div className="mc-seg inline" role="group" aria-label="间隔单位">
                  {([["minute", "分钟"], ["hour", "小时"], ["day", "天"]] as const).map(([u, label]) => (
                    <button type="button" key={u} disabled={busy} aria-pressed={unit === u} onClick={() => changeUnit(u)}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>}
          </div>

          <div className="auto-rail-group">
            {s.kind !== "reminder" && <label className="auto-sub-field">
              <span>通知条件</span>
              <select disabled={busy} value={s.notify} onChange={e => update({ notify: e.target.value as Spec["notify"] })}>
                {Object.entries(policies).filter(([k]) => k !== "issues" || issues).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            </label>}
            <label className="auto-sub-field">
              <span>错过计划时</span>
              <select disabled={busy} value={String(s.catchUp)} onChange={e => update({ catchUp: e.target.value === "true" })}>
                <option value="false">跳过，等下次执行</option>
                <option value="true">恢复后补执行一次</option>
              </select>
            </label>
          </div>
        </div>
      </div>

      {/* Footer */}
      <div className="auto-studio-foot">
        <span className="auto-studio-foot-note">
          <AutopilotBadgeIcon />
          <span>{task && !task.due ? "保存修改后保持当前暂停状态，可随时开启。" : "保存后会自动运行，直到暂停。"}</span>
        </span>
        <div className="auto-studio-foot-actions">
          <button type="button" className="mc-btn-secondary" disabled={busy} onClick={onClose}>取消</button>
          <button type="submit" className="auto-studio-submit" disabled={!canSubmit}>
            {busy ? "保存中…" : task ? "保存修改" : "创建自动化"}
          </button>
        </div>
      </div>
    </form>
  </div>;
}

export function Automation({
  target,
  agents,
  contextOpen,
  onNavigate,
}: {
  target: { name: string };
  agents: AgentProfile[];
  contextOpen: boolean;
  onNavigate: (page: string) => void;
}) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [filter, setFilter] = useState(0);
  const [selectedTaskId, setSelectedTaskId] = useState<number | null>(null);
  const [modalMode, setModalMode] = useState<null | "new" | Task>(null);
  const [runs, setRuns] = useState<Run[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<number | null>(null);
  const [detail, setDetail] = useState<Run>();
  const [streamTools, setStreamTools] = useState<string[]>([]);
  const [streamText, setStreamText] = useState("");
  const [deleting, setDeleting] = useState<Task | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [refresh, reload] = useState(0);
  const lastTarget = useRef("");
  const selectedRunRef = useRef<number | null>(null);
  selectedRunRef.current = selectedRunId;

  useEffect(() => {
    if (lastTarget.current === target.name) return;
    lastTarget.current = target.name;
    if (/^run-\d+$/.test(target.name)) {
      const rid = Number(target.name.slice(4));
      setModalMode(null);
      setSelectedRunId(rid);
      void command<Run>("detail", rid).then(data => {
        setDetail(data);
        setSelectedTaskId(data.task);
        setStreamTools(data.tools ?? []);
        setStreamText(data.result ?? "");
      }).catch(e => setError(String(e)));
    }
  }, [target]);

  useEffect(() => {
    const win = getCurrentWindow();
    const listener = win.listen("automation-changed", () => reload(x => x + 1));
    const streamListener = win.listen<RunStreamEvent>("run-stream", ({ payload }) => {
      if (!payload || selectedRunRef.current !== payload.run) return;
      if (payload.tool) setStreamTools(old => [...old, payload.tool!]);
      if (payload.text) setStreamText(old => old + payload.text!);
    });
    const timer = setInterval(() => reload(x => x + 1), 15000);
    return () => {
      clearInterval(timer);
      void listener.then(off => off());
      void streamListener.then(off => off());
    };
  }, []);

  useEffect(() => {
    let live = true;
    void command<Task[]>("list").then(list => {
      if (!live) return;
      setTasks(list);
      if (selectedTaskId === null && list.length > 0) {
        setSelectedTaskId(list[0].id);
      } else if (selectedTaskId !== null && !list.some(t => t.id === selectedTaskId)) {
        setSelectedTaskId(list[0]?.id ?? null);
      }
    }).catch(e => { if (live) setError(String(e)); });
    return () => { live = false; };
  }, [refresh]);

  useEffect(() => {
    if (selectedTaskId === null) {
      setRuns([]);
      return;
    }
    let live = true;
    void command<Run[]>("history", selectedTaskId).then(list => {
      if (!live) return;
      setRuns(list);
      if (list.length > 0 && (!selectedRunId || !list.some(r => r.id === selectedRunId))) {
        setSelectedRunId(list[0].id);
      } else if (list.length === 0) {
        setSelectedRunId(null);
        setDetail(undefined);
      }
    }).catch(e => { if (live) setError(String(e)); });
    return () => { live = false; };
  }, [selectedTaskId, refresh]);

  useEffect(() => {
    if (!selectedRunId) return;
    let live = true;
    void command<Run>("detail", selectedRunId).then(data => {
      if (!live) return;
      setDetail(data);
      setStreamTools(data.tools ?? []);
      setStreamText(data.result ?? "");
    }).catch(() => {});
    return () => { live = false; };
  }, [selectedRunId, refresh]);

  async function act(action: string, id: number, input?: unknown) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await command<number | null>(action, id, input);
      if (action === "save") {
        setModalMode(null);
        if (typeof res === "number" && res > 0) setSelectedTaskId(res);
        setNotice("自动化规则已保存");
      }
      if (action === "delete") {
        setDeleting(null);
        setModalMode(null);
        setSelectedTaskId(null);
        setNotice("已删除自动化规则");
      }
      reload(x => x + 1);
    } catch (e) { setError(String(e)); }
    finally { setBusy(false); }
  }

  function personaName(persona?: string) {
    return agents.find(a => a.id === (persona || "general"))?.name ?? "Mika";
  }

  const activeCount = tasks.filter(t => t.due !== null).length;
  const visibleTasks = tasks.filter(t => !filter || (filter === 1) === (t.due !== null));
  const selectedTask = selectedTaskId !== null ? tasks.find(t => t.id === selectedTaskId) ?? null : null;
  const activeRun = detail && detail.id === selectedRunId ? detail : undefined;
  const activeOutput = activeRun ? (activeRun.finished == null ? (streamText || activeRun.result) : activeRun.result) : "";
  const activeTools = activeRun ? (activeRun.finished == null ? streamTools : (activeRun.tools ?? [])) : [];
  const artifacts = activeRun ? extractArtifactPaths(activeOutput) : [];

  return <div className="mc-view">
    <div className={"mc-split" + (contextOpen ? "" : " sidebar-hidden")}>
      {/* Column 2: Autopilots Context Sidebar */}
      {contextOpen && <div className="mc-list-pane">
        <div className="mc-pane-head">
          <h1>自动化</h1>
          <div className="mc-pane-head-actions">
            <button type="button" className="mc-icon-btn" title="新建自动化" aria-label="新建自动化"
              onClick={() => { setError(""); setNotice(""); setModalMode("new"); }}>
              <PlusIcon />
            </button>
          </div>
        </div>
        <div className="mc-list-tools">
          <div className="mc-seg" role="group" aria-label="筛选自动化">
            {filters.map((name, i) => <button type="button" key={name} aria-pressed={filter === i} onClick={() => setFilter(i)}>
              {name}<em>{[tasks.length, activeCount, tasks.length - activeCount][i]}</em>
            </button>)}
          </div>
        </div>
        <div className="mc-list-scroll">
          {visibleTasks.map(t => {
            const running = t.status === "running" || t.status === "waiting";
            const dotCls = t.status === "waiting" ? "waiting" : t.status === "running" ? "running" : t.due ? "ready" : "";
            return <div
              key={t.id}
              className={"mc-row" + (selectedTaskId === t.id ? " is-active" : "")}
              onClick={() => { setSelectedTaskId(t.id); setError(""); }}>
              <div className="mc-row-top">
                <div className="mc-row-title-wrap">
                  <span className={"mc-dot " + dotCls} />
                  <span className="mc-row-title">{t.spec.name}</span>
                </div>
                <button
                  type="button"
                  className="auto-switch"
                  disabled={busy}
                  role="switch"
                  aria-label={t.spec.name}
                  aria-checked={!!t.due}
                  onClick={e => { e.stopPropagation(); void act(t.due ? "pause" : "enable", t.id); }}
                />
              </div>
              <span className="mc-row-sub">
                {t.spec.kind === "ai" ? personaName(t.spec.persona) : t.builtin ? "内置巡检" : "提醒"}
                {" · "}{frequency(t.spec)}
                {running && t.status ? ` · ${statuses[t.status]}` : ""}
              </span>
            </div>;
          })}

          {!visibleTasks.length && <div className="mc-empty">
            <p>暂无定时自动化</p>
          </div>}
        </div>
      </div>}

      {/* Column 3: Main Canvas */}
      <div className="mc-canvas">
        {selectedTask && <div className="mc-topbar">
          <div className="mc-topbar-left">
            <h2>{selectedTask.spec.name}</h2>
          </div>
          <div className="mc-topbar-right">
            {(selectedTask.status === "running" || selectedTask.status === "waiting") && selectedTask.run ? (
              <button type="button" className="mc-btn-danger" disabled={busy} onClick={() => void act("stop", selectedTask.run!)}>停止</button>
            ) : (
              <button type="button" className="mc-btn-primary" disabled={busy} onClick={() => void act("run", selectedTask.id)}>立即执行</button>
            )}
            <button type="button" className="mc-btn-secondary" disabled={selectedTask.status === "running" || selectedTask.status === "waiting"}
              onClick={() => { setError(""); setNotice(""); setModalMode(selectedTask); }}>编辑</button>
            {!selectedTask.builtin && <button type="button" className="mc-btn-ghost danger"
              disabled={selectedTask.status === "running" || selectedTask.status === "waiting"}
              onClick={() => setDeleting(selectedTask)}>删除</button>}
          </div>
        </div>}

        {error && !modalMode && <div className="mc-banner error" role="alert">{error}</div>}
        {notice && <div className="mc-banner info" role="status">{notice}</div>}

        <div className="mc-detail-pane">
          {selectedTask ? <div className="mc-detail-inner">
            <p className="auto-hint">
              {selectedTask.spec.kind === "ai" ? `负责智能体：${personaName(selectedTask.spec.persona)}` : selectedTask.builtin ? "内置定时巡检" : "定时提醒"}
              {" · "}{frequency(selectedTask.spec)}
              {" · "}{selectedTask.due ? `下次 ${stamp(selectedTask.due)}` : "已暂停"}
            </p>

            <div className="auto-runbook">
              <span className="mc-field-label">{selectedTask.spec.kind === "cli" ? "检查项" : "运行指令"}</span>
              <p>{selectedTask.spec.kind === "cli" ? queries[selectedTask.spec.content as keyof typeof queries] : selectedTask.spec.content}</p>
            </div>

            <div className="auto-history-block">
              <div className="auto-history-head">
                <span className="mc-field-label">执行记录</span>
                <small>{runs.length} 条</small>
              </div>
              {runs.length === 0 ? <p className="auto-hint">尚未执行，点击右上角「立即执行」可马上测试效果。</p> : <>
                <div className="auto-run-strip">
                  {runs.slice(0, 8).map(r => <button
                    type="button"
                    key={r.id}
                    className={"auto-run-chip" + (selectedRunId === r.id ? " is-active" : "")}
                    onClick={() => setSelectedRunId(r.id)}>
                    <span className={"mc-dot " + (r.status === "success" ? "ready" : r.status === "running" ? "running" : r.status === "waiting" ? "waiting" : r.status === "failed" ? "error" : "")} />
                    <span>{stamp(r.started)}</span>
                  </button>)}
                </div>

                {activeRun && <div className="auto-run-detail">
                  <dl className="mc-meta-grid">
                    <div><dt>状态</dt><dd><span className="mc-pill" data-state={activeRun.status}>{statuses[activeRun.status]}</span></dd></div>
                    <div><dt>触发方式</dt><dd>{activeRun.manual ? "手动触发" : "定时计划"}</dd></div>
                    <div><dt>执行耗时</dt><dd>{durationText(activeRun.started, activeRun.finished)}</dd></div>
                  </dl>

                  {activeTools.length > 0 && <div className="aSteps">
                    <div className="aStepsHead"><span>执行步骤</span><small>{activeTools.length} 步</small></div>
                    <ol className="aStepList">
                      {activeTools.map((step, i) => <li key={`${i}-${step}`} className={activeRun.finished == null && i === activeTools.length - 1 ? "is-live" : undefined}>
                        <span className="aStepIdx">{i + 1}</span>
                        <span className="aStepText">{step}</span>
                      </li>)}
                    </ol>
                  </div>}

                  {artifacts.length > 0 && <div className="aArtifacts">
                    <span className="aArtifactsLabel">检测到的产物文件</span>
                    <div className="aArtifactList">
                      {artifacts.map(path => <button type="button" key={path} className="mc-btn-secondary" title={path}
                        onClick={() => void openLocalArtifact(path).catch(e => setError(String(e)))}>
                        <FileIcon /><span>{basename(path)}</span>
                      </button>)}
                    </div>
                  </div>}

                  {activeRun.approval ? <div className="aApproval" role="alert">
                    <div className="aApprovalHead"><strong>工具权限请求</strong><span>单次确认</span></div>
                    <p className="aApprovalTitle">{activeRun.approval.title}</p>
                    <pre className="mc-pre">{JSON.stringify({ input: activeRun.approval.input, locations: activeRun.approval.locations }, null, 2)}</pre>
                    <div className="mc-detail-actions" style={{ justifyContent: "flex-end" }}>
                      <button type="button" className="mc-btn-secondary" disabled={busy}
                        onClick={() => void act("decide", activeRun.id, { id: activeRun.approval!.id, allow: false })}>拒绝</button>
                      <button type="button" className="mc-btn-primary" disabled={busy}
                        onClick={() => void act("decide", activeRun.id, { id: activeRun.approval!.id, allow: true })}>仅允许这次</button>
                    </div>
                  </div> : <pre className="mc-pre sans">{activeOutput || (activeRun.finished == null ? "正在执行…" : "（无输出内容）")}</pre>}

                  {selectedTask.spec.kind === "cli" && selectedTask.spec.content !== "runtime" && (
                    <button type="button" className="mc-btn-secondary" style={{ alignSelf: "flex-start" }}
                      onClick={() => onNavigate(selectedTask.spec.content === "skills" ? "skills" : "about")}>
                      查看当前状态
                    </button>
                  )}
                </div>}
              </>}
            </div>
          </div> : <div className="mc-empty">
            <p>选择左侧自动化规则查看详情与执行历史</p>
            <button type="button" className="mc-btn-primary" onClick={() => { setError(""); setNotice(""); setModalMode("new"); }}>新建自动化</button>
          </div>}
        </div>
      </div>
    </div>

    {modalMode && <AutomationStudioModal
      key={modalMode === "new" ? "new" : modalMode.id}
      task={modalMode === "new" ? undefined : modalMode}
      agents={agents}
      busy={busy}
      error={error}
      onClose={() => { setModalMode(null); setError(""); }}
      onSave={s => void act("save", modalMode === "new" ? 0 : modalMode.id, s)}
    />}

    {deleting && <div className="confirm-backdrop" onClick={() => !busy && setDeleting(null)}>
      <div className="confirm-card" role="alertdialog" aria-modal="true" aria-labelledby="del-auto-title" onClick={e => e.stopPropagation()}>
        <div className="confirm-head">
          <h2 id="del-auto-title">要删除自动化吗？</h2>
          <button type="button" className="confirm-close" disabled={busy} aria-label="关闭" onClick={() => setDeleting(null)}><CloseIcon /></button>
        </div>
        <p className="confirm-desc">{`此操作将同时删除「${deleting.spec.name}」的执行历史和关联消息，删除后无法恢复。`}</p>
        <div className="confirm-actions">
          <button type="button" className="confirm-cancel" disabled={busy} onClick={() => setDeleting(null)}>取消</button>
          <button type="button" className="confirm-delete" disabled={busy} onClick={() => void act("delete", deleting.id)}>删除</button>
        </div>
      </div>
    </div>}
  </div>;
}

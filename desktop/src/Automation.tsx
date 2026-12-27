import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { PlusIcon } from "./ChatHistory";
import { AgentGlyph } from "./AgentGlyph";
import { MarkdownView } from "./MarkdownView";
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
  liveSummary?: string;
  toolCount?: number;
  hasApproval?: boolean;
  name?: string;
  kind?: "reminder" | "ai" | "cli";
  content?: string;
  schedule?: string;
  tools?: string[];
  approval?: { id: number; title: string; input?: unknown; locations?: unknown };
};
type RunStreamEvent = { run: number; tool?: string; text?: string };
type FeedFilter = "unread" | "all";
type Selection =
  | { kind: "message"; id: number }
  | { kind: "feed" }
  | { kind: "task"; id: number }
  | null;
type FeedMessage = {
  id: number;
  run: number;
  title: string;
  text: string;
  at: number;
  read: boolean;
  status?: StatusKey | null;
  finished?: number | null;
};
type InboxSnapshot = { messages: FeedMessage[]; unread: number; waiting: number };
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
function ClockIcon() {
  return <svg className="mc-ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="8" cy="8" r="6" />
    <path d="M8 4.6V8l2.2 1.4" />
  </svg>;
}
function EditIcon() {
  return <svg className="mc-ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M11.4 2.6a1.5 1.5 0 0 1 2.1 2.1L6 12.2l-3 .8.8-3 7.6-7.4Z" />
  </svg>;
}
function PlayIcon() {
  return <svg className="mc-ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 3.4 12.6 8 5 12.6V3.4Z" />
  </svg>;
}
function formatShortRelative(ms: number) {
  const diff = Date.now() - ms;
  if (diff >= 0 && diff < 60_000) return "刚刚";
  if (diff >= 60_000 && diff < 3_600_000) return `${Math.floor(diff / 60_000)}分`;
  if (diff >= 3_600_000 && diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}小时`;
  if (diff >= 86_400_000 && diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)}天`;
  const date = new Date(ms);
  return date.toLocaleDateString("zh-CN", { month: "2-digit", day: "2-digit" });
}

function formatCompactTime(ms: number) {
  const diff = Date.now() - ms;
  if (diff >= 0 && diff < 60_000) return "刚刚";
  if (diff >= 60_000 && diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  const date = new Date(ms);
  const today = new Date();
  if (
    date.getFullYear() === today.getFullYear() &&
    date.getMonth() === today.getMonth() &&
    date.getDate() === today.getDate()
  ) {
    return date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
  }
  return date.toLocaleDateString("zh-CN", { month: "2-digit", day: "2-digit" });
}

function CheckIcon() {
  return <svg className="mc-ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3.2 8.4 6.5 11.6 12.8 4.8" />
  </svg>;
}
function CheckAllIcon() {
  return <svg className="mc-ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M1.8 8.4 4.8 11.4 10.6 5.2" />
    <path d="M7.6 11.4 14.2 4.6" />
  </svg>;
}
function ArchiveListIcon() {
  return <svg className="mc-ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2.5 4h11M2.5 8h11M2.5 12h7" />
  </svg>;
}
function TrashMiniIcon() {
  return <svg className="mc-ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3.2 4.5h9.6M6 4.5V3.2a.7.7 0 0 1 .7-.7h2.6a.7.7 0 0 1 .7.7v1.3M4.6 4.5l.6 8.3a1 1 0 0 0 1 .9h3.6a1 1 0 0 0 1-.9l.6-8.3" />
  </svg>;
}
function AlertCircleIcon() {
  return <svg className="mc-ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="8" cy="8" r="6" />
    <path d="M8 5v3.5M8 11h.01" />
  </svg>;
}

function ActivityIcon() {
  return <svg className="mc-ic" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 10.5h3.2l1.3 2h3l1.3-2H15M4 3.8h10l1.2 6.7v3.2a1.1 1.1 0 0 1-1.1 1.1H3.9a1.1 1.1 0 0 1-1.1-1.1v-3.2L4 3.8Z" />
  </svg>;
}

function ChevronIcon({ open }: { open: boolean }) {
  return <svg className={"auto-chevron" + (open ? " is-open" : "")} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M6 4.2 10 8l-4 3.8" />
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
  const [selection, setSelection] = useState<Selection>(
    target.name === "feed" ? { kind: "feed" } : null,
  );
  const [modalMode, setModalMode] = useState<null | "new" | Task>(null);
  const [feedBox, setFeedBox] = useState<InboxSnapshot>({ messages: [], unread: 0, waiting: 0 });
  const [feedFilter, setFeedFilter] = useState<FeedFilter>("all");
  const [runs, setRuns] = useState<Run[]>([]);
  const [hasMoreRuns, setHasMoreRuns] = useState(false);
  const [loadingMoreRuns, setLoadingMoreRuns] = useState(false);
  const [runFilter, setRunFilter] = useState<"all" | "failed">("all");
  const [runbookExpanded, setRunbookExpanded] = useState(false);
  const [expandedRunId, setExpandedRunId] = useState<number | null>(null);
  const [detail, setDetail] = useState<Run>();
  const [streamTools, setStreamTools] = useState<string[]>([]);
  const [streamText, setStreamText] = useState("");
  const [deleting, setDeleting] = useState<Task | null>(null);
  const [deletingRun, setDeletingRun] = useState<Run | null>(null);
  const [deletingFeedMsg, setDeletingFeedMsg] = useState<FeedMessage | null>(null);
  const [clearingHistoryTask, setClearingHistoryTask] = useState<Task | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [refresh, reload] = useState(0);
  const lastTarget = useRef("");
  const pendingFeedOpen = useRef(target.name === "feed");
  const lastTaskRef = useRef<number | null>(null);
  const expandedRunRef = useRef<number | null>(null);
  expandedRunRef.current = expandedRunId;

  const selectedTaskId = selection?.kind === "task" ? selection.id : null;
  const activeMessageId = selection?.kind === "message" ? selection.id : null;

  useEffect(() => {
    if (lastTarget.current === target.name) return;
    lastTarget.current = target.name;
    if (target.name === "feed") {
      setModalMode(null);
      pendingFeedOpen.current = true;
      reload(x => x + 1);
      return;
    }
    if (/^run-\d+$/.test(target.name)) {
      const rid = Number(target.name.slice(4));
      setModalMode(null);
      setRunFilter("all");
      setExpandedRunId(rid);
      void command<Run>("detail", rid).then(data => {
        setDetail(data);
        setSelection({ kind: "task", id: data.task });
        setStreamTools(data.tools ?? []);
        setStreamText(data.result ?? "");
      }).catch(e => setError(String(e)));
    }
  }, [target]);

  useEffect(() => {
    const win = getCurrentWindow();
    const listener = win.listen("automation-changed", () => reload(x => x + 1));
    const inboxListener = win.listen("inbox-changed", () => reload(x => x + 1));
    const streamListener = win.listen<RunStreamEvent>("run-stream", ({ payload }) => {
      if (!payload) return;
      if (expandedRunRef.current === payload.run) {
        if (payload.tool) setStreamTools(old => [...old, payload.tool!]);
        if (payload.text) setStreamText(old => old + payload.text!);
      }
      if (payload.tool || payload.text) {
        setRuns(old => old.map(r => {
          if (r.id !== payload.run) return r;
          const nextSummary = payload.text
            ? payload.text.split(/\r?\n/).map(s => s.trim()).filter(Boolean).pop() ?? r.liveSummary
            : payload.tool
              ? `正在调用：${payload.tool}`
              : r.liveSummary;
          return {
            ...r,
            toolCount: payload.tool ? (r.toolCount ?? 0) + 1 : r.toolCount,
            liveSummary: nextSummary,
          };
        }));
      }
    });
    const timer = setInterval(() => reload(x => x + 1), 15000);
    return () => {
      clearInterval(timer);
      void listener.then(off => off());
      void inboxListener.then(off => off());
      void streamListener.then(off => off());
    };
  }, []);

  useEffect(() => {
    let live = true;
    void Promise.all([
      command<Task[]>("list"),
      invoke<InboxSnapshot>("inbox_state"),
    ]).then(([list, box]) => {
      if (!live) return;
      const msgs = box.messages ?? [];
      setTasks(list);
      setFeedBox({
        messages: msgs,
        unread: box.unread ?? 0,
        waiting: box.waiting ?? 0,
      });

      if (pendingFeedOpen.current) {
        pendingFeedOpen.current = false;
        const firstActive = msgs.find(m => m.status === "waiting")
          ?? msgs.find(m => !m.read && m.status === "failed")
          ?? msgs.find(m => !m.read);
        if (firstActive) {
          setSelection({ kind: "message", id: firstActive.id });
          setExpandedRunId(firstActive.run);
          if (!firstActive.read) {
            void invoke<InboxSnapshot>("inbox_action", { action: "read", id: firstActive.id })
              .then(next => {
                if (live) {
                  setFeedBox({
                    messages: next.messages ?? [],
                    unread: next.unread ?? 0,
                    waiting: next.waiting ?? 0,
                  });
                }
              })
              .catch(() => {});
          }
          return;
        }
        setSelection({ kind: "feed" });
        setFeedFilter("all");
        return;
      }

      setSelection(cur => {
        if (cur?.kind === "feed") return cur;
        if (cur?.kind === "message") {
          if (msgs.some(m => m.id === cur.id)) return cur;
          return list[0] ? { kind: "task", id: list[0].id } : { kind: "feed" };
        }
        if (cur?.kind === "task") {
          return list.some(t => t.id === cur.id)
            ? cur
            : (list[0] ? { kind: "task", id: list[0].id } : { kind: "feed" });
        }
        return list[0] ? { kind: "task", id: list[0].id } : { kind: "feed" };
      });
    }).catch(e => { if (live) setError(String(e)); });
    return () => { live = false; };
  }, [refresh]);

  useEffect(() => {
    if (selectedTaskId === null) {
      setRuns([]);
      setHasMoreRuns(false);
      if (selection?.kind !== "message") setExpandedRunId(null);
      return;
    }
    const switchedTask = lastTaskRef.current !== selectedTaskId;
    if (switchedTask) {
      lastTaskRef.current = selectedTaskId;
      setRunFilter("all");
      setRunbookExpanded(false);
    }
    let live = true;
    void command<Run[]>("history", selectedTaskId, 0).then(list => {
      if (!live) return;
      setRuns(old => {
        if (!switchedTask && list.length >= 30 && old.length > list.length) {
          const tailId = list[list.length - 1].id;
          return [...list, ...old.filter(r => r.id < tailId)];
        }
        return list;
      });
      setHasMoreRuns(list.length >= 30);
      const activeLive = list.find(r => r.status === "running" || r.status === "waiting");
      if (switchedTask) {
        setExpandedRunId(activeLive?.id ?? (list[0]?.id ?? null));
      } else if (activeLive && expandedRunRef.current === null) {
        setExpandedRunId(activeLive.id);
      } else if (expandedRunRef.current !== null && !list.some(r => r.id === expandedRunRef.current) && list.length < 30) {
        setExpandedRunId(null);
        setDetail(undefined);
      }
    }).catch(e => { if (live) setError(String(e)); });
    return () => { live = false; };
  }, [selectedTaskId, refresh]);

  useEffect(() => {
    if (!expandedRunId) {
      setDetail(undefined);
      return;
    }
    let live = true;
    void command<Run>("detail", expandedRunId).then(data => {
      if (!live) return;
      setDetail(data);
      setStreamTools(data.tools ?? []);
      setStreamText(data.result ?? "");
    }).catch(() => {
      if (live) setDetail(undefined);
    });
    return () => { live = false; };
  }, [expandedRunId, refresh]);

  async function loadMoreRuns() {
    if (typeof selectedTaskId !== "number" || loadingMoreRuns || !runs.length) return;
    setLoadingMoreRuns(true);
    try {
      const oldest = runs[runs.length - 1].id;
      const more = await command<Run[]>("history", selectedTaskId, oldest);
      setRuns(old => {
        const seen = new Set(old.map(r => r.id));
        return [...old, ...more.filter(r => !seen.has(r.id))];
      });
      setHasMoreRuns(more.length >= 30);
    } catch (e) { setError(String(e)); }
    finally { setLoadingMoreRuns(false); }
  }

  async function feedAction(action: "read" | "unread" | "delete" | "clear-read", id?: number) {
    setBusy(true);
    setError("");
    try {
      const next = await invoke<InboxSnapshot>("inbox_action", { action, id: id ?? null });
      const nextMsgs = next.messages ?? [];
      setFeedBox({
        messages: nextMsgs,
        unread: next.unread ?? 0,
        waiting: next.waiting ?? 0,
      });
      if (action === "delete" && id === activeMessageId) {
        const nextActive = nextMsgs.find(m => m.status === "waiting" || !m.read);
        if (nextActive) {
          setSelection({ kind: "message", id: nextActive.id });
          setExpandedRunId(nextActive.run);
        } else {
          setSelection({ kind: "feed" });
          setExpandedRunId(null);
        }
      }
      if (action === "delete") {
        setDeletingFeedMsg(null);
      }
    } catch (e) { setError(String(e)); }
    finally { setBusy(false); }
  }

  function openMessage(msg: FeedMessage) {
    setError("");
    setNotice("");
    setSelection({ kind: "message", id: msg.id });
    setExpandedRunId(msg.run);
    if (!msg.read) void feedAction("read", msg.id);
  }

  function jumpToRun(runId: number) {
    setModalMode(null);
    setRunFilter("all");
    setExpandedRunId(runId);
    void command<Run>("detail", runId).then(data => {
      setDetail(data);
      setSelection({ kind: "task", id: data.task });
      setStreamTools(data.tools ?? []);
      setStreamText(data.result ?? "");
    }).catch(e => setError(String(e)));
  }

  async function act(action: string, id: number, input?: unknown) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await command<number | null>(action, id, input);
      if (action === "save") {
        setModalMode(null);
        if (typeof res === "number" && res > 0) setSelection({ kind: "task", id: res });
        setNotice("自动化规则已保存");
      }
      if (action === "delete") {
        setDeleting(null);
        setModalMode(null);
        setSelection(null);
        setNotice("已删除自动化规则");
      }
      if (action === "delete-run") {
        setDeletingRun(null);
        setRuns(old => old.filter(r => r.id !== id));
        if (expandedRunId === id) {
          setExpandedRunId(null);
          setDetail(undefined);
        }
      }
      if (action === "clear-history") {
        setClearingHistoryTask(null);
        setRuns(old => old.filter(r => r.finished == null));
        setHasMoreRuns(false);
        setExpandedRunId(null);
        setDetail(undefined);
      }
      if (action !== "delete-run" && action !== "clear-history") {
        reload(x => x + 1);
      }
    } catch (e) { setError(String(e)); }
    finally { setBusy(false); }
  }

  function personaAgent(persona?: string) {
    return agents.find(a => a.id === (persona || "general")) ?? agents[0];
  }

  function personaName(persona?: string) {
    return personaAgent(persona)?.name ?? "Mika";
  }

  const activeCount = tasks.filter(t => t.due !== null).length;
  const visibleTasks = tasks.filter(t => !filter || (filter === 1) === (t.due !== null));
  const isFeedArchiveView = selection?.kind === "feed";
  const selectedTask = selectedTaskId !== null ? tasks.find(t => t.id === selectedTaskId) ?? null : null;
  const feedMessages = feedBox.messages;
  const activeMessage = activeMessageId !== null ? feedMessages.find(m => m.id === activeMessageId) ?? null : null;
  const feedUnreadCount = feedMessages.filter(m => !m.read || m.status === "waiting").length;
  const feedReadCount = feedMessages.filter(m => m.read && m.status !== "waiting").length;
  const sidebarActiveFeed = [...feedMessages]
    .filter(m => m.status === "waiting" || !m.read || m.id === activeMessageId)
    .sort((a, b) => {
      const rank = (m: FeedMessage) => (m.status === "waiting" ? 0 : !m.read && m.status === "failed" ? 1 : !m.read ? 2 : 3);
      return rank(a) - rank(b) || b.at - a.at;
    });
  const SIDEBAR_FEED_LIMIT = 5;
  const sidebarFeedVisible = (() => {
    const top = sidebarActiveFeed.slice(0, SIDEBAR_FEED_LIMIT);
    if (activeMessage && !top.some(m => m.id === activeMessage.id)) {
      return [activeMessage, ...top.slice(0, SIDEBAR_FEED_LIMIT - 1)];
    }
    return top;
  })();
  const sidebarFeedOverflow = Math.max(0, sidebarActiveFeed.length - sidebarFeedVisible.length);

  const visibleFeed = feedMessages.filter(m => (feedFilter === "unread" ? (!m.read || m.status === "waiting") : true));
  const selectedAgent = selectedTask?.spec.kind === "ai" ? personaAgent(selectedTask.spec.persona) : undefined;
  const failedRunCount = runs.filter(r => r.status === "failed" || r.status === "interrupted").length;
  const finishedRunCount = runs.filter(r => r.finished != null).length;
  const liveRunCount = runs.filter(r => r.status === "running" || r.status === "waiting").length;
  const visibleRuns = runFilter === "failed"
    ? runs.filter(r => r.status === "failed" || r.status === "interrupted")
    : runs;
  const expandedDetail = detail && detail.id === expandedRunId ? detail : undefined;
  const expandedOutput = expandedDetail ? (expandedDetail.finished == null ? (streamText || expandedDetail.result) : expandedDetail.result) : "";
  const expandedTools = expandedDetail ? (expandedDetail.finished == null ? streamTools : (expandedDetail.tools ?? [])) : [];
  const expandedArtifacts = expandedDetail ? extractArtifactPaths(expandedOutput) : [];
  const activeMsgDetail = activeMessage && expandedDetail?.id === activeMessage.run ? expandedDetail : undefined;
  const activeMsgParentTask = activeMsgDetail ? tasks.find(t => t.id === activeMsgDetail.task) ?? null : null;
  const activeMsgStatus = activeMsgDetail?.status || activeMessage?.status || undefined;
  const activeMsgOutput = activeMessage ? (activeMsgDetail ? expandedOutput : activeMessage.text) : "";
  const activeMsgTools = activeMsgDetail ? expandedTools : [];
  const activeMsgArtifacts = activeMessage ? extractArtifactPaths(activeMsgOutput) : [];
  const runbookText = selectedTask
    ? (selectedTask.spec.kind === "cli" ? (queries[selectedTask.spec.content as keyof typeof queries] ?? selectedTask.spec.content) : selectedTask.spec.content)
    : "";
  const runbookLong = runbookText.length > 260 || runbookText.split("\n").length > 5;

  return <div className="mc-view">
    <div className={"mc-split" + (contextOpen ? "" : " sidebar-hidden")}>
      {/* Column 2: Autopilots Context Sidebar (Multica-style Active Inbox + Rules) */}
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
        <div className="mc-list-scroll">
          {/* Top Section: Active Feed (Multica Inbox style, capped at 5 rows) */}
          <div className="auto-feed-sec-head">
            <div className="auto-feed-sec-title">
              <span>最新动态</span>
              {feedBox.waiting > 0 ? (
                <span className="mc-pill warn">{feedBox.waiting}</span>
              ) : feedUnreadCount > 0 ? (
                <span className="mc-pill info">{feedUnreadCount}</span>
              ) : null}
            </div>
            <div className="auto-feed-sec-ops">
              {feedUnreadCount > 0 && (
                <button
                  type="button"
                  className="auto-mini-ic-btn"
                  title="全部标为已读"
                  aria-label="全部标为已读"
                  disabled={busy}
                  onClick={() => void feedAction("read")}>
                  <CheckAllIcon />
                </button>
              )}
              <button
                type="button"
                className={"auto-mini-ic-btn" + (isFeedArchiveView ? " is-active" : "")}
                title="查看全部动态"
                aria-label="查看全部动态"
                onClick={() => {
                  setSelection({ kind: "feed" });
                  setFeedFilter("all");
                  setError("");
                }}>
                <ArchiveListIcon />
              </button>
            </div>
          </div>

          {sidebarFeedVisible.length > 0 ? (
            <div className="auto-sidebar-feed">
              {sidebarFeedVisible.map(msg => {
                const isSelected = activeMessageId === msg.id;
                const dotCls = msg.status === "waiting"
                  ? "waiting"
                  : msg.status === "failed"
                    ? "error"
                    : msg.read
                      ? ""
                      : "unread";
                return <div
                  key={msg.id}
                  className={"auto-sfeed-row" + (isSelected ? " is-active" : "") + (msg.read ? " is-read" : "")}
                  onClick={() => openMessage(msg)}>
                  <span className={"mc-dot " + dotCls} />
                  <span className="auto-sfeed-title" title={msg.title}>{msg.title}</span>
                  <span className="auto-sfeed-time">{formatShortRelative(msg.at)}</span>
                  <span className="auto-sfeed-actions" onClick={e => e.stopPropagation()}>
                    {!msg.read && (
                      <button
                        type="button"
                        className="auto-mini-ic-btn"
                        title="标为已读"
                        aria-label="标为已读"
                        disabled={busy}
                        onClick={() => void feedAction("read", msg.id)}>
                        <CheckIcon />
                      </button>
                    )}
                    <button
                      type="button"
                      className="auto-mini-ic-btn danger"
                      title="删除动态"
                      aria-label="删除动态"
                      disabled={busy}
                      onClick={() => setDeletingFeedMsg(msg)}>
                      <TrashMiniIcon />
                    </button>
                  </span>
                </div>;
              })}
              {sidebarFeedOverflow > 0 && (
                <button
                  type="button"
                  className="auto-sfeed-more"
                  onClick={() => {
                    setSelection({ kind: "feed" });
                    setFeedFilter("unread");
                    setError("");
                  }}>
                  <span>还有 {sidebarFeedOverflow} 条未读 · 查看全部</span>
                </button>
              )}
            </div>
          ) : (
            <button
              type="button"
              className={"auto-sfeed-quiet" + (isFeedArchiveView ? " is-active" : "")}
              onClick={() => {
                setSelection({ kind: "feed" });
                setFeedFilter("all");
                setError("");
              }}>
              <span>暂无未读动态</span>
              {feedMessages.length > 0 && <small>全部 {feedMessages.length}</small>}
            </button>
          )}

          <hr className="auto-nav-sep" />
          <div className="mc-list-group">规则</div>
          <div className="auto-rule-filter">
            <div className="mc-seg" role="group" aria-label="筛选自动化">
              {filters.map((name, i) => <button type="button" key={name} aria-pressed={filter === i} onClick={() => setFilter(i)}>
                {name}<em>{[tasks.length, activeCount, tasks.length - activeCount][i]}</em>
              </button>)}
            </div>
          </div>

          {visibleTasks.map(t => {
            const running = t.status === "running" || t.status === "waiting";
            const dotCls = t.status === "waiting" ? "waiting" : t.status === "running" ? "running" : t.due ? "ready" : "";
            return <div
              key={t.id}
              className={"mc-row" + (selectedTaskId === t.id ? " is-active" : "")}
              onClick={() => { setSelection({ kind: "task", id: t.id }); setError(""); }}>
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
        {activeMessage ? <>
          {/* View A: Full-Screen Dynamic Detail Reader (Multica style) */}
          <div className="mc-topbar">
            <div className="mc-topbar-left">
              <span className={"mc-dot " + (
                activeMsgStatus === "waiting" ? "waiting"
                  : activeMsgStatus === "failed" ? "error"
                    : activeMsgStatus === "success" ? "ready"
                      : activeMessage.read ? "" : "unread"
              )} />
              <h2>{activeMessage.title}</h2>
              {activeMsgStatus && <span className="mc-pill" data-state={activeMsgStatus}>{statuses[activeMsgStatus]}</span>}
            </div>
            <div className="mc-topbar-right">
              {activeMsgParentTask && (
                <button type="button" className="mc-btn-secondary" onClick={() => jumpToRun(activeMessage.run)}>
                  查看规则
                </button>
              )}
              {activeMessage.read ? (
                <button type="button" className="mc-btn-ghost" disabled={busy}
                  onClick={() => void feedAction("unread", activeMessage.id)}>标为未读</button>
              ) : (
                <button type="button" className="mc-btn-ghost" disabled={busy}
                  onClick={() => void feedAction("read", activeMessage.id)}>标为已读</button>
              )}
              <button type="button" className="mc-btn-ghost danger" disabled={busy}
                onClick={() => setDeletingFeedMsg(activeMessage)}>删除</button>
            </div>
          </div>

          {error && !modalMode && <div className="mc-banner error" role="alert">{error}</div>}
          {notice && <div className="mc-banner info" role="status">{notice}</div>}

          <div className="mc-detail-pane">
            <div className="mc-detail-inner auto-reader">
              <div className="auto-reader-meta">
                {activeMsgParentTask?.spec.kind === "ai" && (
                  <span className="auto-executor-pill">
                    <AgentGlyph
                      id={personaAgent(activeMsgParentTask.spec.persona).id}
                      avatar={personaAgent(activeMsgParentTask.spec.persona).avatar}
                      size="sm"
                    />
                    <span>{personaName(activeMsgParentTask.spec.persona)}</span>
                  </span>
                )}
                <span className="auto-reader-meta-chip">
                  <ClockIcon />
                  <span>{stamp(Math.floor(activeMessage.at / 1000))}</span>
                </span>
                {activeMsgDetail && (
                  <span className={"auto-run-origin" + (activeMsgDetail.manual ? " is-manual" : "")}>
                    {activeMsgDetail.manual ? "手动触发" : "定时计划"}
                  </span>
                )}
                {activeMsgDetail && (
                  <span className="auto-reader-dur">耗时 {durationText(activeMsgDetail.started, activeMsgDetail.finished)}</span>
                )}
              </div>

              {activeMsgDetail?.approval && <div className="aApproval" role="alert">
                <div className="aApprovalHead"><strong>工具权限请求</strong><span>单次确认</span></div>
                <p className="aApprovalTitle">{activeMsgDetail.approval.title}</p>
                <pre className="mc-pre">{JSON.stringify({ input: activeMsgDetail.approval.input, locations: activeMsgDetail.approval.locations }, null, 2)}</pre>
                <div className="mc-detail-actions" style={{ justifyContent: "flex-end" }}>
                  <button type="button" className="mc-btn-secondary" disabled={busy}
                    onClick={() => void act("decide", activeMsgDetail.id, { id: activeMsgDetail.approval!.id, allow: false })}>拒绝</button>
                  <button type="button" className="mc-btn-primary" disabled={busy}
                    onClick={() => void act("decide", activeMsgDetail.id, { id: activeMsgDetail.approval!.id, allow: true })}>仅允许这次</button>
                </div>
              </div>}

              {activeMsgTools.length > 0 && <div className="aSteps">
                <div className="aStepsHead"><span>执行步骤</span><small>{activeMsgTools.length} 步</small></div>
                <ol className="aStepList">
                  {activeMsgTools.map((step, i) => <li key={`${i}-${step}`} className={activeMsgDetail?.finished == null && i === activeMsgTools.length - 1 ? "is-live" : undefined}>
                    <span className="aStepIdx">{i + 1}</span>
                    <span className="aStepText">{step}</span>
                  </li>)}
                </ol>
              </div>}

              {activeMsgArtifacts.length > 0 && <div className="aArtifacts">
                <span className="aArtifactsLabel">检测到的产物文件</span>
                <div className="aArtifactList">
                  {activeMsgArtifacts.map(path => <button type="button" key={path} className="mc-btn-secondary" title={path}
                    onClick={() => void openLocalArtifact(path).catch(e => setError(String(e)))}>
                    <FileIcon /><span>{basename(path)}</span>
                  </button>)}
                </div>
              </div>}

              {activeMsgStatus === "failed" ? (
                <div className="auto-reader-error">
                  <div className="auto-reader-error-head">
                    <AlertCircleIcon />
                    <strong>执行异常详情</strong>
                  </div>
                  <p>{activeMsgOutput || "（无错误详情）"}</p>
                  {activeMsgParentTask?.spec.kind === "cli" && activeMsgParentTask.spec.content !== "runtime" && (
                    <button
                      type="button"
                      className="mc-btn-secondary"
                      onClick={() => onNavigate(activeMsgParentTask.spec.content === "skills" ? "skills" : "about")}>
                      查看当前状态
                    </button>
                  )}
                </div>
              ) : (
                <article className="auto-reader-article">
                  <MarkdownView content={activeMsgOutput} />
                </article>
              )}
            </div>
          </div>
        </> : isFeedArchiveView ? <>
          {/* View B: Full Dynamic Archive List */}
          <div className="mc-topbar">
            <div className="mc-topbar-left">
              <ActivityIcon />
              <h2>全部动态</h2>
              <div className="mc-seg inline" role="tablist" aria-label="动态筛选">
                <button type="button" role="tab" aria-selected={feedFilter === "unread"} onClick={() => setFeedFilter("unread")}>
                  未读{feedUnreadCount > 0 && <em>{feedUnreadCount}</em>}
                </button>
                <button type="button" role="tab" aria-selected={feedFilter === "all"} onClick={() => setFeedFilter("all")}>
                  全部{feedMessages.length > 0 && <em>{feedMessages.length}</em>}
                </button>
              </div>
            </div>
            <div className="mc-topbar-right">
              {feedUnreadCount > 0 && <button type="button" className="mc-btn-secondary" disabled={busy}
                onClick={() => void feedAction("read")}>全部已读</button>}
              {feedReadCount > 0 && <button type="button" className="mc-btn-ghost danger" disabled={busy}
                onClick={() => void feedAction("clear-read")}>清空已读</button>}
            </div>
          </div>

          {error && !modalMode && <div className="mc-banner error" role="alert">{error}</div>}
          {notice && <div className="mc-banner info" role="status">{notice}</div>}

          <div className="mc-detail-pane">
            <div className="mc-detail-inner">
              {!visibleFeed.length ? <div className="auto-history-empty auto-feed-empty">
                <span>
                  {feedFilter === "unread" ? "当前没有未读的自动化动态" : "暂无自动化动态记录"}
                </span>
                {feedFilter !== "all" && feedMessages.length > 0 && (
                  <button type="button" className="mc-btn-secondary" onClick={() => setFeedFilter("all")}>
                    查看全部动态（{feedMessages.length}）
                  </button>
                )}
              </div> : <div className="auto-run-list">
                {visibleFeed.map(msg => {
                  const waiting = msg.status === "waiting";
                  const failed = msg.status === "failed";
                  const dotCls = waiting ? "waiting" : failed ? "error" : msg.read ? "" : "unread";

                  return <div key={msg.id} className={"auto-run-item" + (waiting ? " is-live" : "")}>
                    <button
                      type="button"
                      className="auto-run-row"
                      onClick={() => openMessage(msg)}>
                      <span className={"mc-dot " + dotCls} />
                      <span className={"auto-feed-title" + (msg.read ? " is-muted" : "")}>{msg.title}</span>
                      <span className="auto-run-preview">{msg.text.replace(/\s+/g, " ").trim()}</span>
                      <span className="auto-run-dur">{formatCompactTime(msg.at)}</span>
                      {msg.status && <span className="mc-pill" data-state={msg.status}>{statuses[msg.status]}</span>}
                    </button>
                  </div>;
                })}
              </div>}
            </div>
          </div>
        </> : <>
        {selectedTask && <div className="mc-topbar">
          <div className="mc-topbar-left">
            <h2>{selectedTask.spec.name}</h2>
            <span className="mc-pill">
              {selectedTask.spec.kind === "cli" ? "内置巡检" : selectedTask.spec.kind === "reminder" ? "提醒" : "AI 自动执行"}
            </span>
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
          {selectedTask ? <div className="mc-detail-inner auto-detail-stack">
            {/* Section 1: Runbook / Prompt */}
            <section className="auto-sec">
              <div className="auto-sec-head">
                <span className="auto-sec-title">
                  {selectedTask.spec.kind === "cli" ? "巡检项目" : selectedTask.spec.kind === "reminder" ? "提醒内容" : "运行指令"}
                </span>
                {selectedTask.spec.kind === "ai" && selectedAgent && <span className="auto-executor-pill">
                  <AgentGlyph id={selectedAgent.id} avatar={selectedAgent.avatar} size="sm" />
                  <span>{selectedAgent.name}</span>
                  {selectedAgent.model && <small>· {selectedAgent.model}</small>}
                </span>}
              </div>
              <div className="auto-card-box">
                <p className={"auto-runbook-text" + (runbookLong && !runbookExpanded ? " is-clamped" : "")}>{runbookText}</p>
                {runbookLong && <button type="button" className="mc-btn-ghost auto-expand-link"
                  onClick={() => setRunbookExpanded(v => !v)}>
                  {runbookExpanded ? "收起内容" : "展开完整指令"}
                </button>}
              </div>
            </section>

            {/* Section 2: Trigger Card (Multica style) */}
            <section className="auto-sec">
              <div className="auto-sec-head">
                <span className="auto-sec-title">触发器 <small>1</small></span>
              </div>
              <div className="auto-trigger-card">
                <div className="auto-trigger-left">
                  <span className="auto-trigger-ic"><ClockIcon /></span>
                  <div className="auto-trigger-info">
                    <div className="auto-trigger-main">
                      <strong>时间表</strong>
                      <span>{frequency(selectedTask.spec)}</span>
                    </div>
                    <small>
                      {selectedTask.spec.kind !== "reminder" ? `${policies[selectedTask.spec.notify]} · ` : ""}
                      {selectedTask.spec.catchUp ? "错过计划后补执行一次" : "错过计划时跳过"}
                    </small>
                  </div>
                </div>
                <div className="auto-trigger-right">
                  <span className={"auto-trigger-next" + (selectedTask.due ? "" : " is-paused")}>
                    {selectedTask.due ? `下次：${stamp(selectedTask.due)}` : "已暂停"}
                  </span>
                  <button
                    type="button"
                    className="mc-icon-btn"
                    title="编辑触发器与指令"
                    aria-label="编辑触发器与指令"
                    disabled={selectedTask.status === "running" || selectedTask.status === "waiting"}
                    onClick={() => { setError(""); setNotice(""); setModalMode(selectedTask); }}>
                    <EditIcon />
                  </button>
                  <button
                    type="button"
                    className="auto-switch"
                    disabled={busy}
                    role="switch"
                    aria-label={selectedTask.due ? "暂停该自动化" : "启用该自动化"}
                    aria-checked={!!selectedTask.due}
                    onClick={() => void act(selectedTask.due ? "pause" : "enable", selectedTask.id)}
                  />
                </div>
              </div>
            </section>

            {/* Section 3: Expandable Run History Timeline */}
            <section className="auto-sec">
              <div className="auto-sec-head">
                <div className="auto-sec-title-group">
                  <span className="auto-sec-title">运行历史 <small>{runs.length}</small></span>
                  {liveRunCount > 0 && <span className="mc-pill info"><span className="mc-dot running" />进行中 {liveRunCount}</span>}
                </div>
                <div className="auto-sec-title-group">
                  {runs.length > 0 && failedRunCount > 0 && <div className="mc-seg inline" role="group" aria-label="筛选运行历史">
                    <button type="button" aria-pressed={runFilter === "all"} onClick={() => setRunFilter("all")}>全部</button>
                    <button type="button" aria-pressed={runFilter === "failed"} onClick={() => setRunFilter("failed")}>
                      失败<em>{failedRunCount}</em>
                    </button>
                  </div>}
                  {finishedRunCount > 0 && <button type="button" className="mc-btn-ghost danger" disabled={busy}
                    onClick={() => setClearingHistoryTask(selectedTask)}>清空历史</button>}
                </div>
              </div>

              {runs.length === 0 ? <div className="auto-history-empty">
                <PlayIcon />
                <span>暂无运行记录。点击右上角「立即执行」手动触发。</span>
              </div> : !visibleRuns.length ? <div className="auto-history-empty">
                <span>当前筛选下没有匹配的运行记录</span>
              </div> : <div className="auto-run-list">
                {visibleRuns.map(r => {
                  const isOpen = expandedRunId === r.id;
                  const isLive = r.status === "running" || r.status === "waiting";
                  const dotCls = r.status === "waiting" ? "waiting" : r.status === "running" ? "running" : r.status === "success" ? "ready" : r.status === "failed" ? "error" : "";
                  const preview = (isLive && r.liveSummary)
                    ? r.liveSummary
                    : (r.summary || "").replace(/\s+/g, " ").trim() || (isLive ? "正在执行中…" : "（无输出摘要）");
                  const runDetail = isOpen ? expandedDetail : undefined;
                  const runOutput = isOpen ? expandedOutput : "";
                  const runTools = isOpen ? expandedTools : [];
                  const runArtifacts = isOpen ? expandedArtifacts : [];

                  return <div key={r.id} className={"auto-run-item" + (isOpen ? " is-open" : "") + (isLive ? " is-live" : "")}>
                    <button
                      type="button"
                      className="auto-run-row"
                      aria-expanded={isOpen}
                      onClick={() => setExpandedRunId(isOpen ? null : r.id)}>
                      <ChevronIcon open={isOpen} />
                      <span className={"mc-dot " + dotCls} />
                      <span className="auto-run-time">{stamp(r.started)}</span>
                      <span className={"auto-run-origin" + (r.manual ? " is-manual" : "")}>{r.manual ? "手动" : "定时"}</span>
                      <span className="auto-run-preview">{preview}</span>
                      {isLive && (r.toolCount ?? 0) > 0 && <span className="auto-run-steps-tag">{r.toolCount} 步</span>}
                      <span className="auto-run-dur">{durationText(r.started, r.finished)}</span>
                      <span className="mc-pill" data-state={r.status}>{statuses[r.status]}</span>
                    </button>

                    {isOpen && <div className="auto-run-expand">
                      {!runDetail ? <p className="auto-hint">正在加载执行详情…</p> : <>
                        <div className="auto-run-expand-meta">
                          <span>触发时间：{stamp(runDetail.started)}</span>
                          <span>方式：{runDetail.manual ? "手动触发" : "定时计划"}</span>
                          <span>耗时：{durationText(runDetail.started, runDetail.finished)}</span>
                          {runDetail.finished == null ? (
                            <button type="button" className="mc-btn-danger auto-inline-stop" disabled={busy}
                              onClick={() => void act("stop", runDetail.id)}>停止执行</button>
                          ) : (
                            <button type="button" className="mc-btn-ghost danger auto-inline-stop" disabled={busy}
                              onClick={() => setDeletingRun(runDetail)}>删除记录</button>
                          )}
                        </div>

                        {runTools.length > 0 && <div className="aSteps">
                          <div className="aStepsHead"><span>执行步骤</span><small>{runTools.length} 步</small></div>
                          <ol className="aStepList">
                            {runTools.map((step, i) => <li key={`${i}-${step}`} className={runDetail.finished == null && i === runTools.length - 1 ? "is-live" : undefined}>
                              <span className="aStepIdx">{i + 1}</span>
                              <span className="aStepText">{step}</span>
                            </li>)}
                          </ol>
                        </div>}

                        {runArtifacts.length > 0 && <div className="aArtifacts">
                          <span className="aArtifactsLabel">检测到的产物文件</span>
                          <div className="aArtifactList">
                            {runArtifacts.map(path => <button type="button" key={path} className="mc-btn-secondary" title={path}
                              onClick={() => void openLocalArtifact(path).catch(e => setError(String(e)))}>
                              <FileIcon /><span>{basename(path)}</span>
                            </button>)}
                          </div>
                        </div>}

                        {runDetail.approval ? <div className="aApproval" role="alert">
                          <div className="aApprovalHead"><strong>工具权限请求</strong><span>单次确认</span></div>
                          <p className="aApprovalTitle">{runDetail.approval.title}</p>
                          <pre className="mc-pre">{JSON.stringify({ input: runDetail.approval.input, locations: runDetail.approval.locations }, null, 2)}</pre>
                          <div className="mc-detail-actions" style={{ justifyContent: "flex-end" }}>
                            <button type="button" className="mc-btn-secondary" disabled={busy}
                              onClick={() => void act("decide", runDetail.id, { id: runDetail.approval!.id, allow: false })}>拒绝</button>
                            <button type="button" className="mc-btn-primary" disabled={busy}
                              onClick={() => void act("decide", runDetail.id, { id: runDetail.approval!.id, allow: true })}>仅允许这次</button>
                          </div>
                        </div> : <pre className={"mc-pre sans auto-run-pre" + (runDetail.status === "failed" ? " is-failed" : "")}>{runOutput || (runDetail.finished == null ? "正在执行中，输出会实时刷新…" : "（无输出内容）")}</pre>}

                        {selectedTask.spec.kind === "cli" && selectedTask.spec.content !== "runtime" && (
                          <button type="button" className="mc-btn-secondary" style={{ alignSelf: "flex-start" }}
                            onClick={() => onNavigate(selectedTask.spec.content === "skills" ? "skills" : "about")}>
                            查看当前状态
                          </button>
                        )}
                      </>}
                    </div>}
                  </div>;
                })}

                {hasMoreRuns && runFilter === "all" && <button type="button" className="auto-load-more" disabled={loadingMoreRuns}
                  onClick={() => void loadMoreRuns()}>
                  {loadingMoreRuns ? "加载中…" : "加载更早运行记录"}
                </button>}
              </div>}
            </section>
          </div> : <div className="mc-empty">
            <p>选择左侧自动化规则查看详情与运行历史</p>
            <button type="button" className="mc-btn-primary" onClick={() => { setError(""); setNotice(""); setModalMode("new"); }}>新建自动化</button>
          </div>}
        </div>
        </>}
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

    {deletingRun && <div className="confirm-backdrop" onClick={() => !busy && setDeletingRun(null)}>
      <div className="confirm-card" role="alertdialog" aria-modal="true" aria-labelledby="del-run-title" onClick={e => e.stopPropagation()}>
        <div className="confirm-head">
          <h2 id="del-run-title">要删除这条运行记录吗？</h2>
          <button type="button" className="confirm-close" disabled={busy} aria-label="关闭" onClick={() => setDeletingRun(null)}><CloseIcon /></button>
        </div>
        <p className="confirm-desc">{`将永久删除 ${stamp(deletingRun.started)} 的运行记录及关联动态，删除后无法恢复。`}</p>
        <div className="confirm-actions">
          <button type="button" className="confirm-cancel" disabled={busy} onClick={() => setDeletingRun(null)}>取消</button>
          <button type="button" className="confirm-delete" disabled={busy} onClick={() => void act("delete-run", deletingRun.id)}>删除</button>
        </div>
      </div>
    </div>}

    {deletingFeedMsg && <div className="confirm-backdrop" onClick={() => !busy && setDeletingFeedMsg(null)}>
      <div className="confirm-card" role="alertdialog" aria-modal="true" aria-labelledby="del-feed-title" onClick={e => e.stopPropagation()}>
        <div className="confirm-head">
          <h2 id="del-feed-title">要删除这条动态吗？</h2>
          <button type="button" className="confirm-close" disabled={busy} aria-label="关闭" onClick={() => setDeletingFeedMsg(null)}><CloseIcon /></button>
        </div>
        <p className="confirm-desc">{`将从最新动态中移除「${deletingFeedMsg.title}」，不影响规则的运行历史。`}</p>
        <div className="confirm-actions">
          <button type="button" className="confirm-cancel" disabled={busy} onClick={() => setDeletingFeedMsg(null)}>取消</button>
          <button type="button" className="confirm-delete" disabled={busy} onClick={() => void feedAction("delete", deletingFeedMsg.id)}>删除</button>
        </div>
      </div>
    </div>}

    {clearingHistoryTask && <div className="confirm-backdrop" onClick={() => !busy && setClearingHistoryTask(null)}>
      <div className="confirm-card" role="alertdialog" aria-modal="true" aria-labelledby="clear-hist-title" onClick={e => e.stopPropagation()}>
        <div className="confirm-head">
          <h2 id="clear-hist-title">要清空运行历史吗？</h2>
          <button type="button" className="confirm-close" disabled={busy} aria-label="关闭" onClick={() => setClearingHistoryTask(null)}><CloseIcon /></button>
        </div>
        <p className="confirm-desc">{`将删除「${clearingHistoryTask.spec.name}」全部已结束的运行记录及关联动态，不影响正在运行的任务。`}</p>
        <div className="confirm-actions">
          <button type="button" className="confirm-cancel" disabled={busy} onClick={() => setClearingHistoryTask(null)}>取消</button>
          <button type="button" className="confirm-delete" disabled={busy} onClick={() => void act("clear-history", clearingHistoryTask.id)}>清空历史</button>
        </div>
      </div>
    </div>}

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

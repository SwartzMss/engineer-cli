import { useEffect, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { type CharacterId } from "./characters";
import { basename, extractArtifactPaths, openLocalArtifact } from "./artifacts";

type Status = "running" | "waiting" | "success" | "failed" | "stopped" | "interrupted" | "skipped";
type Filter = "all" | "unread" | "pending";
type Message = {
  id: number;
  run: number;
  title: string;
  text: string;
  at: number;
  read: boolean;
  status?: Status | null;
  finished?: number | null;
};
type Snapshot = { messages: Message[] };
type Approval = { id: number; title: string; input?: unknown; locations?: unknown };
type RunDetail = {
  id: number;
  task: number;
  started: number;
  finished: number | null;
  status: Status;
  result: string;
  manual: boolean;
  name?: string;
  kind?: "reminder" | "ai" | "cli";
  content?: string;
  schedule?: string;
  approval?: Approval | null;
};

const statuses: Record<Status, string> = {
  running: "执行中",
  waiting: "待授权",
  success: "已完成",
  failed: "执行失败",
  stopped: "已停止",
  interrupted: "已中断",
  skipped: "已跳过",
};

function isPending(msg: Message) {
  return msg.status === "waiting" || (!msg.read && msg.status === "failed");
}

function formatExactTime(ms: number) {
  return new Date(ms).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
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

function GearIcon() {
  return <svg className="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="8" cy="8" r="2.2" />
    <path d="M8 2.2v1.3M8 12.5v1.3M3.9 3.9l.9.9M11.2 11.2l.9.9M2.2 8h1.3M12.5 8h1.3M3.9 12.1l.9-.9M11.2 4.8l.9-.9" />
  </svg>;
}
function DoubleCheckIcon() {
  return <svg className="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2.5 8.5L5.5 11.5L11 5" />
    <path d="M7.5 11.5L13.5 5" />
  </svg>;
}
function CheckIcon() {
  return <svg className="ic-sm" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3.5 8.5L6.5 11.5L12.5 4.5" />
  </svg>;
}
function TrashIcon() {
  return <svg className="ic-sm" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 4.5h10M6 4.5V3.2c0-.4.3-.7.7-.7h2.6c.4 0 .7.3.7.7v1.3M4.5 4.5l.6 8.3c0 .4.4.7.8.7h4.2c.4 0 .8-.3.8-.7l.6-8.3" />
  </svg>;
}
function BackIcon() {
  return <svg className="ic-md" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M10 3.5L5.5 8L10 12.5" />
  </svg>;
}
function UnreadRingIcon() {
  return <svg className="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="8" cy="8" r="3.5" />
  </svg>;
}
function SlidersIcon() {
  return <svg className="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 4.5h10M3 8h6M3 11.5h10" />
    <circle cx="11.5" cy="8" r="1.5" />
  </svg>;
}

export function Inbox({
  sidebarToggle,
  onNavigate,
}: {
  character: CharacterId;
  sidebarToggle?: ReactNode;
  onNavigate: (page: string) => void;
}) {
  const [box, setBox] = useState<Snapshot>();
  const [filter, setFilter] = useState<Filter>("unread");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailFallback, setDetailFallback] = useState(false);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const win = getCurrentWindow();
    function refresh() {
      void invoke<Snapshot>("inbox_state")
        .then(next => {
          setBox(next);
          setRevision(n => n + 1);
        })
        .catch(e => setError(String(e)));
    }
    const changed = win.listen("inbox-changed", refresh);
    void changed.then(refresh).catch(e => setError(String(e)));
    return () => { void changed.then(stop => stop()); };
  }, []);

  const selected = box?.messages.find(msg => msg.id === selectedId) ?? null;

  useEffect(() => {
    if (selectedId !== null && box && !selected) {
      setSelectedId(null);
      setDetail(null);
    }
  }, [box, selected, selectedId]);

  useEffect(() => {
    if (!selected) {
      setDetail(null);
      setDetailFallback(false);
      return;
    }
    let live = true;
    setLoadingDetail(true);
    setDetailFallback(false);
    void invoke<RunDetail>("automation_action", { action: "detail", id: selected.run })
      .then(data => {
        if (live) setDetail(data);
      })
      .catch(() => {
        if (live) {
          setDetail(null);
          setDetailFallback(true);
        }
      })
      .finally(() => {
        if (live) setLoadingDetail(false);
      });
    return () => { live = false; };
  }, [selected?.id, selected?.run, revision]);

  async function act(action: "read" | "unread" | "delete" | "clear-read", id?: number) {
    setSaving(true);
    setError("");
    try {
      setBox(await invoke<Snapshot>("inbox_action", { action, id: id ?? null }));
      if (action === "unread" || (action === "delete" && id === selectedId)) {
        setSelectedId(null);
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  }

  function openMessage(msg: Message) {
    setError("");
    setDetail(null);
    setSelectedId(msg.id);
    if (!msg.read) {
      void act("read", msg.id);
    }
  }

  async function runAction(action: "decide" | "stop", runId: number, input?: unknown) {
    setSaving(true);
    setError("");
    try {
      await invoke("automation_action", { action, id: runId, input });
      setRevision(n => n + 1);
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  }

  if (selected) {
    const status = detail?.status ?? selected.status ?? undefined;
    const duration = detail && detail.finished != null ? Math.max(0, detail.finished - detail.started) : null;
    const bodyText = detail ? (detail.result || (detail.finished == null ? "正在执行…" : selected.text)) : selected.text;
    const triggerLabel = detail
      ? detail.schedule === "once"
        ? "后台任务"
        : detail.manual
          ? "手动触发"
          : "定时计划"
      : "消息记录";
    const durationLabel = duration != null ? `${duration} 秒` : detail && detail.finished == null ? "进行中" : "—";
    const artifacts = extractArtifactPaths(bodyText);
    const approvalPayload = detail?.approval
      ? JSON.stringify({ input: detail.approval.input, locations: detail.approval.locations }, null, 2)
      : "";

    return <div className="inbox-shell">
      <div className="inbox-inner">
        <div className="view-header">
          <div className="view-header-left">
            {sidebarToggle}
            <button type="button" className="btn-back" onClick={() => setSelectedId(null)}>
              <BackIcon />
              <span>返回消息列表</span>
            </button>
          </div>
          {status && <span className="status-pill" data-state={status}>{statuses[status]}</span>}
        </div>

        <div className="inbox-detail-main">
          {error && <p className="inbox-error" role="alert">{error}</p>}
          <article className="detail-card">
            <div className="detail-head">
              <h1>{selected.title}</h1>
            </div>

            <dl className="detail-meta-grid">
              <div>
                <dt>触发时间</dt>
                <dd title={formatExactTime(selected.at)}>{formatCompactTime(selected.at)}</dd>
              </div>
              <div>
                <dt>触发方式</dt>
                <dd>{triggerLabel}</dd>
              </div>
              <div>
                <dt>执行耗时</dt>
                <dd className="mono">{durationLabel}</dd>
              </div>
            </dl>

            <div className="detail-content">
              {loadingDetail && !detail && <small className="detail-hint">正在加载完整内容…</small>}
              {artifacts.length > 0 && <div className="aArtifacts">
                <span className="aArtifactsLabel">检测到的产物文件</span>
                <div className="aArtifactList">
                  {artifacts.map(path => <button type="button" key={path} className="btn-secondary" title={path}
                    onClick={() => void openLocalArtifact(path).catch(e => setError(String(e)))}>
                    <span>打开 {basename(path)}</span>
                  </button>)}
                </div>
              </div>}
              <pre className="detail-body">{bodyText}</pre>
              {detailFallback && <small className="detail-hint">关联的执行记录已过期，当前显示消息摘要。</small>}
            </div>

            {detail?.approval && <section className="approval-box" aria-label="工具授权确认" role="alert">
              <div className="approval-head">
                <strong>工具权限请求</strong>
                <span>只读模式</span>
              </div>
              <p className="approval-title">{detail.approval.title}</p>
              <pre className="approval-code">{approvalPayload}</pre>
              <div className="approval-actions">
                <button type="button" className="btn-secondary" disabled={saving}
                  onClick={() => void runAction("decide", detail.id, { id: detail.approval!.id, allow: false })}>
                  拒绝
                </button>
                <button type="button" className="btn-primary" disabled={saving}
                  onClick={() => void runAction("decide", detail.id, { id: detail.approval!.id, allow: true })}>
                  仅允许这次
                </button>
              </div>
            </section>}
          </article>

          <footer className="detail-foot">
            <div className="foot-group">
              <button type="button" className="btn-muted" disabled={saving} onClick={() => void act("unread", selected.id)}>
                <UnreadRingIcon />
                <span>标为未读</span>
              </button>
              <button type="button" className="btn-muted-danger" disabled={saving} onClick={() => void act("delete", selected.id)}>
                <TrashIcon />
                <span>删除消息</span>
              </button>
              {detail && detail.finished == null && <button type="button" className="btn-danger" disabled={saving}
                onClick={() => void runAction("stop", detail.id)}>
                停止执行
              </button>}
              {detail?.kind === "cli" && detail.content && detail.content !== "runtime" && <button type="button" className="btn-muted"
                onClick={() => onNavigate(detail.content === "skills" ? "skills" : "about")}>
                查看当前状态
              </button>}
            </div>
            <button type="button" className="btn-tertiary"
              onClick={() => onNavigate("run-" + selected.run)}>
              <SlidersIcon />
              <span>查看任务详情</span>
            </button>
          </footer>
        </div>
      </div>
    </div>;
  }

  const allMessages = box?.messages ?? [];
  const unreadCount = allMessages.filter(msg => !msg.read).length;
  const readCount = allMessages.length - unreadCount;
  const pendingCount = allMessages.filter(isPending).length;
  const visible = allMessages.filter(msg => {
    if (filter === "unread") return !msg.read;
    if (filter === "pending") return isPending(msg);
    return true;
  });

  const emptyLabel = !box
    ? ""
    : allMessages.length === 0
      ? "暂无消息"
      : filter === "unread"
        ? "当前没有未读消息"
        : filter === "pending"
          ? "当前没有待处理消息"
          : "暂无消息";

  return <div className="inbox-shell">
    <div className="inbox-inner">
      <div className="view-header">
        <div className="view-header-left">
          {sidebarToggle}
          <h1>消息中心</h1>
        </div>
        <button type="button" className="btn-secondary" onClick={() => onNavigate("notifications")}>
          <GearIcon />
          <span>通知设置</span>
        </button>
      </div>

      <div className="filter-bar">
        <div className="tabs" role="tablist" aria-label="消息筛选">
          <button type="button" role="tab" aria-selected={filter === "unread"}
            onClick={() => setFilter("unread")}>
            未读{unreadCount > 0 ? ` ${unreadCount}` : ""}
          </button>
          <button type="button" role="tab" aria-selected={filter === "pending"}
            onClick={() => setFilter("pending")}>
            待处理{pendingCount > 0 ? ` ${pendingCount}` : ""}
          </button>
          <button type="button" role="tab" aria-selected={filter === "all"}
            onClick={() => setFilter("all")}>
            全部
          </button>
        </div>

        <div className="filter-actions">
          {filter === "all" && readCount > 0 && <button type="button" className="btn-muted-danger" disabled={saving}
            onClick={() => void act("clear-read")}>
            <TrashIcon />
            <span>清空已读</span>
          </button>}
          {unreadCount > 0 && <button type="button" className="btn-tertiary" disabled={saving}
            onClick={() => void act("read")}>
            <DoubleCheckIcon />
            <span>全部已读</span>
          </button>}
        </div>
      </div>

      <div className="inbox-list-main">
        {error && <p className="inbox-error" role="alert">{error}</p>}
        {!visible.length && emptyLabel ? <div className="inbox-empty-card" role="status">
          <p>{emptyLabel}</p>
          {filter !== "all" && allMessages.length > 0 && <button type="button" className="btn-tertiary"
            onClick={() => setFilter("all")}>
            查看全部消息
          </button>}
        </div> : <div className="feed">{visible.map(msg => {
          const waiting = msg.status === "waiting";
          const failed = msg.status === "failed";
          return <article
            key={msg.id}
            className={`msg-card ${msg.read ? "is-read" : "is-unread"}${waiting ? " is-waiting" : ""}`}
            onClick={() => openMessage(msg)}>
            <div className="msg-row">
              <div className="msg-left">
                <span className={msg.read ? "dot read" : "dot unread"} aria-label={msg.read ? "已读" : "未读"} />
                <h2 className="msg-title" title={msg.title}>{msg.title}</h2>
                {(waiting || failed) && <span className="status-pill" data-state={msg.status}>{statuses[msg.status!]}</span>}
              </div>
              <div className="msg-right">
                <time title={formatExactTime(msg.at)}>{formatCompactTime(msg.at)}</time>
                {msg.read ? <span className="read-tag">已读</span> : <button
                  type="button"
                  className="mark-read-btn"
                  title="标为已读"
                  aria-label={`将${msg.title}标为已读`}
                  disabled={saving}
                  onClick={e => {
                    e.stopPropagation();
                    void act("read", msg.id);
                  }}>
                  <CheckIcon />
                </button>}
                <button
                  type="button"
                  className="delete-msg-btn"
                  title="删除消息"
                  aria-label={`删除${msg.title}`}
                  disabled={saving}
                  onClick={e => {
                    e.stopPropagation();
                    void act("delete", msg.id);
                  }}>
                  <TrashIcon />
                </button>
              </div>
            </div>
            <p className="msg-preview">{msg.text}</p>
          </article>;
        })}</div>}
      </div>
    </div>
  </div>;
}

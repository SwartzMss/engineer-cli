import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { type CharacterId } from "./characters";
import { basename, extractArtifactPaths, openLocalArtifact } from "./artifacts";

type Status = "running" | "waiting" | "success" | "failed" | "stopped" | "interrupted" | "skipped";
type Filter = "unread" | "pending" | "all";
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
  tools?: string[];
  approval?: Approval | null;
};
type RunStreamEvent = { run: number; tool?: string; text?: string };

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

function formatDuration(seconds: number) {
  const sec = Math.max(0, Math.round(seconds));
  if (sec < 60) return `${sec} 秒`;
  const hours = Math.floor(sec / 3600);
  const min = Math.floor((sec % 3600) / 60);
  const rem = sec % 60;
  if (hours > 0) return min > 0 ? `${hours} 小时 ${min} 分钟` : `${hours} 小时`;
  return rem > 0 ? `${min} 分 ${rem} 秒` : `${min} 分钟`;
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

export function Inbox({
  contextOpen,
  onNavigate,
}: {
  character: CharacterId;
  contextOpen: boolean;
  onNavigate: (page: string) => void;
}) {
  const [box, setBox] = useState<Snapshot>();
  const [filter, setFilter] = useState<Filter>("unread");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [streamTools, setStreamTools] = useState<string[]>([]);
  const [streamText, setStreamText] = useState("");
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

  const allMessages = box?.messages ?? [];
  const unreadCount = allMessages.filter(msg => !msg.read).length;
  const readCount = allMessages.length - unreadCount;
  const pendingCount = allMessages.filter(isPending).length;
  const visible = allMessages.filter(msg => {
    if (filter === "unread") return !msg.read;
    if (filter === "pending") return isPending(msg);
    return true;
  });

  const selected = allMessages.find(msg => msg.id === selectedId) ?? null;

  useEffect(() => {
    if (selectedId === null && visible.length > 0) {
      setSelectedId(visible[0].id);
    } else if (selectedId !== null && box && !selected) {
      setSelectedId(visible[0]?.id ?? null);
      setDetail(null);
    }
  }, [box, selected, selectedId, visible]);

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
        if (live) {
          setDetail(data);
          setStreamTools(data.tools ?? []);
          setStreamText(data.result ?? "");
        }
      })
      .catch(() => {
        if (live) {
          setDetail(null);
          setStreamTools([]);
          setStreamText("");
          setDetailFallback(true);
        }
      })
      .finally(() => {
        if (live) setLoadingDetail(false);
      });
    return () => { live = false; };
  }, [selected?.id, selected?.run, revision]);

  useEffect(() => {
    if (!selected) return;
    const runId = selected.run;
    const listener = getCurrentWindow().listen<RunStreamEvent>("run-stream", ({ payload }) => {
      if (!payload || payload.run !== runId) return;
      if (payload.tool) setStreamTools(old => [...old, payload.tool!]);
      if (payload.text) setStreamText(old => old + payload.text!);
    });
    return () => { void listener.then(stop => stop()); };
  }, [selected?.run]);

  async function act(action: "read" | "unread" | "delete" | "clear-read", id?: number) {
    setSaving(true);
    setError("");
    try {
      setBox(await invoke<Snapshot>("inbox_action", { action, id: id ?? null }));
      if (action === "delete" && id === selectedId) setSelectedId(null);
    } catch (e) { setError(String(e)); }
    finally { setSaving(false); }
  }

  function openMessage(msg: Message) {
    setError("");
    setSelectedId(msg.id);
    if (!msg.read) void act("read", msg.id);
  }

  async function runAction(action: "decide" | "stop", runId: number, input?: unknown) {
    setSaving(true);
    setError("");
    try {
      await invoke("automation_action", { action, id: runId, input });
      setRevision(n => n + 1);
    } catch (e) { setError(String(e)); }
    finally { setSaving(false); }
  }

  const status = selected ? (detail?.status ?? selected.status ?? undefined) : undefined;
  const duration = detail && detail.finished != null ? Math.max(0, detail.finished - detail.started) : null;
  const liveResult = detail && detail.finished == null ? (streamText || detail.result) : detail?.result;
  const liveTools = detail && detail.finished == null ? streamTools : (detail?.tools ?? []);
  const bodyText = selected
    ? (detail ? (liveResult || (detail.finished == null ? "正在执行…" : selected.text)) : selected.text)
    : "";
  const durationLabel = duration != null ? formatDuration(duration) : detail && detail.finished == null ? "进行中" : "—";
  const artifacts = selected ? extractArtifactPaths(bodyText) : [];

  return <div className="mc-view">
    <div className={"mc-split" + (contextOpen ? "" : " sidebar-hidden")}>
      {/* Column 2: Inbox Context Sidebar */}
      {contextOpen && <div className="mc-list-pane">
        <div className="mc-pane-head">
          <h1>收件箱</h1>
          <div className="mc-pane-head-actions">
            {unreadCount > 0 && <button type="button" className="mc-btn-ghost" disabled={saving}
              onClick={() => void act("read")}>全部已读</button>}
            {filter === "all" && readCount > 0 && <button type="button" className="mc-btn-ghost danger" disabled={saving}
              onClick={() => void act("clear-read")}>清空已读</button>}
            <button type="button" className="mc-icon-btn" title="通知设置" aria-label="通知设置"
              onClick={() => onNavigate("notifications")}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
                <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
              </svg>
            </button>
          </div>
        </div>
        <div className="mc-list-tools">
          <div className="mc-seg" role="tablist" aria-label="消息筛选">
            <button type="button" role="tab" aria-selected={filter === "unread"} onClick={() => setFilter("unread")}>
              未读{unreadCount > 0 && <em>{unreadCount}</em>}
            </button>
            <button type="button" role="tab" aria-selected={filter === "pending"} onClick={() => setFilter("pending")}>
              待处理{pendingCount > 0 && <em>{pendingCount}</em>}
            </button>
            <button type="button" role="tab" aria-selected={filter === "all"} onClick={() => setFilter("all")}>
              全部{allMessages.length > 0 && <em>{allMessages.length}</em>}
            </button>
          </div>
        </div>
        <div className="mc-list-scroll">
          {!visible.length ? <div className="mc-empty">
            <p>{filter === "unread" ? "当前没有未读消息" : filter === "pending" ? "当前没有待处理消息" : "暂无消息"}</p>
            {filter !== "all" && allMessages.length > 0 && (
              <button type="button" className="mc-btn-secondary" onClick={() => setFilter("all")}>查看全部消息</button>
            )}
          </div> : visible.map(msg => {
            const waiting = msg.status === "waiting";
            const failed = msg.status === "failed";
            const dotCls = waiting ? "waiting" : failed ? "error" : msg.read ? "" : "unread";
            return <button
              type="button"
              key={msg.id}
              className={"mc-row" + (selectedId === msg.id ? " is-active" : "") + (msg.read ? " is-muted" : "")}
              onClick={() => openMessage(msg)}>
              <div className="mc-row-top">
                <div className="mc-row-title-wrap">
                  <span className={"mc-dot " + dotCls} />
                  <span className="mc-row-title">{msg.title}</span>
                </div>
                <span className="mc-row-meta">{formatCompactTime(msg.at)}</span>
              </div>
              <span className="mc-row-sub">{msg.text}</span>
            </button>;
          })}
        </div>
      </div>}

      {/* Column 3: Detail Canvas */}
      <div className="mc-canvas">
        {selected && <div className="mc-topbar">
          <div className="mc-topbar-left">
            <h2>{selected.title}</h2>
            {status && <span className="mc-pill" data-state={status}>{statuses[status]}</span>}
          </div>
          <div className="mc-topbar-right">
            {!selected.read ? (
              <button type="button" className="mc-btn-secondary" disabled={saving} onClick={() => void act("read", selected.id)}>标为已读</button>
            ) : (
              <button type="button" className="mc-btn-ghost" disabled={saving} onClick={() => void act("unread", selected.id)}>标为未读</button>
            )}
            <button type="button" className="mc-btn-ghost danger" disabled={saving} onClick={() => void act("delete", selected.id)}>删除</button>
          </div>
        </div>}

        {error && <div className="mc-banner error" role="alert">{error}</div>}

        <div className="mc-detail-pane">
          {selected ? <div className="mc-detail-inner">
            <dl className="mc-meta-grid">
              <div><dt>触发时间</dt><dd title={formatExactTime(selected.at)}>{formatExactTime(selected.at)}</dd></div>
              <div><dt>来源</dt><dd>{detail ? (detail.manual ? "手动触发" : "定时自动化") : "消息记录"}</dd></div>
              <div><dt>执行耗时</dt><dd>{durationLabel}</dd></div>
            </dl>

            {liveTools.length > 0 && <div className="aSteps">
              <div className="aStepsHead"><span>执行步骤</span><small>{liveTools.length} 步</small></div>
              <ol className="aStepList">
                {liveTools.map((step, i) => <li key={`${i}-${step}`} className={detail?.finished == null && i === liveTools.length - 1 ? "is-live" : undefined}>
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
                  <span>打开 {basename(path)}</span>
                </button>)}
              </div>
            </div>}

            {loadingDetail && !detail && <p style={{ fontSize: 12, color: "var(--on-surface-variant)", margin: 0 }}>正在加载完整内容…</p>}
            <pre className="mc-pre sans">{bodyText}</pre>
            {detailFallback && <p style={{ fontSize: 12, color: "var(--on-surface-variant)", margin: 0 }}>关联执行记录已过期，当前显示消息摘要。</p>}

            {detail?.approval && <div className="aApproval" role="alert">
              <div className="aApprovalHead"><strong>工具权限请求</strong><span>单次确认</span></div>
              <p className="aApprovalTitle">{detail.approval.title}</p>
              <pre className="mc-pre">{JSON.stringify({ input: detail.approval.input, locations: detail.approval.locations }, null, 2)}</pre>
              <div className="mc-detail-actions" style={{ justifyContent: "flex-end" }}>
                <button type="button" className="mc-btn-secondary" disabled={saving}
                  onClick={() => void runAction("decide", detail.id, { id: detail.approval!.id, allow: false })}>拒绝</button>
                <button type="button" className="mc-btn-primary" disabled={saving}
                  onClick={() => void runAction("decide", detail.id, { id: detail.approval!.id, allow: true })}>仅允许这次</button>
              </div>
            </div>}

            <div className="mc-detail-actions" style={{ justifyContent: "space-between", paddingTop: 6, borderTop: "1px solid var(--outline-variant)" }}>
              <div className="mc-detail-actions">
                {detail && detail.finished == null && <button type="button" className="mc-btn-danger" disabled={saving}
                  onClick={() => void runAction("stop", detail.id)}>停止执行</button>}
                {detail?.kind === "cli" && detail.content && detail.content !== "runtime" && (
                  <button type="button" className="mc-btn-secondary" onClick={() => onNavigate(detail.content === "skills" ? "skills" : "about")}>查看当前状态</button>
                )}
              </div>
              <button type="button" className="mc-btn-secondary" onClick={() => onNavigate("run-" + selected.run)}>
                打开对应自动化
              </button>
            </div>
          </div> : <div className="mc-empty">
            <p>选择左侧一条消息查看详情</p>
          </div>}
        </div>
      </div>
    </div>
  </div>;
}

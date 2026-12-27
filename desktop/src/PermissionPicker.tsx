import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

export type PermissionMode = "full" | "workspace" | "readonly";

export const PERMISSION_OPTIONS: {
  id: PermissionMode;
  label: string;
  hint: string;
}[] = [
  {
    id: "full",
    label: "完全自动 (Full)",
    hint: "自动执行命令并允许读写本机文件，不弹窗打断",
  },
  {
    id: "workspace",
    label: "工作区可写",
    hint: "工作区内自动读写，跨目录或高风险操作询问确认",
  },
  {
    id: "readonly",
    label: "只读审批",
    hint: "只读沙箱，每次执行敏感命令前单次弹窗确认",
  },
];

export function permissionLabel(mode: PermissionMode): string {
  return PERMISSION_OPTIONS.find(o => o.id === mode)?.label ?? "完全自动 (Full)";
}

export function permissionHint(mode: PermissionMode): string {
  return PERMISSION_OPTIONS.find(o => o.id === mode)?.hint ?? "";
}

function normalize(raw: unknown): PermissionMode {
  return raw === "workspace" || raw === "readonly" ? raw : "full";
}

export function usePermissionMode() {
  const [mode, setModeState] = useState<PermissionMode>("full");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    void invoke<{ permission?: string }>("preferences")
      .then(p => { if (live) setModeState(normalize(p.permission)); })
      .catch(() => {});
    const listener = getCurrentWindow().listen<string>("permission-changed", ({ payload }) => {
      if (live) setModeState(normalize(payload));
    });
    return () => {
      live = false;
      void listener.then(stop => stop());
    };
  }, []);

  async function setMode(next: PermissionMode) {
    if (saving || next === mode) return;
    setSaving(true);
    try {
      await invoke("configure", { key: "permission", value: next });
      setModeState(next);
    } finally {
      setSaving(false);
    }
  }

  return { mode, saving, setMode };
}

function ShieldIcon() {
  return <svg className="perm-ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M8 2.2 13 4.2v3.6c0 3.1-2.1 5.4-5 6.2-2.9-.8-5-3.1-5-6.2V4.2L8 2.2Z" />
  </svg>;
}

function CheckIcon() {
  return <svg className="perm-check" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3.5 8.5 6.5 11.5 12.5 4.5" />
  </svg>;
}

export function PermissionButton({
  direction = "up",
  disabled,
}: {
  direction?: "up" | "down";
  disabled?: boolean;
}) {
  const { mode, saving, setMode } = usePermissionMode();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function dismiss(e: Event) {
      if (e.type === "keydown" && (e as KeyboardEvent).key !== "Escape") return;
      if (e.type === "pointerdown" && wrapRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    }
    window.addEventListener("pointerdown", dismiss);
    window.addEventListener("keydown", dismiss);
    return () => {
      window.removeEventListener("pointerdown", dismiss);
      window.removeEventListener("keydown", dismiss);
    };
  }, [open]);

  const shortLabel = mode === "full" ? "Full 自动" : mode === "workspace" ? "工作区可写" : "只读审批";

  return <div ref={wrapRef} className="perm-wrap">
    <button
      type="button"
      className={"perm-trigger is-" + mode}
      disabled={disabled || saving}
      aria-haspopup="menu"
      aria-expanded={open}
      title={`当前执行权限：${permissionLabel(mode)}（点击切换）`}
      onClick={() => setOpen(v => !v)}>
      <ShieldIcon />
      <span>{shortLabel}</span>
    </button>
    {open && <div className={"perm-menu dir-" + direction} role="menu" aria-label="切换执行权限">
      {PERMISSION_OPTIONS.map(opt => <button
        type="button"
        key={opt.id}
        role="menuitemradio"
        aria-checked={mode === opt.id}
        className={"perm-opt" + (mode === opt.id ? " is-active" : "")}
        onClick={() => {
          setOpen(false);
          void setMode(opt.id);
        }}>
        <div className="perm-opt-body">
          <strong>{opt.label}</strong>
          <span>{opt.hint}</span>
        </div>
        {mode === opt.id && <CheckIcon />}
      </button>)}
    </div>}
  </div>;
}

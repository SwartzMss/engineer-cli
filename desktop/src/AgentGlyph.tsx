import type { AgentAvatar } from "./agentsStore";

export function AgentGlyph({
  id,
  avatar,
  size = "md",
}: {
  id: string;
  avatar: AgentAvatar;
  size?: "sm" | "md";
}) {
  const glyph = id === "code-reviewer"
    ? <path d="M6.5 6.5 3 10l3.5 3.5M13.5 6.5 17 10l-3.5 3.5M11.2 4.5l-2.4 11" />
    : id === "ppt-designer"
      ? <><rect x="2.5" y="3.5" width="15" height="10.5" rx="2" /><path d="M10 14v3M6.5 17h7M6 7.5h4.5M6 10.5h8" /></>
      : id === "dev-wrapped"
        ? <path d="M3.5 16.5h13M5.5 13V9.5M10 13V6M14.5 13V4.5" />
        : id === "general"
          ? <>
            <path d="M4.2 8.4 5.4 4.2l2.9 2.2h3.4l2.9-2.2 1.2 4.2v4.1a3.3 3.3 0 0 1-3.3 3.3H7.5a3.3 3.3 0 0 1-3.3-3.3V8.4Z" />
            <path d="M7.9 10.8h.01M12.1 10.8h.01M9 13c.6.5 1.4.5 2 0" />
          </>
          : <path d="M10 2.8 11.8 7.8 17 10l-5.2 2.2L10 17.2l-1.8-5L3 10l5.2-2.2L10 2.8Z" />;
  return <span className={"ag-avatar tone-" + avatar + (size === "sm" ? " sm" : "")} aria-hidden="true">
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
      {glyph}
    </svg>
  </span>;
}

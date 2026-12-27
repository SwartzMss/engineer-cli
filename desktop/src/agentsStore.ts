import { invoke } from "@tauri-apps/api/core";

export type AgentTone = "teal" | "indigo" | "violet" | "amber" | "emerald" | "rose";
export type AgentAvatar = string;
export type AgentPermission = "inherit" | "full" | "workspace" | "readonly";

export const AGENT_TONES: { id: AgentTone; label: string }[] = [
  { id: "teal", label: "青绿" },
  { id: "indigo", label: "靛蓝" },
  { id: "violet", label: "紫罗兰" },
  { id: "amber", label: "暖琥珀" },
  { id: "emerald", label: "翠绿" },
  { id: "rose", label: "珊瑚粉" },
];

export function parseAgentAvatar(raw?: string): { tone: AgentTone; icon: string } {
  const val = (raw || "teal").trim();
  const idx = val.indexOf(":");
  const rawTone = idx >= 0 ? val.slice(0, idx) : val;
  const tone: AgentTone = AGENT_TONES.some(t => t.id === rawTone) ? (rawTone as AgentTone) : "teal";
  const icon = idx >= 0 ? val.slice(idx + 1).trim() : "";
  return { tone, icon };
}

export function formatAgentAvatar(tone: AgentTone, icon: string): AgentAvatar {
  const clean = icon.trim();
  return clean ? `${tone}:${clean}` : tone;
}

export type AgentProfile = {
  id: string;
  name: string;
  role: string;
  avatar: AgentAvatar;
  description: string;
  instructions: string;
  skills: string[];
  docs: string[];
  permission: AgentPermission;
  model?: string;
  needsRepo: boolean;
  builtin: boolean;
  updated: number;
};

export type TraeModel = {
  id: string;
  name: string;
  provider: string;
  description: string;
  contextWindow?: number | null;
};

export type TraeModelsPayload = {
  defaultModel: string;
  models: TraeModel[];
};

export function listTraeModels(): Promise<TraeModelsPayload> {
  return invoke<TraeModelsPayload>("trae_models");
}

export type KnowledgeDoc = {
  id: string;
  title: string;
  category: string;
  content: string;
  updated: number;
};

export type ActiveChatRun = {
  runKey: string;
  conversation: number | null;
  persona: string;
  repo: string;
  title: string;
  question: string;
  started: number;
  tools: string[];
  partial: string;
  approval?: { id: number; title: string; input?: unknown; locations?: unknown } | null;
};

export const AGENT_PERMISSIONS: { id: AgentPermission; label: string }[] = [
  { id: "inherit", label: "跟随全局" },
  { id: "full", label: "Full 自动" },
  { id: "workspace", label: "工作区可写" },
  { id: "readonly", label: "只读审批" },
];

export function agentPermissionLabel(p: AgentPermission): string {
  return AGENT_PERMISSIONS.find(x => x.id === p)?.label ?? "跟随全局";
}

export function listAgents(): Promise<AgentProfile[]> {
  return invoke<AgentProfile[]>("agents_action", { action: "list" });
}

export function saveAgent(input: {
  id?: string;
  name: string;
  role: string;
  avatar: AgentAvatar;
  description: string;
  instructions: string;
  skills: string[];
  docs: string[];
  permission: AgentPermission;
  model?: string;
  needsRepo: boolean;
}): Promise<AgentProfile> {
  return invoke<AgentProfile>("agents_action", { action: "save", input });
}

export function deleteAgent(id: string): Promise<AgentProfile[]> {
  return invoke<AgentProfile[]>("agents_action", { action: "delete", input: { id } });
}

export function resetAgent(id: string): Promise<AgentProfile> {
  return invoke<AgentProfile>("agents_action", { action: "reset", input: { id } });
}

export function listKnowledgeDocs(): Promise<KnowledgeDoc[]> {
  return invoke<KnowledgeDoc[]>("knowledge_action", { action: "list" });
}

export function saveKnowledgeDoc(input: {
  id?: string;
  title: string;
  category: string;
  content: string;
}): Promise<KnowledgeDoc> {
  return invoke<KnowledgeDoc>("knowledge_action", { action: "save", input });
}

export function deleteKnowledgeDoc(id: string): Promise<KnowledgeDoc[]> {
  return invoke<KnowledgeDoc[]>("knowledge_action", { action: "delete", input: { id } });
}

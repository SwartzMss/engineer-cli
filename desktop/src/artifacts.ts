import { invoke } from "@tauri-apps/api/core";

const ARTIFACT_RE = /(?:[A-Za-z]:\\|\/)[^\r\n"'`<>|*?\u4e00-\u9fff]+?\.(?:pptx|html|htm|md|svg|png|pdf|json|txt)(?=$|[\s"'`),;\]}，。；：！？])/gi;

export function extractArtifactPaths(text: string): string[] {
  if (!text) return [];
  const matches = text.match(ARTIFACT_RE);
  if (!matches) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of matches) {
    const cleaned = raw.trim().replace(/[.,;:]+$/, "");
    if (!cleaned || seen.has(cleaned.toLowerCase())) continue;
    seen.add(cleaned.toLowerCase());
    result.push(cleaned);
    if (result.length >= 6) break;
  }
  return result;
}

export function basename(filePath: string): string {
  const parts = filePath.split(/[\\/]/);
  return parts[parts.length - 1] || filePath;
}

export function openLocalArtifact(path: string): Promise<void> {
  return invoke("open_local_artifact", { path });
}

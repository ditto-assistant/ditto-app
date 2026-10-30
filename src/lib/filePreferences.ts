import type { AgentArtifact } from "@/api/agentArtifacts"

export type FileLayout = "list" | "grid"
type PreferenceStorage = Pick<Storage, "getItem" | "setItem">
export interface FilePreferences {
  layout: FileLayout
  starred: string[]
}

export function filePreferenceKey(userId: string, kgID: string): string {
  return `ditto.v2.file-preferences.v1:${encodeURIComponent(userId)}:${encodeURIComponent(kgID || "main")}`
}

export function fileIdentity(
  artifact: Pick<AgentArtifact, "id" | "agentId">
): string {
  return JSON.stringify([artifact.agentId.trim() || "main", artifact.id])
}

export function fileFolder(artifact: Pick<AgentArtifact, "path">): string {
  const parts = artifact.path.replaceAll("\\", "/").split("/").filter(Boolean)
  return parts.slice(0, -1).join("/")
}

export function readFilePreferences(
  userId: string,
  kgID: string,
  storage: PreferenceStorage | null = typeof localStorage === "undefined"
    ? null
    : localStorage
): FilePreferences {
  const empty: FilePreferences = { layout: "list", starred: [] }
  if (!userId || !storage) return empty
  try {
    const raw: unknown = JSON.parse(
      storage.getItem(filePreferenceKey(userId, kgID)) || "null"
    )
    if (!raw || typeof raw !== "object") return empty
    const data = raw as Partial<FilePreferences>
    return {
      layout: data.layout === "grid" ? "grid" : "list",
      starred: Array.isArray(data.starred)
        ? [
            ...new Set(
              data.starred.filter(
                (key): key is string => typeof key === "string"
              )
            ),
          ]
        : [],
    }
  } catch {
    return empty
  }
}

export function writeFilePreferences(
  userId: string,
  kgID: string,
  preferences: FilePreferences,
  storage: PreferenceStorage | null = typeof localStorage === "undefined"
    ? null
    : localStorage
): boolean {
  if (!userId || !storage) return false
  try {
    storage.setItem(
      filePreferenceKey(userId, kgID),
      JSON.stringify(preferences)
    )
    return true
  } catch {
    return false
  }
}

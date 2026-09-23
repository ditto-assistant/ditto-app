import type { AgentArtifact } from "@/api/agentArtifacts"

export type V2FileLayout = "list" | "grid"
type PreferenceStorage = Pick<Storage, "getItem" | "setItem">
export interface V2FilePreferences {
  layout: V2FileLayout
  starred: string[]
}

export function v2FilePreferenceKey(userId: string, kgID: string): string {
  return `ditto.v2.file-preferences.v1:${encodeURIComponent(userId)}:${encodeURIComponent(kgID || "main")}`
}

export function v2FileIdentity(
  artifact: Pick<AgentArtifact, "id" | "agentId">
): string {
  return JSON.stringify([artifact.agentId.trim() || "main", artifact.id])
}

export function v2FileFolder(artifact: Pick<AgentArtifact, "path">): string {
  const parts = artifact.path.replaceAll("\\", "/").split("/").filter(Boolean)
  return parts.slice(0, -1).join("/")
}

export function readV2FilePreferences(
  userId: string,
  kgID: string,
  storage: PreferenceStorage | null = typeof localStorage === "undefined"
    ? null
    : localStorage
): V2FilePreferences {
  const empty: V2FilePreferences = { layout: "list", starred: [] }
  if (!userId || !storage) return empty
  try {
    const raw: unknown = JSON.parse(
      storage.getItem(v2FilePreferenceKey(userId, kgID)) || "null"
    )
    if (!raw || typeof raw !== "object") return empty
    const data = raw as Partial<V2FilePreferences>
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

export function writeV2FilePreferences(
  userId: string,
  kgID: string,
  preferences: V2FilePreferences,
  storage: PreferenceStorage | null = typeof localStorage === "undefined"
    ? null
    : localStorage
): boolean {
  if (!userId || !storage) return false
  try {
    storage.setItem(
      v2FilePreferenceKey(userId, kgID),
      JSON.stringify(preferences)
    )
    return true
  } catch {
    return false
  }
}

import type { AgentArtifact } from "@/api/agentArtifacts"

export const V2_RECENT_FILES_LIMIT = 40

const V2_RECENT_FILES_STORAGE_PREFIX = "ditto.v2.file-recents.v1"

export interface V2RecentFileEntry {
  agentId: string
  artifactId: string
  accessedAt: number
}

type RecentFileStorage = Pick<Storage, "getItem" | "setItem">

function normalizeScopePart(value: string, fallback: string): string {
  return encodeURIComponent(value.trim() || fallback)
}

export function v2RecentFilesStorageKey(userId: string, kgID: string): string {
  return `${V2_RECENT_FILES_STORAGE_PREFIX}:${normalizeScopePart(
    userId,
    "anonymous"
  )}:${normalizeScopePart(kgID, "main")}`
}

export function v2RecentFileKey(
  artifact: Pick<AgentArtifact, "agentId" | "id">
): string {
  return `${artifact.agentId.trim() || "main"}:${artifact.id}`
}

function browserStorage(): RecentFileStorage | null {
  return typeof localStorage === "undefined" ? null : localStorage
}

function isRecentFileEntry(value: unknown): value is V2RecentFileEntry {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const entry = value as Partial<V2RecentFileEntry>
  return (
    typeof entry.agentId === "string" &&
    !!entry.agentId.trim() &&
    typeof entry.artifactId === "string" &&
    !!entry.artifactId.trim() &&
    typeof entry.accessedAt === "number" &&
    Number.isFinite(entry.accessedAt) &&
    entry.accessedAt > 0
  )
}

export function readV2RecentFiles(
  userId: string,
  kgID: string,
  storage: RecentFileStorage | null = browserStorage()
): V2RecentFileEntry[] {
  if (!storage || !userId.trim()) return []

  try {
    const stored = storage.getItem(v2RecentFilesStorageKey(userId, kgID))
    if (!stored) return []
    const parsed: unknown = JSON.parse(stored)
    if (!Array.isArray(parsed)) return []

    const seen = new Set<string>()
    const entries: V2RecentFileEntry[] = []
    for (const value of parsed) {
      if (!isRecentFileEntry(value)) continue
      const entry = {
        agentId: value.agentId.trim(),
        artifactId: value.artifactId.trim(),
        accessedAt: value.accessedAt,
      }
      const key = `${entry.agentId}:${entry.artifactId}`
      if (seen.has(key)) continue
      seen.add(key)
      entries.push(entry)
      if (entries.length === V2_RECENT_FILES_LIMIT) break
    }
    return entries
  } catch (error) {
    console.warn("Failed to read V2 recent files:", error)
    return []
  }
}

export function recordV2RecentFile(
  userId: string,
  kgID: string,
  artifact: Pick<AgentArtifact, "agentId" | "id">,
  accessedAt = Date.now(),
  storage: RecentFileStorage | null = browserStorage()
): V2RecentFileEntry[] {
  if (!storage || !userId.trim() || !artifact.id.trim()) return []

  const entry: V2RecentFileEntry = {
    agentId: artifact.agentId.trim() || "main",
    artifactId: artifact.id.trim(),
    accessedAt,
  }
  const key = `${entry.agentId}:${entry.artifactId}`
  const entries = [
    entry,
    ...readV2RecentFiles(userId, kgID, storage).filter(
      (item) => `${item.agentId}:${item.artifactId}` !== key
    ),
  ].slice(0, V2_RECENT_FILES_LIMIT)

  try {
    storage.setItem(
      v2RecentFilesStorageKey(userId, kgID),
      JSON.stringify(entries)
    )
  } catch (error) {
    console.warn("Failed to write V2 recent files:", error)
  }
  return entries
}

export function v2RecentFileAccessedAt(
  artifact: Pick<AgentArtifact, "agentId" | "id">,
  entries: readonly V2RecentFileEntry[]
): number {
  const key = v2RecentFileKey(artifact)
  return (
    entries.find((entry) => `${entry.agentId}:${entry.artifactId}` === key)
      ?.accessedAt ?? 0
  )
}

export function v2SortRecentArtifacts(
  artifacts: AgentArtifact[],
  entries: readonly V2RecentFileEntry[]
): AgentArtifact[] {
  const order = new Map(
    entries.map((entry, index) => [
      `${entry.agentId}:${entry.artifactId}`,
      index,
    ])
  )
  return [...artifacts].sort(
    (left, right) =>
      (order.get(v2RecentFileKey(left)) ?? Number.MAX_SAFE_INTEGER) -
      (order.get(v2RecentFileKey(right)) ?? Number.MAX_SAFE_INTEGER)
  )
}

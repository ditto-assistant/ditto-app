import type { AgentArtifact } from "@/api/agentArtifacts"

export const RECENT_FILES_LIMIT = 40

const RECENT_FILES_STORAGE_PREFIX = "ditto.v2.file-recents.v1"

export interface RecentFileEntry {
  agentId: string
  artifactId: string
  accessedAt: number
}

type RecentFileStorage = Pick<Storage, "getItem" | "setItem">

function normalizeScopePart(value: string, fallback: string): string {
  return encodeURIComponent(value.trim() || fallback)
}

export function recentFilesStorageKey(userId: string, kgID: string): string {
  return `${RECENT_FILES_STORAGE_PREFIX}:${normalizeScopePart(
    userId,
    "anonymous"
  )}:${normalizeScopePart(kgID, "main")}`
}

export function recentFileKey(
  artifact: Pick<AgentArtifact, "agentId" | "id">
): string {
  return `${artifact.agentId.trim() || "main"}:${artifact.id}`
}

function browserStorage(): RecentFileStorage | null {
  return typeof localStorage === "undefined" ? null : localStorage
}

function isRecentFileEntry(value: unknown): value is RecentFileEntry {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const entry = value as Partial<RecentFileEntry>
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

function writeRecentFiles(
  userId: string,
  kgID: string,
  entries: RecentFileEntry[],
  storage: RecentFileStorage
): void {
  try {
    storage.setItem(
      recentFilesStorageKey(userId, kgID),
      JSON.stringify(entries)
    )
  } catch (error) {
    console.warn("Failed to write V2 recent files:", error)
  }
}

export function readRecentFiles(
  userId: string,
  kgID: string,
  storage: RecentFileStorage | null = browserStorage()
): RecentFileEntry[] {
  if (!storage || !userId.trim()) return []

  try {
    const stored = storage.getItem(recentFilesStorageKey(userId, kgID))
    if (!stored) return []
    const parsed: unknown = JSON.parse(stored)
    if (!Array.isArray(parsed)) return []

    const seen = new Set<string>()
    const entries: RecentFileEntry[] = []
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
      if (entries.length === RECENT_FILES_LIMIT) break
    }
    return entries
  } catch (error) {
    console.warn("Failed to read V2 recent files:", error)
    return []
  }
}

/**
 * Drops entries until the list fits. `listed` holds the keys of every file the
 * Library shows, and only when it was read to its end without a filter. A file
 * missing from it is probably deleted, so its entry makes room first. Missing
 * is not proof (the Library leaves out some files, such as those in a
 * repository archive), so those entries stay while there is room.
 */
function fitRecentFiles(
  entries: RecentFileEntry[],
  listed: ReadonlySet<string> | null
): RecentFileEntry[] {
  let excess = entries.length - RECENT_FILES_LIMIT
  if (excess <= 0) return entries
  const unlisted = new Set<RecentFileEntry>()
  if (listed) {
    // The first entry is the file being opened; it always stays.
    for (let index = entries.length - 1; index > 0 && excess > 0; index -= 1) {
      const entry = entries[index]
      if (listed.has(`${entry.agentId}:${entry.artifactId}`)) continue
      unlisted.add(entry)
      excess -= 1
    }
  }
  return entries
    .filter((entry) => !unlisted.has(entry))
    .slice(0, RECENT_FILES_LIMIT)
}

export function recordRecentFile(
  userId: string,
  kgID: string,
  artifact: Pick<AgentArtifact, "agentId" | "id">,
  accessedAt = Date.now(),
  storage: RecentFileStorage | null = browserStorage(),
  listed: ReadonlySet<string> | null = null
): RecentFileEntry[] {
  if (!storage || !userId.trim() || !artifact.id.trim()) return []

  const entry: RecentFileEntry = {
    agentId: artifact.agentId.trim() || "main",
    artifactId: artifact.id.trim(),
    accessedAt,
  }
  const key = `${entry.agentId}:${entry.artifactId}`
  const entries = fitRecentFiles(
    [
      entry,
      ...readRecentFiles(userId, kgID, storage).filter(
        (item) => `${item.agentId}:${item.artifactId}` !== key
      ),
    ],
    listed
  )
  writeRecentFiles(userId, kgID, entries, storage)
  return entries
}

/** A deleted file gives its place back to files that still exist. */
export function forgetRecentFile(
  userId: string,
  kgID: string,
  artifact: Pick<AgentArtifact, "agentId" | "id">,
  storage: RecentFileStorage | null = browserStorage()
): void {
  if (!storage || !userId.trim()) return
  const key = recentFileKey(artifact)
  const entries = readRecentFiles(userId, kgID, storage)
  const kept = entries.filter(
    (entry) => `${entry.agentId}:${entry.artifactId}` !== key
  )
  if (kept.length < entries.length)
    writeRecentFiles(userId, kgID, kept, storage)
}

export function recentFileAccessedAt(
  artifact: Pick<AgentArtifact, "agentId" | "id">,
  entries: readonly RecentFileEntry[]
): number {
  const key = recentFileKey(artifact)
  return (
    entries.find((entry) => `${entry.agentId}:${entry.artifactId}` === key)
      ?.accessedAt ?? 0
  )
}

export function sortRecentArtifacts(
  artifacts: AgentArtifact[],
  entries: readonly RecentFileEntry[]
): AgentArtifact[] {
  const order = new Map(
    entries.map((entry, index) => [
      `${entry.agentId}:${entry.artifactId}`,
      index,
    ])
  )
  return [...artifacts].sort(
    (left, right) =>
      (order.get(recentFileKey(left)) ?? Number.MAX_SAFE_INTEGER) -
      (order.get(recentFileKey(right)) ?? Number.MAX_SAFE_INTEGER)
  )
}

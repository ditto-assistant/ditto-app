import type { InfiniteData } from "@tanstack/solid-query"
import { getAPIBaseURL } from "@/firebaseConfig"
import { type Memory, MemorySchema } from "@/api/memories"

export interface MainFeedSnapshotPage {
  items: Memory[]
  nextCursor: string
}

export interface MainFeedSnapshot {
  data: InfiniteData<MainFeedSnapshotPage>
  savedAt: number
}

interface StoredMainFeedSnapshot {
  version: 1
  savedAt: number
  nextCursor: string
  items: Memory[]
}

const SNAPSHOT_KEY_PREFIX = "ditto:main-feed:v1:"
const MAX_SNAPSHOT_ITEMS = 5
const MAX_SNAPSHOT_BYTES = 64 * 1024
const SNAPSHOT_MAX_AGE_MS = 24 * 60 * 60 * 1000
const TEMP_ID_PREFIXES = ["temp-", "sending-", "remote-"]

const lastWrittenSignatures = new Map<string, string>()

function storageKeyFor(uid: string): string {
  const apiScope = getAPIBaseURL().replace(/[^a-z0-9]+/gi, "-")
  return `${SNAPSHOT_KEY_PREFIX}${apiScope}:${uid}`
}

function isPersistedMemory(item: Memory): boolean {
  if (!item.id) return false
  return !TEMP_ID_PREFIXES.some((prefix) => item.id.startsWith(prefix))
}

function stripLargeInlineData(item: Memory): Memory {
  const cleanParts = (parts: Memory["input"] | Memory["output"]) =>
    parts?.map((part) => {
      if (
        typeof part.content === "string" &&
        part.content.startsWith("data:")
      ) {
        return { ...part, content: "" }
      }
      return part
    })
  return {
    ...item,
    ...(item.input ? { input: cleanParts(item.input) } : {}),
    ...(item.output ? { output: cleanParts(item.output) } : {}),
  }
}

/**
 * Synchronously read the last server-confirmed head page of Personal Main's
 * conversation for `uid`, so cold starts render the feed immediately before
 * IndexedDB query hydration or network revalidation finishes.
 */
export function readMainFeedSnapshot(
  uid: string,
  now = Date.now()
): MainFeedSnapshot | null {
  if (!uid || typeof localStorage === "undefined") return null
  const key = storageKeyFor(uid)
  try {
    const raw = localStorage.getItem(key)
    if (!raw || raw.length > MAX_SNAPSHOT_BYTES) return null
    const parsed = JSON.parse(raw) as Partial<StoredMainFeedSnapshot>
    if (
      !parsed ||
      parsed.version !== 1 ||
      typeof parsed.savedAt !== "number" ||
      !Array.isArray(parsed.items)
    ) {
      localStorage.removeItem(key)
      return null
    }
    if (now - parsed.savedAt > SNAPSHOT_MAX_AGE_MS) {
      localStorage.removeItem(key)
      return null
    }
    const items: Memory[] = []
    for (const candidate of parsed.items.slice(0, MAX_SNAPSHOT_ITEMS)) {
      const result = MemorySchema.safeParse(candidate)
      if (result.success && isPersistedMemory(result.data)) {
        items.push(result.data)
      }
    }
    return {
      savedAt: parsed.savedAt,
      data: {
        pages: [
          {
            items,
            nextCursor:
              typeof parsed.nextCursor === "string" ? parsed.nextCursor : "",
          },
        ],
        pageParams: [""],
      },
    }
  } catch {
    try {
      localStorage.removeItem(key)
    } catch {
      // Ignore restricted storage cleanup failure.
    }
    return null
  }
}

/**
 * Persist a compact, bounded head page of Personal Main's conversation for
 * instant next-launch rendering. Fails silently if storage is full or blocked.
 */
export function writeMainFeedSnapshot(
  uid: string,
  page: MainFeedSnapshotPage,
  savedAt = Date.now()
): void {
  if (!uid || typeof localStorage === "undefined") return
  const key = storageKeyFor(uid)
  const persisted = page.items
    .filter(isPersistedMemory)
    .slice(0, MAX_SNAPSHOT_ITEMS)
    .map(stripLargeInlineData)
  const nextCursor = typeof page.nextCursor === "string" ? page.nextCursor : ""
  const signature = `${persisted.length}:${persisted.map((item) => item.id).join(",")}:${nextCursor}`
  if (lastWrittenSignatures.get(key) === signature) return

  // Trim oldest items from the head snapshot if a turn is unusually large so
  // the snapshot always fits within the fast-parse budget.
  for (let count = persisted.length; count >= 0; count--) {
    const payload: StoredMainFeedSnapshot = {
      version: 1,
      savedAt,
      nextCursor,
      items: persisted.slice(0, count),
    }
    try {
      const serialized = JSON.stringify(payload)
      if (serialized.length <= MAX_SNAPSHOT_BYTES) {
        localStorage.setItem(key, serialized)
        lastWrittenSignatures.set(key, signature)
        return
      }
    } catch {
      return
    }
  }
}

export function clearMainFeedSnapshot(uid: string): void {
  if (!uid || typeof localStorage === "undefined") return
  const key = storageKeyFor(uid)
  lastWrittenSignatures.delete(key)
  try {
    localStorage.removeItem(key)
  } catch {
    // Storage may be unavailable.
  }
}

export function clearAllMainFeedSnapshots(): void {
  lastWrittenSignatures.clear()
  if (typeof localStorage === "undefined") return
  try {
    const keys: string[] = []
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index)
      if (key?.startsWith(SNAPSHOT_KEY_PREFIX)) keys.push(key)
    }
    for (const key of keys) localStorage.removeItem(key)
  } catch {
    // Storage may be unavailable.
  }
}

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
const LEGACY_HOME_KEY_PREFIXES = [
  "ditto:home-session:v1:",
  "ditto:home-layout:v1:",
]
const MAX_SNAPSHOT_ITEMS = 5
const MAX_SNAPSHOT_BYTES = 64 * 1024
const SNAPSHOT_MAX_AGE_MS = 24 * 60 * 60 * 1000
const QUOTA_TRIM_RETRY_MS = 60 * 1000
const TEMP_ID_PREFIXES = ["temp-", "pending-", "sending-", "remote-"]

interface LastWrittenState {
  inputSignature: string
  writtenSignature: string
  quotaTrimmedAt: number | null
}

const lastWrittenStates = new Map<string, LastWrittenState>()

function storageKeyFor(uid: string): string {
  const apiScope = getAPIBaseURL().replace(/[^a-z0-9]+/gi, "-")
  return `${SNAPSHOT_KEY_PREFIX}${apiScope}:${uid}`
}

function uidFromSnapshotKey(key: string): string | null {
  if (!key.startsWith(SNAPSHOT_KEY_PREFIX)) return null
  const rest = key.slice(SNAPSHOT_KEY_PREFIX.length)
  const sep = rest.indexOf(":")
  if (sep === -1) return null
  return rest.slice(sep + 1)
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
 * Remove legacy `ditto:home-session:v1:*` and `ditto:home-layout:v1:*` keys
 * written before the standalone Home screen was retired. Safe to call on
 * startup, cache reset, and sign-out.
 */
export function clearLegacyHomeSessions(): void {
  if (typeof localStorage === "undefined") return
  try {
    const keys: string[] = []
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index)
      if (
        key &&
        LEGACY_HOME_KEY_PREFIXES.some((prefix) => key.startsWith(prefix))
      ) {
        keys.push(key)
      }
    }
    for (const key of keys) localStorage.removeItem(key)
  } catch {
    // Storage may be unavailable.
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
    if (items.length === 0) {
      localStorage.removeItem(key)
      return null
    }
    // Only keep nextCursor when every stored item survived validation without
    // truncation; otherwise pagination could skip omitted items before refresh.
    const complete =
      parsed.items.length <= MAX_SNAPSHOT_ITEMS &&
      items.length === parsed.items.length
    return {
      savedAt: parsed.savedAt,
      data: {
        pages: [
          {
            items,
            nextCursor:
              complete && typeof parsed.nextCursor === "string"
                ? parsed.nextCursor
                : "",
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
  const allPersisted = page.items.filter(isPersistedMemory)
  if (allPersisted.length === 0) {
    // Never write an empty snapshot: an all-optimistic page leaves any earlier
    // persisted snapshot untouched, while a confirmed-empty feed clears stale
    // cached history instead of seeding an empty settled page.
    if (page.items.length === 0 && !page.nextCursor) {
      lastWrittenStates.delete(key)
      try {
        localStorage.removeItem(key)
      } catch {
        // Storage may be unavailable.
      }
    }
    return
  }

  const persisted = allPersisted
    .slice(0, MAX_SNAPSHOT_ITEMS)
    .map(stripLargeInlineData)
  const rawNextCursor =
    typeof page.nextCursor === "string" ? page.nextCursor : ""
  const effectiveCursor =
    persisted.length === page.items.length ? rawNextCursor : ""
  const inputSignature = `${persisted.length}:${persisted.map((item) => item.id).join(",")}:${page.items.length}:${effectiveCursor}`
  const prev = lastWrittenStates.get(key)
  if (prev && prev.inputSignature === inputSignature) {
    if (
      prev.quotaTrimmedAt === null ||
      savedAt - prev.quotaTrimmedAt < QUOTA_TRIM_RETRY_MS
    ) {
      return
    }
  }

  // Trim oldest items from the head snapshot if a turn is unusually large or
  // storage quota is tight so the snapshot always fits within the fast-parse
  // budget. Clear nextCursor whenever any item from `page.items` is omitted so
  // pagination before live revalidation can never skip dropped history.
  let hitQuota = false
  for (let count = persisted.length; count >= 1; count--) {
    const complete = count === page.items.length
    const nextCursor = complete ? rawNextCursor : ""
    const candidateSignature = `${count}:${persisted
      .slice(0, count)
      .map((item) => item.id)
      .join(",")}:${page.items.length}:${nextCursor}`
    if (hitQuota && prev?.writtenSignature === candidateSignature) {
      // Quota still forced us back to the exact trimmed snapshot already on
      // disk; extend the retry cooldown without rewriting the same payload.
      lastWrittenStates.set(key, {
        inputSignature,
        writtenSignature: candidateSignature,
        quotaTrimmedAt: savedAt,
      })
      return
    }
    const payload: StoredMainFeedSnapshot = {
      version: 1,
      savedAt,
      nextCursor,
      items: persisted.slice(0, count),
    }
    let serialized: string
    try {
      serialized = JSON.stringify(payload)
    } catch {
      return
    }
    if (serialized.length > MAX_SNAPSHOT_BYTES) continue
    try {
      localStorage.setItem(key, serialized)
      lastWrittenStates.set(key, {
        inputSignature,
        writtenSignature: candidateSignature,
        quotaTrimmedAt: hitQuota ? savedAt : null,
      })
      return
    } catch {
      // Try a smaller snapshot if storage quota rejects this payload.
      hitQuota = true
    }
  }
  if (hitQuota) {
    lastWrittenStates.set(key, {
      inputSignature,
      writtenSignature: prev?.writtenSignature ?? "",
      quotaTrimmedAt: savedAt,
    })
  }
}

/**
 * Remove Main feed snapshots for `uid` across every API-base scope (and any
 * legacy Home session keys) without touching other signed-in accounts.
 */
export function clearMainFeedSnapshot(uid: string): void {
  clearLegacyHomeSessions()
  if (!uid || typeof localStorage === "undefined") return
  for (const cachedKey of [...lastWrittenStates.keys()]) {
    if (uidFromSnapshotKey(cachedKey) === uid) {
      lastWrittenStates.delete(cachedKey)
    }
  }
  try {
    const keys: string[] = []
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index)
      if (key && uidFromSnapshotKey(key) === uid) keys.push(key)
    }
    for (const key of keys) localStorage.removeItem(key)
  } catch {
    // Storage may be unavailable.
  }
}

export function clearAllMainFeedSnapshots(): void {
  lastWrittenStates.clear()
  clearLegacyHomeSessions()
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

/**
 * Refresh-survivable resume markers for in-flight chat streams (Wave 4).
 *
 * A mid-stream page refresh loses the in-memory per-thread stream buffers, so we
 * persist the MINIMAL cursor needed to ask the server to replay the tail:
 * `{ threadID -> { streamID, lastSeq } }`. On the next cold load the app reads
 * these back and sends one `resume { threadID, streamID, lastSeq }` per marker,
 * and the server re-sends every ring frame with `Seq > lastSeq` (or a
 * `resume.miss` if the stream was evicted, which triggers a REST rehydrate).
 *
 * NEVER persist token content — only the cursor. The server is the source of
 * truth for the frames; we only remember how far we'd gotten.
 *
 * POISON GUARD (learned from the persisted-query-cache incident): the key is
 * VERSIONED, and EVERY read is wrapped in try/catch with strict per-field shape
 * validation. Any parse failure, version bump, or shape mismatch silently yields
 * `[]` — a stale/corrupt blob can never brick startup or resurrect a ghost
 * stream. Bump `STREAM_RESUME_STORAGE_KEY`'s version suffix to hard-invalidate
 * every persisted marker if the shape ever changes.
 */

export interface StreamResumeMarker {
  /** Resolved thread/session id ("main" for the default thread). */
  threadID: string
  /** Stable per-turn stream id the server keys its ring buffer by. */
  streamID: string
  /** Highest frame seq already applied on this device (resume from here). */
  lastSeq: number
}

/** Versioned key — bump the suffix to hard-drop all persisted markers. */
export const STREAM_RESUME_STORAGE_KEY = "ditto:stream-resume:v1"

/** Feature-detect sessionStorage (absent/blocked in SSR, simulator, private mode). */
function getSessionStorage(): Storage | null {
  try {
    if (typeof sessionStorage === "undefined") return null
    return sessionStorage
  } catch {
    // Accessing sessionStorage can throw in sandboxed/blocked contexts.
    return null
  }
}

/**
 * Read persisted resume markers. Returns `[]` on ANY problem — missing key,
 * unparseable JSON, wrong top-level shape, or a per-entry field that fails
 * validation is dropped individually. Never throws.
 */
export function readPersistedStreamResume(): StreamResumeMarker[] {
  const store = getSessionStorage()
  if (!store) return []
  let raw: string | null
  try {
    raw = store.getItem(STREAM_RESUME_STORAGE_KEY)
  } catch {
    return []
  }
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      return []
    const markers: StreamResumeMarker[] = []
    for (const [threadID, value] of Object.entries(
      parsed as Record<string, unknown>
    )) {
      if (!threadID) continue
      if (!value || typeof value !== "object" || Array.isArray(value)) continue
      const record = value as Record<string, unknown>
      const streamID = record.streamID
      const lastSeq = record.lastSeq
      if (typeof streamID !== "string" || !streamID) continue
      if (
        typeof lastSeq !== "number" ||
        !Number.isFinite(lastSeq) ||
        lastSeq <= 0
      ) {
        continue
      }
      markers.push({ threadID, streamID, lastSeq })
    }
    return markers
  } catch {
    return []
  }
}

/**
 * Persist the given in-flight markers, collapsing to one entry per thread
 * (highest seq wins). An empty list removes the key entirely. Best-effort:
 * storage failures (quota, private mode) are swallowed — persistence must never
 * affect live chat delivery.
 */
export function writePersistedStreamResume(
  markers: StreamResumeMarker[]
): void {
  const store = getSessionStorage()
  if (!store) return
  try {
    if (markers.length === 0) {
      store.removeItem(STREAM_RESUME_STORAGE_KEY)
      return
    }
    const record: Record<string, { streamID: string; lastSeq: number }> = {}
    for (const marker of markers) {
      if (!marker.threadID || !marker.streamID || marker.lastSeq <= 0) continue
      const existing = record[marker.threadID]
      if (!existing || marker.lastSeq > existing.lastSeq) {
        record[marker.threadID] = {
          streamID: marker.streamID,
          lastSeq: marker.lastSeq,
        }
      }
    }
    if (Object.keys(record).length === 0) {
      store.removeItem(STREAM_RESUME_STORAGE_KEY)
      return
    }
    store.setItem(STREAM_RESUME_STORAGE_KEY, JSON.stringify(record))
  } catch {
    // Best-effort resume state.
  }
}

/** Remove all persisted markers (account switch / full reset). */
export function clearPersistedStreamResume(): void {
  const store = getSessionStorage()
  if (!store) return
  try {
    store.removeItem(STREAM_RESUME_STORAGE_KEY)
  } catch {
    // Best-effort.
  }
}

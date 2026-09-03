import type { Session } from "@/api/sessions"

const THREAD_READ_STATE_VERSION = 1
const THREAD_READ_STATE_PREFIX = "ditto:thread-read-state:v1:"

export interface ThreadReadState {
  version: typeof THREAD_READ_STATE_VERSION
  readThrough: Record<string, string>
}

export function threadReadStateStorageKey(
  userID: string,
  kgID: string
): string {
  return `${THREAD_READ_STATE_PREFIX}${encodeURIComponent(userID)}:${encodeURIComponent(kgID || "main")}`
}

export function loadThreadReadState(
  userID: string,
  kgID: string
): ThreadReadState | null {
  if (!userID || typeof localStorage === "undefined") return null
  try {
    const raw = localStorage.getItem(threadReadStateStorageKey(userID, kgID))
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null
    }
    const record = parsed as Record<string, unknown>
    if (
      record.version !== THREAD_READ_STATE_VERSION ||
      !record.readThrough ||
      typeof record.readThrough !== "object" ||
      Array.isArray(record.readThrough)
    ) {
      return null
    }
    const readThrough: Record<string, string> = {}
    for (const [sessionID, timestamp] of Object.entries(
      record.readThrough as Record<string, unknown>
    )) {
      if (typeof timestamp === "string" && timestamp) {
        readThrough[sessionID] = timestamp
      }
    }
    return { version: THREAD_READ_STATE_VERSION, readThrough }
  } catch {
    return null
  }
}

export function persistThreadReadState(
  userID: string,
  kgID: string,
  state: ThreadReadState
): void {
  if (!userID || typeof localStorage === "undefined") return
  try {
    localStorage.setItem(
      threadReadStateStorageKey(userID, kgID),
      JSON.stringify(state)
    )
  } catch {
    // Private mode or storage quota: chats stay usable and simply lose their
    // remembered read state on the next reload.
  }
}

/** Existing history starts read when this device first adopts the feature. */
export function initialThreadReadState(
  sessions: readonly Session[]
): ThreadReadState {
  return {
    version: THREAD_READ_STATE_VERSION,
    readThrough: Object.fromEntries(
      sessions.map((session) => [session.id, session.updatedAt])
    ),
  }
}

export function isSessionUnread(
  state: ThreadReadState | null,
  session: Pick<Session, "id" | "updatedAt">
): boolean {
  if (!state) return false
  const activityAt = Date.parse(session.updatedAt)
  if (!Number.isFinite(activityAt)) return false
  const readAt = Date.parse(state.readThrough[session.id] ?? "")
  return !Number.isFinite(readAt) || activityAt > readAt
}

export function markSessionRead(
  state: ThreadReadState,
  sessionID: string,
  readThrough: string
): ThreadReadState {
  if (!sessionID || !readThrough) return state
  const current = state.readThrough[sessionID]
  const currentTime = Date.parse(current ?? "")
  const nextTime = Date.parse(readThrough)
  if (
    current === readThrough ||
    (Number.isFinite(currentTime) &&
      Number.isFinite(nextTime) &&
      currentTime >= nextTime)
  ) {
    return state
  }
  return {
    ...state,
    readThrough: { ...state.readThrough, [sessionID]: readThrough },
  }
}

import { createSignal } from "solid-js"

/**
 * Server-owned delivery origin for turns where Ditto reports back after a
 * delegated background task finishes (DITTO-3155). The feed suppresses any
 * synthetic user bubble for this origin so Ditto's follow-up reads naturally.
 */
export const BACKGROUND_TASK_ORIGIN = "background_task"

/**
 * Maximum time a nonzero status frame can remain active without a refresh or
 * terminal zero-count frame before automatically clearing. Prevents a dropped
 * WebSocket frame from stranding the in-progress indicator indefinitely.
 */
export const STALE_BACKGROUND_TASK_MS = 10 * 60_000

export interface BackgroundTaskStatusState {
  activeCount: number
  label: string
  updatedAt: number
}

const DEFAULT_SESSION = "main"
const MAX_LABEL_CHARS = 80

function scopeKey(graphId?: string | null, sessionId?: string | null): string {
  return `${graphId || ""}\0${sessionId || DEFAULT_SESSION}`
}

const [statusByScope, setStatusByScope] = createSignal<
  Record<string, BackgroundTaskStatusState>
>({})

const expiryTimers = new Map<string, ReturnType<typeof setTimeout>>()

function clearExpiryTimer(key: string): void {
  const existing = expiryTimers.get(key)
  if (existing !== undefined) {
    clearTimeout(existing)
    expiryTimers.delete(key)
  }
}

function scheduleExpiry(key: string): void {
  clearExpiryTimer(key)
  const timer = setTimeout(() => {
    expiryTimers.delete(key)
    setStatusByScope((prev) => {
      if (!(key in prev)) return prev
      const next = { ...prev }
      delete next[key]
      return next
    })
  }, STALE_BACKGROUND_TASK_MS)
  expiryTimers.set(key, timer)
}

export function parseBackgroundTaskStatus(
  raw: unknown
): Omit<BackgroundTaskStatusState, "updatedAt"> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const record = raw as Record<string, unknown>
  if (
    typeof record.activeCount !== "number" ||
    !Number.isFinite(record.activeCount) ||
    record.activeCount < 0
  ) {
    return null
  }
  const activeCount = Math.floor(record.activeCount)
  if (activeCount === 0) {
    return { activeCount: 0, label: "" }
  }
  const rawLabel =
    typeof record.label === "string"
      ? record.label.replace(/\s+/g, " ").trim()
      : ""
  const chars = Array.from(rawLabel)
  const label =
    chars.length > MAX_LABEL_CHARS
      ? chars.slice(0, MAX_LABEL_CHARS).join("").trim()
      : rawLabel
  return { activeCount, label }
}

export function recordBackgroundTaskStatus(
  sessionId: string,
  graphId: string | null | undefined,
  raw: unknown
): void {
  const parsed = parseBackgroundTaskStatus(raw)
  if (!parsed) return
  const key = scopeKey(graphId, sessionId)
  if (parsed.activeCount === 0) {
    clearExpiryTimer(key)
    setStatusByScope((prev) => {
      if (!(key in prev)) return prev
      const next = { ...prev }
      delete next[key]
      return next
    })
    return
  }
  // Refresh the staleness deadline on every active frame, even when count and
  // label are unchanged, so reconnect/heartbeat updates keep live work visible.
  const now = Date.now()
  scheduleExpiry(key)
  setStatusByScope((prev) => ({
    ...prev,
    [key]: { ...parsed, updatedAt: now },
  }))
}

export function activeBackgroundTask(
  sessionId?: string | null,
  graphId?: string | null
): BackgroundTaskStatusState | null {
  const entry = statusByScope()[scopeKey(graphId, sessionId)]
  if (!entry || entry.activeCount <= 0) return null
  if (Date.now() - entry.updatedAt >= STALE_BACKGROUND_TASK_MS) return null
  return entry
}

export function resetBackgroundTaskStatus(): void {
  for (const timer of expiryTimers.values()) {
    clearTimeout(timer)
  }
  expiryTimers.clear()
  setStatusByScope({})
}

import { createSignal } from "solid-js"

/**
 * Server-owned delivery origin for turns where Ditto reports back after a
 * delegated background task finishes (DITTO-3155). The feed suppresses any
 * synthetic user bubble for this origin so Ditto's follow-up reads naturally.
 */
export const BACKGROUND_TASK_ORIGIN = "background_task"

export interface BackgroundTaskStatusState {
  activeCount: number
  label: string
}

const DEFAULT_SESSION = "main"
const MAX_LABEL_CHARS = 80

function scopeKey(graphId?: string | null, sessionId?: string | null): string {
  return `${graphId || ""}\0${sessionId || DEFAULT_SESSION}`
}

const [statusByScope, setStatusByScope] = createSignal<
  Record<string, BackgroundTaskStatusState>
>({})

export function parseBackgroundTaskStatus(
  raw: unknown
): BackgroundTaskStatusState | null {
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
  setStatusByScope((prev) => {
    if (parsed.activeCount === 0) {
      if (!(key in prev)) return prev
      const next = { ...prev }
      delete next[key]
      return next
    }
    const existing = prev[key]
    if (
      existing &&
      existing.activeCount === parsed.activeCount &&
      existing.label === parsed.label
    ) {
      return prev
    }
    return { ...prev, [key]: parsed }
  })
}

export function activeBackgroundTask(
  sessionId?: string | null,
  graphId?: string | null
): BackgroundTaskStatusState | null {
  const entry = statusByScope()[scopeKey(graphId, sessionId)]
  return entry && entry.activeCount > 0 ? entry : null
}

export function resetBackgroundTaskStatus(): void {
  setStatusByScope({})
}

import { type Accessor, createSignal } from "solid-js"
import type { ChatSocketEvent } from "@/api/chatSocket"
import {
  type CompactionLiveStatus,
  CompactionStatusPayloadSchema,
  hasCompactedContent,
  isCompactionLiveStatus,
  type ThreadCompaction,
  threadCompactionKey,
  ThreadCompactionSchema,
  threadCompactionUrl,
} from "@/api/threadCompaction"
import {
  captureChatScrollState,
  restoreReaderScrollAfterLayout,
} from "@/lib/chat-scroll"
import { queryClient } from "@/lib/queryClient"
import { useDittoQuery } from "@/lib/useDittoQuery"

/**
 * Live (in-flight) compaction progress for one thread, fed by the realtime
 * `compaction.status` frame. Terminal phases linger briefly so the user sees
 * "compacted N turns" before the indicator folds away; the durable summary
 * itself lives in the `["threadCompaction", threadId]` query below.
 */
export interface LiveCompaction {
  status: CompactionLiveStatus
  /** Pairs distilled by this pass (completed) or waiting to be (pending/running). */
  pairs: number
  at: number
}

/** How long a terminal status (completed/skipped/failed) stays visible. */
export const COMPACTION_LIVE_TERMINAL_TTL_MS = 8_000

// Module-level store (mirrors useNotifications): the socket provider writes,
// any component reads, no provider plumbing.
const [liveByThread, setLiveByThread] = createSignal<
  Record<string, LiveCompaction>
>({})
const clearTimers = new Map<string, ReturnType<typeof setTimeout>>()

export { liveByThread as liveCompactionByThread }

function scheduleClear(threadId: string, at: number) {
  const existing = clearTimers.get(threadId)
  if (existing) clearTimeout(existing)
  clearTimers.set(
    threadId,
    setTimeout(() => {
      clearTimers.delete(threadId)
      setLiveByThread((prev) => {
        // Only clear the entry this timer was scheduled for; a newer pass on
        // the same thread owns its own timer.
        if (prev[threadId]?.at !== at) return prev
        const next = { ...prev }
        delete next[threadId]
        return next
      })
    }, COMPACTION_LIVE_TERMINAL_TTL_MS)
  )
}

/** Test/reset hook — drops all live entries and timers. */
export function resetLiveCompactionForTests() {
  for (const timer of clearTimers.values()) clearTimeout(timer)
  clearTimers.clear()
  setLiveByThread({})
}

/**
 * Handle one `compaction.status` frame. Called from ChatSocketProvider; kept
 * here so the wiring stays thin and the logic is unit-testable in isolation.
 *
 * - Every phase updates the live indicator for the thread.
 * - `completed` also writes the new state straight into the compaction query
 *   cache (wrapped in the chat-scroll capture/restore because the ghost chip
 *   at the top of the feed may mount) and reconciles with the server.
 */
export function handleCompactionStatusEvent(event: ChatSocketEvent) {
  const parsed = CompactionStatusPayloadSchema.safeParse(event.data ?? {})
  const payload = parsed.success ? parsed.data : null
  const threadId = payload?.sessionID || event.threadID || event.agentID
  const status = payload?.status || event.status
  if (!threadId || !isCompactionLiveStatus(status)) {
    if (import.meta.env.DEV) {
      console.warn("[compaction] Dropped malformed compaction.status", event)
    }
    return
  }
  const at = Date.now()
  const pairs =
    status === "completed"
      ? (payload?.foldedPairs ?? 0)
      : (payload?.rawBufferCount ?? 0)
  setLiveByThread((prev) => ({ ...prev, [threadId]: { status, pairs, at } }))

  const terminal =
    status === "completed" || status === "skipped" || status === "failed"
  if (terminal) scheduleClear(threadId, at)

  if (status === "completed" && hasCompactedContent(payload?.compactedState)) {
    const snapshot = captureChatScrollState()
    queryClient.setQueriesData<ThreadCompaction>(
      { queryKey: threadCompactionKey(threadId) },
      (old) => ({
        threadID: threadId,
        triggerThreshold:
          payload?.triggerThreshold ?? old?.triggerThreshold ?? 12,
        keepCount: payload?.keepCount ?? old?.keepCount ?? 5,
        rawBufferCount: payload?.rawBufferCount ?? old?.rawBufferCount ?? 0,
        status: "idle",
        lastCompactedAt: payload?.lastCompactedAt ?? new Date(at).toISOString(),
        compactedState: payload?.compactedState ?? old?.compactedState ?? null,
      })
    )
    restoreReaderScrollAfterLayout(snapshot, { frames: 2 })
  }
  if (terminal) {
    void queryClient.invalidateQueries({
      queryKey: threadCompactionKey(threadId),
    })
  }
}

/**
 * A thread's compaction: the durable summary (query) plus the live phase
 * (socket). Reads are guarded so a cold cache never trips the app-wide
 * Suspense boundary.
 */
export function useThreadCompaction(threadId: Accessor<string>) {
  const query = useDittoQuery({
    queryKey: () => [...threadCompactionKey(threadId())],
    url: () => threadCompactionUrl(threadId()),
    schema: ThreadCompactionSchema,
    enabled: () => threadId().length > 0,
    staleTime: 60_000,
    retry: 1,
  })

  const compaction = (): ThreadCompaction | null =>
    query.isPending ? null : (query.data ?? null)
  const live = (): LiveCompaction | null => liveByThread()[threadId()] ?? null

  return { compaction, live }
}

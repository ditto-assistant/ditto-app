import { type Accessor, createSignal } from "solid-js"
import type { ChatSocketEvent } from "@/api/chatSocket"
import {
  type CompactionLiveStatus,
  type CompactionScope,
  CompactionStatusPayloadSchema,
  hasCompactedContent,
  isCompactionLiveStatus,
  type ThreadCompactionEntry,
  type ThreadCompactions,
  threadCompactionsKey,
  ThreadCompactionsSchema,
  threadCompactionsUrl,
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
 * "compacted N turns" before the indicator folds away; the durable history
 * lives in the `["threadCompactions", threadId]` query below.
 */
export interface LiveCompaction {
  status: CompactionLiveStatus
  /**
   * `thread` (default) or `turn` — a mid-turn working-context pass inside the
   * running agent turn. Turn passes only drive this indicator; they never add
   * a history entry or a timeline marker.
   */
  scope: CompactionScope
  /**
   * Thread scope: pairs distilled by this pass (completed) or waiting to be
   * (pending/running). Turn scope: messages folded by the pass.
   */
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
 * - `completed` also prepends the new history entry to the compaction query
 *   cache (wrapped in the chat-scroll capture/restore because a marker mounts
 *   in the feed) and reconciles with the server.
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
  const scope: CompactionScope = payload?.scope ?? "thread"
  const pairs =
    status === "completed" || scope === "turn"
      ? (payload?.foldedPairs ?? 0)
      : (payload?.rawBufferCount ?? 0)
  setLiveByThread((prev) => ({
    ...prev,
    [threadId]: { status, scope, pairs, at },
  }))

  const terminal =
    status === "completed" || status === "skipped" || status === "failed"
  if (terminal) scheduleClear(threadId, at)

  // A turn-scope pass changes nothing durable: no history entry, no marker,
  // no refetch. The indicator above is the whole story.
  if (scope === "turn") return

  if (status === "completed" && hasCompactedContent(payload?.compactedState)) {
    const entry: ThreadCompactionEntry = {
      id: payload?.compactionID ?? 0,
      createdAt: payload?.lastCompactedAt ?? new Date(at).toISOString(),
      foldedPairs: payload?.foldedPairs ?? 0,
      anchorPairID: payload?.anchorPairID ?? "",
      anchorTimestamp: payload?.anchorTimestamp ?? null,
      compactedState: payload?.compactedState ?? null,
    }
    const snapshot = captureChatScrollState()
    queryClient.setQueriesData<ThreadCompactions>(
      { queryKey: threadCompactionsKey(threadId) },
      (old) => {
        const items = (old?.items ?? []).filter(
          (item) => entry.id === 0 || item.id !== entry.id
        )
        return { threadID: threadId, items: [entry, ...items] }
      }
    )
    restoreReaderScrollAfterLayout(snapshot, { frames: 2 })
  }
  if (terminal) {
    void queryClient.invalidateQueries({
      queryKey: threadCompactionsKey(threadId),
    })
  }
}

/**
 * A thread's compaction history (newest first) plus the live phase from the
 * socket. Reads are guarded so a cold cache never trips the app-wide Suspense
 * boundary.
 */
export function useThreadCompactions(threadId: Accessor<string>) {
  const query = useDittoQuery({
    queryKey: () => [...threadCompactionsKey(threadId())],
    url: () => threadCompactionsUrl(threadId()),
    schema: ThreadCompactionsSchema,
    enabled: () => threadId().length > 0,
    staleTime: 60_000,
    retry: 1,
  })

  const entries = (): ThreadCompactionEntry[] =>
    query.isPending
      ? []
      : (query.data?.items ?? []).filter((item) =>
          hasCompactedContent(item.compactedState)
        )
  const latest = (): ThreadCompactionEntry | null => entries()[0] ?? null
  const live = (): LiveCompaction | null => liveByThread()[threadId()] ?? null

  return { entries, latest, live }
}

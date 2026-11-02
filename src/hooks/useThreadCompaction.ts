import { queryData } from "@/lib/queryData"
import { useAuth } from "@/hooks/useAuth"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { type Accessor, createSignal, untrack } from "solid-js"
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

/** Drop transient progress when the authenticated socket changes. */
export function resetLiveCompaction() {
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
export function handleCompactionStatusEvent(
  event: ChatSocketEvent,
  userID: string
) {
  if (
    !userID ||
    (event.topic.startsWith("user:") && event.topic !== "user:" + userID)
  )
    return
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
  const kgID = normalizeCompactionGraph(userID, event.graphID || "")
  const liveKey = JSON.stringify([userID, kgID, threadId])
  const cacheKey = [...threadCompactionsKey(threadId, kgID), userID]
  const at = Date.now()
  const scope: CompactionScope = payload?.scope ?? "thread"
  const pairs =
    status === "completed" || scope === "turn"
      ? (payload?.foldedPairs ?? 0)
      : (payload?.rawBufferCount ?? 0)
  setLiveByThread((prev) => ({
    ...prev,
    [liveKey]: { status, scope, pairs, at },
  }))

  const terminal =
    status === "completed" || status === "skipped" || status === "failed"
  if (terminal) scheduleClear(liveKey, at)

  // A turn-scope pass changes nothing durable: no history entry, no marker,
  // no refetch. The indicator above is the whole story.
  if (scope === "turn") return

  if (
    status === "completed" &&
    (payload?.compactionID ?? 0) > 0 &&
    hasCompactedContent(payload?.compactedState)
  ) {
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
      { queryKey: cacheKey, exact: true },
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
      queryKey: cacheKey,
      exact: true,
    })
  }
}

/**
 * A thread's compaction history (newest first) plus the live phase from the
 * socket. Reads are guarded so a cold cache never trips the app-wide Suspense
 * boundary.
 */
export function normalizeCompactionGraph(userID: string, kgID: string): string {
  return kgID === "user_memories_" + userID ? "" : kgID
}

export function useThreadCompactions(threadId: Accessor<string>) {
  const auth = useAuth()
  const graph = useActiveGraphState()
  const graphKey = () =>
    normalizeCompactionGraph(auth.user()?.uid ?? "", graph().kgID)
  const query = useDittoQuery({
    queryKey: () => [...threadCompactionsKey(threadId(), graphKey())],
    url: () => threadCompactionsUrl(threadId(), graph().kgID),
    schema: ThreadCompactionsSchema,
    enabled: () => graph().ready && threadId().length > 0,
    staleTime: 60_000,
    retry: 1,
  })

  const entries = (): ThreadCompactionEntry[] => {
    threadId()
    void graph().kgID
    void auth.user()?.uid
    void query.dataUpdatedAt
    void query.fetchStatus
    return !graph().ready || query.isPending
      ? []
      : (untrack(() => queryData(query))?.items ?? []).filter((item) =>
          hasCompactedContent(item.compactedState)
        )
  }
  const latest = (): ThreadCompactionEntry | null => entries()[0] ?? null
  const live = (): LiveCompaction | null =>
    graph().ready
      ? (liveByThread()[
          JSON.stringify([auth.user()?.uid ?? "", graphKey(), threadId()])
        ] ?? null)
      : null

  return { entries, latest, live }
}

export const resetLiveCompactionForTests = resetLiveCompaction

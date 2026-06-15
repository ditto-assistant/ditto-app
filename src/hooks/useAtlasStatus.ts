import { type Accessor, createEffect } from "solid-js"
import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { AtlasStatus, getAtlasStatus } from "@/api/kg"
import { onMemoryUpdated } from "@/lib/memoryEvents"
import { useAuth } from "@/hooks/useAuth"
import { selectedKgAlias } from "@/hooks/useHomeScreen"

// While subjects are pending edge-building, poll this often. The graph build
// runs at the end of a sync (triggered by a chat or import), so fresh pending
// subjects usually resolve within seconds-to-minutes. We only poll actively for
// a bounded window after the last sign of activity, then stop so an idle tab
// isn't polling forever — a new memory event (or remount) restarts the window.
const POLL_INTERVAL_MS = 6000
const ACTIVE_POLL_WINDOW_MS = 3 * 60 * 1000

function atlasStatusKey(
  uid: string | undefined,
  kg: string,
  agentId?: string | null
) {
  return ["atlas-status", uid, kg, agentId?.trim() || "all"]
}

interface UseAtlasStatusResult {
  status: () => AtlasStatus | null
  /** Number of subjects awaiting edge ingestion (0 when caught up). */
  pendingCount: () => number
  /** True while any subject is still ingesting into the atlas. */
  isPending: () => boolean
  /** ISO timestamp of the last completed graph build, or null if never built. */
  lastBuiltAt: () => string | null
  isLoading: () => boolean
  refetch: () => void
}

/**
 * useAtlasStatus surfaces how far the chat -> memory -> subject -> edge pipeline
 * has progressed for the user's knowledge graph. It polls while subjects are
 * pending and, when the pending set drains to zero, invalidates the subject
 * queries so the atlas/list refetch with their freshly-built edges.
 */
export function useAtlasStatus(
  agentId: Accessor<string | null | undefined> = () => undefined
): UseAtlasStatusResult {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  // Start of the current active-poll window; bumped on mount and whenever a
  // memory event signals likely new ingestion.
  let windowStart = Date.now()
  // Last observed pending count, to detect the drain-to-zero transition.
  let prevPending = 0

  const query = useQuery(() => ({
    queryKey: atlasStatusKey(user()?.uid, selectedKgAlias(), agentId()),
    queryFn: async (): Promise<AtlasStatus | null> => {
      if (!user()?.uid) return null
      const res = await getAtlasStatus({
        kg: selectedKgAlias(),
        agentId: agentId()?.trim() || null,
      })
      if (res.err) throw res.err
      return res.ok ?? null
    },
    enabled: !!user()?.uid,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: (q: { state: { data?: AtlasStatus | null } }) => {
      const data = q.state.data
      if (!data || data.pendingCount <= 0) return false
      if (Date.now() - windowStart > ACTIVE_POLL_WINDOW_MS) return false
      return POLL_INTERVAL_MS
    },
  }))

  // Detect pending -> caught-up so the atlas/subject views refetch with edges.
  createEffect(() => {
    const data = query.data
    if (!data) return
    if (prevPending > 0 && data.pendingCount === 0) {
      const uid = user()?.uid
      if (uid) {
        queryClient.invalidateQueries({ queryKey: ["top-subjects", uid] })
      }
    }
    prevPending = data.pendingCount
  })

  // A new chat/import likely produced fresh subjects — reopen the poll window
  // and refetch so the indicator catches the new pending set promptly.
  createEffect(() => {
    if (!user()?.uid) return
    return onMemoryUpdated(() => {
      windowStart = Date.now()
      query.refetch()
    })
  })

  return {
    status: () => query.data ?? null,
    pendingCount: () => query.data?.pendingCount ?? 0,
    isPending: () => (query.data?.pendingCount ?? 0) > 0,
    lastBuiltAt: () => query.data?.lastBuiltAt ?? null,
    isLoading: () => query.isLoading,
    refetch: () => query.refetch(),
  }
}

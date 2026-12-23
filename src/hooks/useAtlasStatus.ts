import { queryData } from "@/lib/queryData"
import { createEffect } from "solid-js"
import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { AtlasStatus, getAtlasStatus } from "@/api/kg"
import { onMemoryUpdated } from "@/lib/memoryEvents"
import { useAuth } from "@/hooks/useAuth"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"

// While subjects are pending edge-building, poll this often. The graph build
// runs at the end of a sync (triggered by a chat or import), so fresh pending
// subjects usually resolve within seconds-to-minutes. We only poll actively for
// a bounded window after the last sign of activity, then stop so an idle tab
// isn't polling forever — a new memory event (or remount) restarts the window.
const POLL_INTERVAL_MS = 6000
const ACTIVE_POLL_WINDOW_MS = 3 * 60 * 1000

function atlasStatusKey(uid: string | undefined, kg: string | undefined) {
  return ["atlas-status", uid, kg]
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
  isError: () => boolean
  refetch: () => void
}

/**
 * useAtlasStatus surfaces how far the chat -> memory -> subject -> edge pipeline
 * has progressed for the user's knowledge graph. It polls while subjects are
 * pending and, when the pending set drains to zero, invalidates the subject
 * queries so the atlas/list refetch with their freshly-built edges.
 */
export function useAtlasStatus(): UseAtlasStatusResult {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  // Scope reads to the RESOLVED kg_id of the active graph (app_<appID>_<ownerUid>
  // for a dedicated/company graph, "" for main) — NOT the short ?graph= alias.
  // The alias only resolves to the caller's own namespace, so a graph transferred
  // to / shared via a company (whose pairs live under the ORIGINAL owner's kg_id)
  // would count 0 subjects and blank all three Memories tabs. The concrete kg_id
  // lets the backend resolve the owner and read-gate via the company ACL — the
  // same thing the conversation feed already passes. (#memories-graph-scoping)
  const activeKgID = useActiveGraphKgID()
  // Start of the current active-poll window; bumped on mount and whenever a
  // memory event signals likely new ingestion.
  let windowStart = Date.now()
  // Last observed pending count, to detect the drain-to-zero transition.
  let prevPending = 0

  const query = useQuery(() => ({
    queryKey: atlasStatusKey(user()?.uid, activeKgID()),
    queryFn: async (): Promise<AtlasStatus | null> => {
      if (!user()?.uid) return null
      const kg = activeKgID()
      if (kg === undefined) return null
      const res = await getAtlasStatus(kg)
      if (res.err) throw res.err
      return res.ok ?? null
    },
    enabled: !!user()?.uid && activeKgID() !== undefined,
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
  createEffect(
    () => ({ data: queryData(query)?.pendingCount, uid: user()?.uid }),
    ({ data, uid }) => {
      if (data === undefined) return
      if (prevPending > 0 && data === 0) {
        if (uid) {
          queryClient.invalidateQueries({ queryKey: ["top-subjects", uid] })
        }
      }
      prevPending = data
    }
  )

  // A new chat/import likely produced fresh subjects — reopen the poll window
  // and refetch so the indicator catches the new pending set promptly.
  createEffect(
    () => user()?.uid,
    (uid) => {
      if (!uid) return
      return onMemoryUpdated(() => {
        windowStart = Date.now()
        query.refetch()
      })
    }
  )

  // Guard every .data read with isLoading/isPending. Optional chaining and ??
  // do NOT prevent suspense — the .data getter itself suspends while pending, so
  // an unguarded read here would throw to the app-wide boundary. (Project rule:
  // see ditto-app CLAUDE.md "Guard at the source".)
  const settled = () => !query.isPending
  return {
    status: () => (settled() ? (queryData(query) ?? null) : null),
    pendingCount: () => (settled() ? (queryData(query)?.pendingCount ?? 0) : 0),
    isPending: () =>
      settled() ? (queryData(query)?.pendingCount ?? 0) > 0 : false,
    lastBuiltAt: () =>
      settled() ? (queryData(query)?.lastBuiltAt ?? null) : null,
    isLoading: () => query.isPending,
    isError: () => query.isError,
    refetch: () => query.refetch(),
  }
}

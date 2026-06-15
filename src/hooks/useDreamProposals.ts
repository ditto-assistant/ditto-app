import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import { toast } from "sonner-solid"
import {
  confirmDreamProposal,
  dismissDreamProposal,
  type DreamProposals,
  getDreamProposals,
} from "@/api/dream"
import { useAuth } from "@/hooks/useAuth"

const EMPTY: DreamProposals = { merges: [], prunes: [], total: 0 }

// Bound a confirm/dismiss so the per-card "Applying…" state can never hang
// forever: applying a suggestion is a fast DB-side merge/quarantine, so if the
// request hasn't settled in this window something has stalled and we abort,
// surface it, and refresh rather than leaving the button spinning indefinitely.
const ACTION_TIMEOUT_MS = 20_000

/**
 * The Dream Review queue: pending merge/prune suggestions plus per-item confirm
 * / dismiss actions. Confirming applies the merge or quarantine; dismissing
 * rejects it so it isn't suggested again. Both refresh the queue, the dream
 * status badge, and the subject list.
 *
 * Pass `enabled` so the query only runs while the review surface is open, and
 * optional `page` accessors to paginate a large backlog (limit/offset are part
 * of the query key, so paging refetches; previous-page data stays on screen
 * while the next page loads). `proposals().total` is the overall pending count
 * across all pages, not this page's size.
 */
export function useDreamProposals(
  enabled: () => boolean,
  page?: { limit: () => number; offset: () => number }
) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const [busyId, setBusyId] = createSignal<string | null>(null)
  const limit = () => page?.limit()
  const offset = () => page?.offset()

  const query = useQuery(() => ({
    queryKey: [
      "dream-proposals",
      user()?.uid,
      limit() ?? null,
      offset() ?? null,
    ],
    queryFn: async (): Promise<DreamProposals> => {
      const res = await getDreamProposals({ limit: limit(), offset: offset() })
      if (res.err) throw res.err
      return res.ok
    },
    enabled: !!user()?.uid && enabled(),
    staleTime: 10_000,
    refetchOnWindowFocus: false,
    placeholderData: (prev: DreamProposals | undefined) => prev,
  }))

  const invalidate = () => {
    const uid = user()?.uid
    void queryClient.invalidateQueries({ queryKey: ["dream-proposals", uid] })
    void queryClient.invalidateQueries({ queryKey: ["dream-status", uid] })
    void queryClient.invalidateQueries({ queryKey: ["top-subjects", uid] })
    // Resolving a suggestion changes a run's pending count + its outcomes.
    void queryClient.invalidateQueries({ queryKey: ["dream-runs", uid] })
    void queryClient.invalidateQueries({
      queryKey: ["dream-run-proposals", uid],
    })
  }

  const act = async (
    id: string,
    fn: (
      id: string,
      signal?: AbortSignal
    ) => ReturnType<typeof confirmDreamProposal>,
    successMsg: string
  ): Promise<boolean> => {
    if (busyId()) return false
    setBusyId(id)
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), ACTION_TIMEOUT_MS)
    try {
      const res = await fn(id, controller.signal)
      if (res.err) {
        toast.error(
          controller.signal.aborted
            ? "That took too long — it may still be applying. Refreshing…"
            : res.err.message || "Couldn't apply that — try again."
        )
        // Stale suggestion (subjects changed) or a stalled apply: refresh the
        // queue so the card reflects the real server state.
        invalidate()
        return false
      }
      toast.success(successMsg)
      invalidate()
      return true
    } finally {
      clearTimeout(timeout)
      setBusyId(null)
    }
  }

  return {
    proposals: (): DreamProposals => query.data ?? EMPTY,
    isLoading: () => query.isLoading,
    isFetching: () => query.isFetching,
    busyId,
    confirm: (id: string) =>
      act(id, confirmDreamProposal, "Applied to your memory."),
    dismiss: (id: string) => act(id, dismissDreamProposal, "Dismissed."),
  }
}

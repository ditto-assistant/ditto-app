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

/**
 * The Dream Review queue: pending merge/prune suggestions plus per-item confirm
 * / dismiss actions. Confirming applies the merge or quarantine; dismissing
 * rejects it so it isn't suggested again. Both refresh the queue, the dream
 * status badge, and the subject list.
 *
 * Pass `enabled` so the query only runs while the review surface is open.
 */
export function useDreamProposals(enabled: () => boolean) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const [busyId, setBusyId] = createSignal<string | null>(null)

  const query = useQuery(() => ({
    queryKey: ["dream-proposals", user()?.uid],
    queryFn: async (): Promise<DreamProposals> => {
      const res = await getDreamProposals()
      if (res.err) throw res.err
      return res.ok
    },
    enabled: !!user()?.uid && enabled(),
    staleTime: 10_000,
    refetchOnWindowFocus: false,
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
    fn: (id: string) => ReturnType<typeof confirmDreamProposal>,
    successMsg: string
  ): Promise<boolean> => {
    if (busyId()) return false
    setBusyId(id)
    try {
      const res = await fn(id)
      if (res.err) {
        toast.error(res.err.message || "Couldn't apply that — try again.")
        // The suggestion may be stale (subjects changed); refresh the queue.
        invalidate()
        return false
      }
      toast.success(successMsg)
      invalidate()
      return true
    } finally {
      setBusyId(null)
    }
  }

  return {
    proposals: (): DreamProposals => query.data ?? EMPTY,
    isLoading: () => query.isLoading,
    busyId,
    confirm: (id: string) =>
      act(id, confirmDreamProposal, "Applied to your memory."),
    dismiss: (id: string) => act(id, dismissDreamProposal, "Dismissed."),
  }
}

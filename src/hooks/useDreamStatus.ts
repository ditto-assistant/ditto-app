import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { createEffect, createSignal } from "solid-js"
import { toast } from "sonner-solid"
import { type DreamStatus, getDreamStatus, invokeDream } from "@/api/dream"
import { useAuth } from "@/hooks/useAuth"
import { hasErrorStatus } from "@/types/errors"

const THIRTY_SECONDS_MS = 30_000
const DREAM_POLL_MS = 4_000
// How long to actively poll for a triggered dream's suggestions before giving
// up (the worker is usually quick; a slow run still surfaces on the next focus
// refetch via the "Review N" button).
const DREAM_WAIT_MS = 90_000

/**
 * Dream availability + invocation. A cached status query backs the panel, and
 * `invoke()` triggers the async, propose-only maintenance job. Because the dream
 * runs in the background and only PROPOSES, after triggering we enter a
 * "dreaming" state and poll the status until new suggestions appear (or a
 * timeout) — that's what flips the panel's "Review N suggestions" affordance on
 * and tells the user the result is ready.
 */
export function useDreamStatus() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const [invoking, setInvoking] = createSignal(false)
  const [dreaming, setDreaming] = createSignal(false)
  let baselinePending = 0
  let dreamDeadline = 0

  const query = useQuery(() => ({
    queryKey: ["dream-status", user()?.uid],
    queryFn: async (): Promise<DreamStatus> => {
      const res = await getDreamStatus()
      if (res.err) throw res.err
      return res.ok
    },
    enabled: !!user()?.uid,
    // While waiting on a triggered dream, poll; otherwise sit on a cache and
    // refresh on focus (a background dream's suggestions show up then too).
    staleTime: dreaming() ? 0 : THIRTY_SECONDS_MS,
    refetchInterval: dreaming() ? DREAM_POLL_MS : false,
    refetchOnWindowFocus: true,
  }))

  // Detect the triggered dream's result: either new suggestions arrived, or we
  // waited long enough to conclude it found nothing to suggest.
  createEffect(() => {
    if (!dreaming()) return
    // Re-run on every poll (dataUpdatedAt changes each fetch).
    void query.dataUpdatedAt
    const pending = query.data?.pendingProposals ?? 0
    if (pending > baselinePending) {
      setDreaming(false)
      toast.success("Your dream finished — review the suggestions below.")
    } else if (Date.now() >= dreamDeadline) {
      setDreaming(false)
      toast.info("Dream finished — nothing new to suggest right now.")
    }
  })

  const invoke = async (): Promise<boolean> => {
    if (invoking() || dreaming()) return false
    setInvoking(true)
    try {
      const res = await invokeDream()
      if (res.err) {
        if (hasErrorStatus(res.err, 429)) {
          toast.error(
            "You scanned recently — try again once a few more new memories have accrued."
          )
        } else {
          toast.error(`Couldn't start dream: ${res.err.message}`)
        }
        void queryClient.invalidateQueries({
          queryKey: ["dream-status", user()?.uid],
        })
        return false
      }
      // Seed the cache with the post-start status (now interval-limited) so the
      // button disables immediately. The dream runs in the background and only
      // PROPOSES; enter the dreaming/polling state so the panel can flip to
      // "Review N suggestions" once they land.
      queryClient.setQueryData(["dream-status", user()?.uid], res.ok.status)
      baselinePending = res.ok.status.pendingProposals ?? 0
      dreamDeadline = Date.now() + DREAM_WAIT_MS
      setDreaming(true)
      toast.success(
        "Dreaming… scanning your memory for duplicates and noise to suggest."
      )
      return true
    } finally {
      setInvoking(false)
    }
  }

  return {
    status: () => query.data,
    isLoading: () => query.isLoading,
    invoking,
    dreaming,
    invoke,
  }
}

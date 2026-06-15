import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import { toast } from "sonner-solid"
import { type DreamStatus, getDreamStatus, invokeDream } from "@/api/dream"
import { useAuth } from "@/hooks/useAuth"
import { hasErrorStatus } from "@/types/errors"

const THIRTY_SECONDS_MS = 30_000

/**
 * Dream availability + invocation. Mirrors useInsightRateLimit: a cached status
 * query backs the panel, and `invoke()` triggers the async maintenance job,
 * surfacing the 429 cooldown and refreshing the status + subject list afterward.
 */
export function useDreamStatus() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const [invoking, setInvoking] = createSignal(false)

  const query = useQuery(() => ({
    queryKey: ["dream-status", user()?.uid],
    queryFn: async (): Promise<DreamStatus> => {
      const res = await getDreamStatus()
      if (res.err) throw res.err
      return res.ok
    },
    enabled: !!user()?.uid,
    staleTime: THIRTY_SECONDS_MS,
    refetchOnWindowFocus: false,
  }))

  const invoke = async (): Promise<boolean> => {
    if (invoking()) return false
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
        // Refresh status so the panel reflects the true (rate-limited) state.
        void queryClient.invalidateQueries({
          queryKey: ["dream-status", user()?.uid],
        })
        return false
      }
      // Seed the cache with the post-start status (now interval-limited) so the
      // button disables immediately, then refetch to stay authoritative. The
      // dream only PROPOSES (asynchronously), so suggestions show up in Dream
      // Review shortly; nothing in the subject list changes until the user
      // confirms a suggestion.
      queryClient.setQueryData(["dream-status", user()?.uid], res.ok.status)
      void queryClient.invalidateQueries({
        queryKey: ["dream-status", user()?.uid],
      })
      toast.success(
        "Scanning your memory… new suggestions will appear in Dream Review shortly."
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
    invoke,
  }
}

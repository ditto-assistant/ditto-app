import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { toast } from "sonner-solid"
import { claimAgentAccount } from "@/api/agentAccounts"
import { useAuth } from "@/hooks/useAuth"
import { DittoHTTPError } from "@/types/errors"

/** Delay before the single retry of a transient claim 404. */
const CLAIM_RETRY_DELAY_MS = 600

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export function useClaimAgentAccount() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation(() => ({
    mutationFn: async (claimToken: string) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      let result = await claimAgentAccount(claimToken)
      // A just-created agent account can momentarily 404 on the claim lookup
      // right after `ditto init --agent` (a transient read window observed on
      // first-open-then-reload-works). The claim is idempotent for the same
      // owner — re-claiming returns the row; a different owner gets 409, not
      // 404 — so retry exactly once on a 404 before surfacing the error.
      if (result.err instanceof DittoHTTPError && result.err.status === 404) {
        await sleep(CLAIM_RETRY_DELAY_MS)
        result = await claimAgentAccount(claimToken)
      }
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Failed to claim agent account")
      }
      return result.ok
    },
    onSuccess: () => {
      toast.success("Agent account claimed")
      // The claimed agent surfaces as an external session thread.
      queryClient.invalidateQueries({ queryKey: ["sessions"] })
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to claim agent account")
    },
  }))
}

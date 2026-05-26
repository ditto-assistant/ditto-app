import { useMutation } from "@tanstack/solid-query"
import { toast } from "sonner-solid"
import { claimAgentAccount } from "@/api/agentAccounts"
import { useAuth } from "@/hooks/useAuth"

export function useClaimAgentAccount() {
  const { user } = useAuth()

  return useMutation(() => ({
    mutationFn: async (claimToken: string) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await claimAgentAccount(claimToken)
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Failed to claim agent account")
      }
      return result.ok
    },
    onSuccess: () => {
      toast.success("Agent account claimed")
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to claim agent account")
    },
  }))
}

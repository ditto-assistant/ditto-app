import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { toast } from "sonner-solid"
import {
  type CrossAppGrantInput,
  CrossAppGrantsResponseSchema,
  grantCrossApp,
  revokeCrossApp,
} from "@/api/crossAppGrants"
import { useAuth } from "@/hooks/useAuth"
import { useDittoQuery } from "@/lib/useDittoQuery"

type BoundaryQueryOptions = {
  throwOnError?: boolean
}

// The user's issued cross-app interop grants (newest first). See doc §2.6 —
// "Apps that can read your other apps' graphs."
export function useCrossAppGrants(options: BoundaryQueryOptions = {}) {
  return useDittoQuery({
    queryKey: ["crossAppGrants"],
    url: "/api/v5/cross-app-grants",
    schema: CrossAppGrantsResponseSchema,
    staleTime: 30 * 1000,
    throwOnError: options.throwOnError,
  })
}

function useCrossAppGrantMutation(
  fn: (input: CrossAppGrantInput) => Promise<{ ok?: unknown; err?: unknown }>,
  successMsg: string
) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (input: CrossAppGrantInput) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await fn(input)
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Request failed")
      }
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["crossAppGrants"] })
      toast.success(successMsg)
    },
    onError: (error: Error) => {
      toast.error(error.message || "Request failed")
    },
  }))
}

export function useGrantCrossApp() {
  return useCrossAppGrantMutation(grantCrossApp, "Access granted")
}

export function useRevokeCrossApp() {
  return useCrossAppGrantMutation(revokeCrossApp, "Access revoked")
}

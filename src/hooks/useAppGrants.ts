import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { toast } from "sonner-solid"
import {
  AppGrantsResponseSchema,
  approveAppGrants,
  declineAppGrants,
  revokeAppGrants,
} from "@/api/appGrants"
import { useAuth } from "@/hooks/useAuth"
import { useDittoQuery } from "@/lib/useDittoQuery"

// Human-readable label for a memories scope.
export function scopeLabel(scope: string): string {
  switch (scope) {
    case "memories:read:main":
      return "Read your main memory"
    case "memories:write:main":
      return "Write to your main memory"
    case "memories:read:app":
      return "Read its own app memory"
    case "memories:write:app":
      return "Write to its own app memory"
    case "memories:read:subscriptions":
      return "Read the memory graphs you've subscribed to"
    case "profile:read:name":
      return "Read your name"
    case "profile:read:username":
      return "Read your username (@handle)"
    default:
      return scope
  }
}

export function isMainScope(scope: string): boolean {
  return scope.endsWith(":main")
}

export function useAppGrants() {
  return useDittoQuery({
    // Array form to match the mutations' invalidateQueries(["appGrants"]). It is
    // functionally identical (useDittoQuery wraps a string key and appends userId
    // either way, so the prefix match already worked) — this is for consistency.
    queryKey: ["appGrants"],
    url: "/api/v5/app-grants",
    schema: AppGrantsResponseSchema,
    staleTime: 30 * 1000,
  })
}

function useAppGrantMutation(
  fn: (
    appID: string,
    scopes: string[]
  ) => Promise<{ ok?: unknown; err?: unknown }>,
  successMsg: string
) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (input: { appID: string; scopes?: string[] }) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await fn(input.appID, input.scopes ?? [])
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Request failed")
      }
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["appGrants"] })
      toast.success(successMsg)
    },
    onError: (error: Error) => {
      toast.error(error.message || "Request failed")
    },
  }))
}

export function useApproveAppGrants() {
  return useAppGrantMutation(approveAppGrants, "Access approved")
}

export function useDeclineAppGrants() {
  return useAppGrantMutation(declineAppGrants, "Request declined")
}

export function useRevokeAppGrants() {
  return useAppGrantMutation(revokeAppGrants, "Access revoked")
}

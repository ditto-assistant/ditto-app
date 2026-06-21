import { useMutation, useQueryClient } from "@tanstack/solid-query"
import {
  AtSign,
  BookOpen,
  Brain,
  type LucideProps,
  Network,
  PencilLine,
  Shield,
  User,
} from "lucide-solid"
import { toast } from "sonner-solid"
import type { Component } from "solid-js"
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

// A longer, plain-language description of what granting a scope lets the app do.
// Shown under the label on the consent screen so the user understands the ask.
export function scopeDescription(scope: string): string {
  switch (scope) {
    case "memories:read:main":
      return "The app can read everything in your personal memory — your main, private knowledge graph."
    case "memories:write:main":
      return "The app can add to and change your personal memory — your main, private knowledge graph."
    case "memories:read:app":
      return "The app can read the isolated memory it keeps just for you. It cannot see your main memory."
    case "memories:write:app":
      return "The app can write to the isolated memory it keeps just for you. It cannot touch your main memory."
    case "memories:read:subscriptions":
      return "The app can read the public memory graphs you've chosen to subscribe to."
    case "profile:read:name":
      return "The app can see your display name."
    case "profile:read:username":
      return "The app can see your @username."
    default:
      return "Grant this permission to the app."
  }
}

// Icon paired with a scope on the consent screen.
export function scopeIcon(scope: string): Component<LucideProps> {
  switch (scope) {
    case "memories:read:main":
      return Brain
    case "memories:write:main":
      return PencilLine
    case "memories:read:app":
      return BookOpen
    case "memories:write:app":
      return PencilLine
    case "memories:read:subscriptions":
      return Network
    case "profile:read:name":
      return User
    case "profile:read:username":
      return AtSign
    default:
      return Shield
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

import { useMutation, useQueryClient } from "@tanstack/solid-query"
import {
  Archive,
  AtSign,
  BookOpen,
  Brain,
  type DittoAppIconProps,
  FilePlus,
  Network,
  PencilLine,
  Shield,
  Trash2,
  User,
} from "@/components/shell/AppIcons"
import { toast } from "@/lib/toast"
import type { Component } from "solid-js"
import {
  AppGrantsResponseSchema,
  approveAppGrants,
  declineAppGrants,
  revokeAppGrants,
} from "@/api/appGrants"
import { useAuth } from "@/hooks/useAuth"
import { msg, useT } from "@/i18n"
import { useDittoQuery } from "@/lib/useDittoQuery"

export {
  scopeLabel,
  scopeDescription,
  isMainScope,
} from "@/lib/appConsentScopes"

// Icon paired with a scope on the consent screen.
export function scopeIcon(scope: string): Component<DittoAppIconProps> {
  switch (scope) {
    case "memories:read:main":
      return Brain
    case "memories:create:main":
    case "memories:create:app":
      return FilePlus
    case "memories:update:main":
    case "memories:update:app":
    case "memories:write:main":
    case "memories:write:app":
      return PencilLine
    case "memories:delete:main":
    case "memories:delete:app":
      return Trash2
    case "memories:archive:main":
    case "memories:archive:app":
      return Archive
    case "memories:read:app":
      return BookOpen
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
  const t = useT()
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
      toast.success(t(successMsg))
    },
    onError: (error: Error) => {
      toast.error(error.message || t(msg("Request failed")))
    },
  }))
}

export function useApproveAppGrants() {
  return useAppGrantMutation(approveAppGrants, msg("Access approved"))
}

export function useDeclineAppGrants() {
  return useAppGrantMutation(declineAppGrants, msg("Request declined"))
}

export function useRevokeAppGrants() {
  return useAppGrantMutation(revokeAppGrants, msg("Access revoked"))
}

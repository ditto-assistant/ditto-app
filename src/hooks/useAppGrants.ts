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

// Human-readable label for a memories scope.
export function scopeLabel(scope: string): string {
  switch (scope) {
    case "memories:read:main":
      return msg("Read your personal Space")
    case "memories:create:main":
      return msg("Save new memories to your personal Space")
    case "memories:update:main":
      return msg("Update existing memories in your personal Space")
    case "memories:delete:main":
      return msg("Delete memories in your personal Space")
    case "memories:archive:main":
      return msg("Archive memories in your personal Space")
    case "memories:read:app":
      return msg("Read its own app memory")
    case "memories:create:app":
      return msg("Save new memories to its app memory")
    case "memories:update:app":
      return msg("Update its app memories")
    case "memories:delete:app":
      return msg("Delete its app memories")
    case "memories:archive:app":
      return msg("Archive its app memories")
    // Legacy: pre-split "write" grants (migrated to the granular verbs).
    case "memories:write:main":
      return msg("Write to your personal Space")
    case "memories:write:app":
      return msg("Write to its own app memory")
    case "memories:read:subscriptions":
      return msg("Read the workspaces you've subscribed to")
    case "profile:read:name":
      return msg("Read your name")
    case "profile:read:username":
      return msg("Read your username (@handle)")
    default:
      return scope
  }
}

// A longer, plain-language description of what granting a scope lets the app do.
// Shown under the label on the consent screen so the user understands the ask.
export function scopeDescription(scope: string): string {
  switch (scope) {
    case "memories:read:main":
      return msg(
        "The app can read everything in your personal memory — your main, private workspace."
      )
    case "memories:create:main":
      return msg(
        "The app can save NEW memories into your personal main workspace. It cannot change or remove existing ones."
      )
    case "memories:update:main":
      return msg(
        "The app can modify EXISTING memories in your personal Space. This is sensitive — it can rewrite what you've stored."
      )
    case "memories:delete:main":
      return msg(
        "The app can permanently DELETE memories from your main workspace. This is sensitive."
      )
    case "memories:archive:main":
      return msg(
        "The app can ARCHIVE memories in your main workspace, removing them from active use."
      )
    case "memories:read:app":
      return msg(
        "The app can read the isolated memory it keeps just for you. It cannot see your personal Space."
      )
    case "memories:create:app":
      return msg(
        "The app can save new memories into the isolated memory it keeps just for you. It cannot touch your personal Space."
      )
    case "memories:update:app":
      return msg(
        "The app can update memories in the isolated memory it keeps just for you. It cannot touch your personal Space."
      )
    case "memories:delete:app":
      return msg(
        "The app can delete memories from the isolated memory it keeps just for you. It cannot touch your personal Space."
      )
    case "memories:archive:app":
      return msg(
        "The app can archive memories in the isolated memory it keeps just for you. It cannot touch your personal Space."
      )
    // Legacy: pre-split "write" grants (migrated to the granular verbs).
    case "memories:write:main":
      return msg(
        "The app can add to and change your personal memory — your main, private workspace."
      )
    case "memories:write:app":
      return msg(
        "The app can write to the isolated memory it keeps just for you. It cannot touch your personal Space."
      )
    case "memories:read:subscriptions":
      return msg(
        "The app can read the public workspaces you've chosen to subscribe to."
      )
    case "profile:read:name":
      return msg("The app can see your display name.")
    case "profile:read:username":
      return msg("The app can see your @username.")
    default:
      return msg("Grant this permission to the app.")
  }
}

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

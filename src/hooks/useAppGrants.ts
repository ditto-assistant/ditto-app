import { useMutation, useQueryClient } from "@tanstack/solid-query"
import {
  Archive,
  AtSign,
  BookOpen,
  Brain,
  FilePlus,
  type LucideProps,
  Network,
  PencilLine,
  Shield,
  Trash2,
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
    case "memories:create:main":
      return "Save new memories to your main memory"
    case "memories:update:main":
      return "Update your existing main memories"
    case "memories:delete:main":
      return "Delete your main memories"
    case "memories:archive:main":
      return "Archive your main memories"
    case "memories:read:app":
      return "Read its own app memory"
    case "memories:create:app":
      return "Save new memories to its app memory"
    case "memories:update:app":
      return "Update its app memories"
    case "memories:delete:app":
      return "Delete its app memories"
    case "memories:archive:app":
      return "Archive its app memories"
    // Legacy: pre-split "write" grants (migrated to the granular verbs).
    case "memories:write:main":
      return "Write to your main memory"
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
    case "memories:create:main":
      return "The app can save NEW memories into your personal main knowledge graph. It cannot change or remove existing ones."
    case "memories:update:main":
      return "The app can modify your EXISTING main memories. This is sensitive — it can rewrite what you've stored."
    case "memories:delete:main":
      return "The app can permanently DELETE memories from your main knowledge graph. This is sensitive."
    case "memories:archive:main":
      return "The app can ARCHIVE memories in your main knowledge graph, removing them from active use."
    case "memories:read:app":
      return "The app can read the isolated memory it keeps just for you. It cannot see your main memory."
    case "memories:create:app":
      return "The app can save new memories into the isolated memory it keeps just for you. It cannot touch your main memory."
    case "memories:update:app":
      return "The app can update memories in the isolated memory it keeps just for you. It cannot touch your main memory."
    case "memories:delete:app":
      return "The app can delete memories from the isolated memory it keeps just for you. It cannot touch your main memory."
    case "memories:archive:app":
      return "The app can archive memories in the isolated memory it keeps just for you. It cannot touch your main memory."
    // Legacy: pre-split "write" grants (migrated to the granular verbs).
    case "memories:write:main":
      return "The app can add to and change your personal memory — your main, private knowledge graph."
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

type BoundaryQueryOptions = {
  throwOnError?: boolean
}

export function useAppGrants(options: BoundaryQueryOptions = {}) {
  return useDittoQuery({
    // Array form to match the mutations' invalidateQueries(["appGrants"]). It is
    // functionally identical (useDittoQuery wraps a string key and appends userId
    // either way, so the prefix match already worked) — this is for consistency.
    queryKey: ["appGrants"],
    url: "/api/v5/app-grants",
    schema: AppGrantsResponseSchema,
    staleTime: 30 * 1000,
    throwOnError: options.throwOnError,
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

import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { Accessor } from "solid-js"
import { toast } from "sonner-solid"
import {
  AdminAccountSchema,
  AdminKeyListResponseSchema,
  AdminScopeCatalogSchema,
  createAdminKey,
  disableAdminAccount,
  enableAdminAccount,
  renameAdminAccount,
  renameAdminSlug,
  revokeAdminKey,
  updateAdminKey,
} from "@/api/adminKeys"
import { useAuth } from "@/hooks/useAuth"
import { useDittoQuery } from "@/lib/useDittoQuery"

export function adminKeyDisplayName(name?: string): string {
  return name?.trim() || "Unnamed key"
}

// ===== account =====

export function useAdminAccount() {
  return useDittoQuery({
    queryKey: "adminAccount",
    url: "/api/v5/admin/account",
    schema: AdminAccountSchema,
    staleTime: 60 * 1000,
  })
}

export function useEnableAdmin() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation(() => ({
    mutationFn: async (input: { name: string }) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await enableAdminAccount(input)
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Failed to enable Ditto Admin")
      }
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["adminAccount"] })
      toast.success("Ditto Admin enabled")
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to enable Ditto Admin")
    },
  }))
}

export function useRenameAdmin() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation(() => ({
    mutationFn: async (input: { name: string }) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await renameAdminAccount(input)
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Failed to rename admin org")
      }
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["adminAccount"] })
      toast.success("Org name updated")
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to rename admin org")
    },
  }))
}

export function useDisableAdmin() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation(() => ({
    mutationFn: async () => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await disableAdminAccount()
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Failed to disable Ditto Admin")
      }
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["adminAccount"] })
      toast.success("Ditto Admin disabled")
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to disable Ditto Admin")
    },
  }))
}

export function useRenameAdminSlug() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation(() => ({
    mutationFn: async (input: { slug: string }) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await renameAdminSlug(input)
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Failed to rename org ID")
      }
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["adminAccount"] })
      toast.success("Org ID updated")
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to rename org ID")
    },
  }))
}

// ===== keys =====

export function useAdminScopeCatalog() {
  return useDittoQuery({
    queryKey: "adminScopes",
    url: "/api/v5/admin/scopes",
    schema: AdminScopeCatalogSchema,
    staleTime: 10 * 60 * 1000,
  })
}

// Per-app admin keys. One Ditto Admin account owns N apps, each with its own
// keys.
//
// IMPORTANT: this hook must stay mounted per app row (inside the row's
// `<Show when={expandedAppId() === app.appID}>`) where appId is always truthy.
// The function-form queryKey includes appId() so per-app caches don't collide;
// if hoisted above the <Show>, two apps would share one cache entry and bleed
// keys across each other. No `enabled` gate is used: a disabled query is
// pending+idle and an isLoading-guarded read of it would still suspend.
export function useAdminKeysList(appId: Accessor<string>) {
  return useDittoQuery({
    queryKey: () => ["adminKeys", appId()],
    url: () => `/api/v5/admin/apps/${encodeURIComponent(appId())}/keys`,
    schema: AdminKeyListResponseSchema,
    staleTime: 30 * 1000,
  })
}

export function useCreateAdminKey() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation(() => ({
    mutationFn: async (input: {
      appId: string
      name: string
      scopes: string[]
    }) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const { appId, ...body } = input
      const result = await createAdminKey(appId, body)
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Failed to create admin key")
      }
      return result.ok
    },
    // The response carries the one-time plaintext key; don't retain it in the
    // mutation cache after the component consumes it.
    gcTime: 0,
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({
        queryKey: ["adminKeys", variables.appId],
      })
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to create admin key")
    },
  }))
}

export interface UpdateAdminKeyInput {
  appId: string
  id: number
  name?: string
  scopes?: string[]
}

export function useUpdateAdminKey() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation(() => ({
    mutationFn: async ({ appId, id, name, scopes }: UpdateAdminKeyInput) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await updateAdminKey(appId, id, { name, scopes })
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Failed to update admin key")
      }
      return result.ok
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({
        queryKey: ["adminKeys", variables.appId],
      })
      toast.success("Key updated")
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to update admin key")
    },
  }))
}

export interface RevokeAdminKeyInput {
  appId: string
  id: number
  name?: string
}

export function useRevokeAdminKey() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation(() => ({
    mutationFn: async ({ appId, id }: RevokeAdminKeyInput) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await revokeAdminKey(appId, id)
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Failed to revoke admin key")
      }
      return result.ok
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({
        queryKey: ["adminKeys", variables.appId],
      })
      toast.success(`${adminKeyDisplayName(variables.name)} revoked`)
    },
    onError: (error: Error, variables) => {
      toast.error(
        error.message ||
          `Failed to revoke ${adminKeyDisplayName(variables.name)}`
      )
    },
  }))
}

import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { Accessor } from "solid-js"
import { toast } from "sonner-solid"
import {
  AdminKeyListResponseSchema,
  AdminScopeCatalogSchema,
  createAdminKey,
  revokeAdminKey,
  updateAdminKey,
} from "@/api/adminKeys"
import { useAuth } from "@/hooks/useAuth"
import { msg, useT } from "@/i18n"
import { useDittoQuery } from "@/lib/useDittoQuery"

export function adminKeyDisplayName(name?: string): string {
  return name?.trim() || "Unnamed key"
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
  const t = useT()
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
      toast.error(error.message || t(msg("Failed to create admin key")))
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
  const t = useT()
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
      toast.success(t(msg("Key updated")))
    },
    onError: (error: Error) => {
      toast.error(error.message || t(msg("Failed to update admin key")))
    },
  }))
}

export interface RevokeAdminKeyInput {
  appId: string
  id: number
  name?: string
}

export function useRevokeAdminKey() {
  const t = useT()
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
      toast.success(
        t(msg("{{name}} revoked"), {
          name: adminKeyDisplayName(variables.name),
        })
      )
    },
    onError: (error: Error, variables) => {
      toast.error(
        error.message ||
          t(msg("Failed to revoke {{name}}"), {
            name: adminKeyDisplayName(variables.name),
          })
      )
    },
  }))
}

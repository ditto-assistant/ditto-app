import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { toast } from "sonner-solid"
import {
  AdminAccountSchema,
  AdminKeyListResponseSchema,
  AdminScopeCatalogSchema,
  createAdminKey,
  disableAdminAccount,
  enableAdminAccount,
  renameAdminAccount,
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

// ===== keys =====

export function useAdminScopeCatalog() {
  return useDittoQuery({
    queryKey: "adminScopes",
    url: "/api/v5/admin/scopes",
    schema: AdminScopeCatalogSchema,
    staleTime: 10 * 60 * 1000,
  })
}

export function useAdminKeysList() {
  return useDittoQuery({
    queryKey: "adminKeys",
    url: "/api/v5/admin/keys",
    schema: AdminKeyListResponseSchema,
    staleTime: 30 * 1000,
  })
}

export function useCreateAdminKey() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation(() => ({
    mutationFn: async (input: { name: string; scopes: string[] }) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await createAdminKey(input)
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Failed to create admin key")
      }
      return result.ok
    },
    // The response carries the one-time plaintext key; don't retain it in the
    // mutation cache after the component consumes it.
    gcTime: 0,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["adminKeys"] })
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to create admin key")
    },
  }))
}

export interface UpdateAdminKeyInput {
  id: number
  name?: string
  scopes?: string[]
}

export function useUpdateAdminKey() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation(() => ({
    mutationFn: async ({ id, name, scopes }: UpdateAdminKeyInput) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await updateAdminKey(id, { name, scopes })
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Failed to update admin key")
      }
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["adminKeys"] })
      toast.success("Key updated")
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to update admin key")
    },
  }))
}

export interface RevokeAdminKeyInput {
  id: number
  name?: string
}

export function useRevokeAdminKey() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation(() => ({
    mutationFn: async ({ id }: RevokeAdminKeyInput) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await revokeAdminKey(id)
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Failed to revoke admin key")
      }
      return result.ok
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ["adminKeys"] })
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

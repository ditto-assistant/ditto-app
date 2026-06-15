import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { toast } from "sonner-solid"
import {
  createPartnerKey,
  PartnerKeyListResponseSchema,
  PartnerScopeCatalogSchema,
  revokePartnerKey,
  updatePartnerKey,
} from "@/api/partnerKeys"
import { useAuth } from "@/hooks/useAuth"
import { useDittoQuery } from "@/lib/useDittoQuery"

export function partnerKeyDisplayName(name?: string): string {
  return name?.trim() || "Unnamed key"
}

export function usePartnerScopeCatalog() {
  return useDittoQuery({
    queryKey: "partnerScopes",
    url: "/api/v5/partner/scopes",
    schema: PartnerScopeCatalogSchema,
    staleTime: 10 * 60 * 1000,
  })
}

export function usePartnerKeysList() {
  return useDittoQuery({
    queryKey: "partnerKeys",
    url: "/api/v5/partner/keys",
    schema: PartnerKeyListResponseSchema,
    staleTime: 30 * 1000,
  })
}

export function useCreatePartnerKey() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation(() => ({
    mutationFn: async (input: { name: string; scopes: string[] }) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await createPartnerKey(input)
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Failed to create partner key")
      }
      return result.ok
    },
    // The response carries the one-time plaintext key; don't retain it in the
    // mutation cache after the component consumes it.
    gcTime: 0,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["partnerKeys"] })
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to create partner key")
    },
  }))
}

export interface UpdatePartnerKeyInput {
  id: number
  name?: string
  scopes?: string[]
}

export function useUpdatePartnerKey() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation(() => ({
    mutationFn: async ({ id, name, scopes }: UpdatePartnerKeyInput) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await updatePartnerKey(id, { name, scopes })
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Failed to update partner key")
      }
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["partnerKeys"] })
      toast.success("Key updated")
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to update partner key")
    },
  }))
}

export interface RevokePartnerKeyInput {
  id: number
  name?: string
}

export function useRevokePartnerKey() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation(() => ({
    mutationFn: async ({ id }: RevokePartnerKeyInput) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await revokePartnerKey(id)
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Failed to revoke partner key")
      }
      return result.ok
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ["partnerKeys"] })
      toast.success(`${partnerKeyDisplayName(variables.name)} revoked`)
    },
    onError: (error: Error, variables) => {
      toast.error(
        error.message ||
          `Failed to revoke ${partnerKeyDisplayName(variables.name)}`
      )
    },
  }))
}

import { useMutation, useQueryClient } from "@tanstack/solid-query"
import {
  deleteUserKeys,
  KeyStorageListResponse,
  KeyStorageListResponseSchema,
  KeyStorageProvidersResponseSchema,
  listKeyStorageProviders,
  type UpdateUserKey,
  updateUserKeys,
  type UpsertUserKey,
  upsertUserKeys,
} from "@/api/keyStorage"
import { useAuth } from "@/hooks/useAuth"
import { useDittoQuery } from "@/lib/useDittoQuery"

export function useKeyStorageProviders() {
  return useDittoQuery({
    queryKey: "keyStorageProviders",
    url: "/api/v5/key-storage/providers",
    schema: KeyStorageProvidersResponseSchema,
    requiresAuth: false,
    staleTime: 5 * 60 * 1000,
  })
}

export function useUserKeyStorage(provider?: string) {
  return useDittoQuery({
    queryKey: provider ? ["keyStorage", provider] : "keyStorage",
    url: (userId) =>
      `/api/v5/users/${userId}/key-storage${
        provider ? `?provider=${encodeURIComponent(provider)}` : ""
      }`,
    schema: KeyStorageListResponseSchema,
    staleTime: 30 * 1000,
  })
}

function useInvalidateKeyStorage() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return () => {
    const userId = user()?.uid
    queryClient.invalidateQueries({ queryKey: ["keyStorage"] })
    if (userId) {
      queryClient.invalidateQueries({ queryKey: ["user", userId] })
    }
  }
}

export function useUpsertUserKeys() {
  const invalidate = useInvalidateKeyStorage()

  return useMutation<KeyStorageListResponse, Error, UpsertUserKey[]>(() => ({
    mutationFn: async (keys) => {
      const result = await upsertUserKeys(keys)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: invalidate,
  }))
}

export function useUpdateUserKeys() {
  const invalidate = useInvalidateKeyStorage()

  return useMutation<KeyStorageListResponse, Error, UpdateUserKey[]>(() => ({
    mutationFn: async (keys) => {
      const result = await updateUserKeys(keys)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: invalidate,
  }))
}

export function useDeleteUserKeys() {
  const invalidate = useInvalidateKeyStorage()

  return useMutation<KeyStorageListResponse, Error, string[]>(() => ({
    mutationFn: async (providers) => {
      const result = await deleteUserKeys(providers)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: invalidate,
  }))
}

export function prefetchKeyStorageProviders() {
  return listKeyStorageProviders()
}

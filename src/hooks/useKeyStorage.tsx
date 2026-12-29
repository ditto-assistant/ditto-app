import { useMutation, useQueryClient } from "@tanstack/solid-query"
import {
  type Accessor,
  createEffect,
  createSignal,
  deep,
  snapshot,
} from "solid-js"
import {
  deleteUserKeys,
  KeyStorageListResponse,
  KeyStorageListResponseSchema,
  KeyStorageProvidersResponseSchema,
  type KeyStorageStatus,
  listKeyStorageProviders,
  type UpdateUserKey,
  updateUserKeys,
  type UpsertUserKey,
  upsertUserKeys,
} from "@/api/keyStorage"
import { useAuth } from "@/hooks/useAuth"
import { OPENROUTER_MODELS_SYNC_QUERY_KEY } from "@/hooks/useModelsSync"
import { queryData } from "@/lib/queryData"
import { useDittoQuery } from "@/lib/useDittoQuery"

/**
 * The caller's saved keys, undefined until the first load. Read in an effect,
 * so a consumer's render never suspends on the key query.
 */
export function useSavedKeys(): Accessor<KeyStorageStatus[] | undefined> {
  const query = useUserKeyStorage()
  const [keys, setKeys] = createSignal<KeyStorageStatus[]>()
  // The query key carries the user id, so an account switch starts empty. A
  // failed background refetch keeps the last keys; effects never suspend.
  // Snapshot/deep detaches the live Solid Query projection proxy so callers
  // (including cross-query options) never subscribe to or retain it.
  createEffect(
    () => {
      const data = queryData(query)
      return {
        keys: data ? snapshot(deep(data)).keys : undefined,
        isError: query.isError,
      }
    },
    ({ keys: nextKeys, isError }) => {
      if (nextKeys) setKeys(nextKeys)
      else if (isError) setKeys(undefined)
    }
  )
  return keys
}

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
    url: `/api/v5/key-storage${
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
    // Plans without manual models list only what their own keys run, and a model that
    // an own key answers has no retention label, so the catalogs change with the keys.
    for (const catalog of [
      "openRouterModels",
      "gmModels",
      "providerModels",
      "modelsV5",
    ]) {
      queryClient.invalidateQueries({ queryKey: [catalog] })
    }
    queryClient.invalidateQueries({
      queryKey: OPENROUTER_MODELS_SYNC_QUERY_KEY,
    })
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

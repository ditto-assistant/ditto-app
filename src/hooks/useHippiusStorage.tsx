import { useMutation, useQueryClient } from "@tanstack/solid-query"
import {
  deleteHippiusStorage,
  HippiusStorageObjectListSchema,
  hippiusStorageObjectsUrl,
  type HippiusStorageObjectURL,
  type HippiusStorageSettingsInput,
  HippiusStorageStatus,
  HippiusStorageStatusSchema,
  type HippiusStorageTestResponse,
  hippiusStorageUrl,
  patchHippiusStorage,
  presignHippiusStorageObject,
  putHippiusStorage,
  testHippiusStorage,
} from "@/api/hippiusStorage"
import { useAuth } from "@/hooks/useAuth"
import { useDittoQuery } from "@/lib/useDittoQuery"
import type { Accessor } from "solid-js"

export const HIPPIUS_STORAGE_QUERY_BASE_KEY = "hippiusStorage"
export const HIPPIUS_STORAGE_OBJECTS_QUERY_BASE_KEY = "hippiusStorageObjects"
export const hippiusStorageQueryKey = (userId: string | undefined) =>
  [HIPPIUS_STORAGE_QUERY_BASE_KEY, userId] as const
export const hippiusStorageObjectsQueryKey = (
  userId: string | undefined,
  prefix = ""
) => [HIPPIUS_STORAGE_OBJECTS_QUERY_BASE_KEY, userId, prefix] as const

export function useHippiusStorage() {
  return useDittoQuery({
    queryKey: HIPPIUS_STORAGE_QUERY_BASE_KEY,
    url: hippiusStorageUrl,
    schema: HippiusStorageStatusSchema,
    staleTime: 30 * 1000,
  })
}

function useStoreHippiusStorageStatus() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return (status: HippiusStorageStatus) => {
    const userId = user()?.uid
    if (userId) {
      queryClient.setQueryData(hippiusStorageQueryKey(userId), status)
      queryClient.invalidateQueries({ queryKey: ["user", userId] })
    }
    queryClient.invalidateQueries({
      queryKey: [HIPPIUS_STORAGE_QUERY_BASE_KEY],
    })
    queryClient.invalidateQueries({
      queryKey: [HIPPIUS_STORAGE_OBJECTS_QUERY_BASE_KEY],
    })
    queryClient.invalidateQueries({ queryKey: ["keyStorage"] })
  }
}

export function useSaveHippiusStorage() {
  const storeStatus = useStoreHippiusStorageStatus()

  return useMutation<HippiusStorageStatus, Error, HippiusStorageSettingsInput>(
    () => ({
      mutationFn: async (input) => {
        const result = await putHippiusStorage(input)
        if (result.err) throw result.err
        return result.ok
      },
      onSuccess: storeStatus,
    })
  )
}

export function useToggleHippiusStorage() {
  const storeStatus = useStoreHippiusStorageStatus()

  return useMutation<HippiusStorageStatus, Error, boolean>(() => ({
    mutationFn: async (enabled) => {
      const result = await patchHippiusStorage(enabled)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: storeStatus,
  }))
}

export function useDeleteHippiusStorage() {
  const storeStatus = useStoreHippiusStorageStatus()

  return useMutation<HippiusStorageStatus, Error, void>(() => ({
    mutationFn: async () => {
      const result = await deleteHippiusStorage()
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: storeStatus,
  }))
}

export function useTestHippiusStorage() {
  return useMutation<
    HippiusStorageTestResponse,
    Error,
    HippiusStorageSettingsInput | undefined
  >(() => ({
    mutationFn: async (input) => {
      const result = await testHippiusStorage(input)
      if (result.err) throw result.err
      return result.ok
    },
  }))
}

export function useHippiusStorageObjects(
  prefix: Accessor<string>,
  enabled: Accessor<boolean>
) {
  return useDittoQuery({
    queryKey: () => [HIPPIUS_STORAGE_OBJECTS_QUERY_BASE_KEY, prefix()],
    url: (userId) =>
      hippiusStorageObjectsUrl({ prefix: prefix(), limit: 500 })(userId),
    schema: HippiusStorageObjectListSchema,
    staleTime: 15 * 1000,
    enabled,
  })
}

export function usePresignHippiusStorageObject() {
  return useMutation<HippiusStorageObjectURL, Error, string>(() => ({
    mutationFn: async (key) => {
      const result = await presignHippiusStorageObject(key)
      if (result.err) throw result.err
      return result.ok
    },
  }))
}

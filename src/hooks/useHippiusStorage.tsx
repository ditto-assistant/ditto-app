import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query"
import {
  adoptHippiusStorageObject,
  type AdoptHippiusStorageObjectOptions,
  deleteHippiusStorage,
  deleteHippiusStorageObject,
  type DeleteHippiusStorageObjectOptions,
  type HippiusStorageBucket,
  type HippiusStorageObjectRead,
  type HippiusStorageObjectURL,
  type HippiusStorageSettingsInput,
  HippiusStorageStatus,
  HippiusStorageStatusSchema,
  type HippiusStorageTestInput,
  type HippiusStorageTestResponse,
  hippiusStorageUrl,
  listAllHippiusStorageObjects,
  patchHippiusStorage,
  type PatchHippiusStorageInput,
  presignHippiusStorageObject,
  putHippiusStorage,
  readHippiusStorageObject,
  type ReadHippiusStorageObjectOptions,
  testHippiusStorage,
} from "@/api/hippiusStorage"
import type { AgentArtifact } from "@/api/agentArtifacts"
import { useAuth } from "@/hooks/useAuth"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { type Accessor, createEffect, onCleanup } from "solid-js"

export const HIPPIUS_STORAGE_QUERY_BASE_KEY = "hippiusStorage"
export const HIPPIUS_STORAGE_OBJECTS_QUERY_BASE_KEY = "hippiusStorageObjects"
export const hippiusStorageQueryKey = (userId: string | undefined) =>
  [HIPPIUS_STORAGE_QUERY_BASE_KEY, userId] as const
export const hippiusStorageObjectsBaseQueryKey = (bucketID = "", prefix = "") =>
  [HIPPIUS_STORAGE_OBJECTS_QUERY_BASE_KEY, bucketID, prefix] as const
export const hippiusStorageObjectsQueryKey = (
  userId: string | undefined,
  bucketID = "",
  prefix = ""
) => [...hippiusStorageObjectsBaseQueryKey(bucketID, prefix), userId] as const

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

  return useMutation<HippiusStorageStatus, Error, PatchHippiusStorageInput>(
    () => ({
      mutationFn: async (input) => {
        const result = await patchHippiusStorage(input)
        if (result.err) throw result.err
        return result.ok
      },
      onSuccess: storeStatus,
    })
  )
}

export function useDeleteHippiusStorage() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation<void, Error, string | undefined>(() => ({
    mutationFn: async (bucketID) => {
      const result = await deleteHippiusStorage(bucketID)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      const userId = user()?.uid
      if (userId) {
        queryClient.invalidateQueries({
          queryKey: hippiusStorageQueryKey(userId),
        })
        queryClient.invalidateQueries({ queryKey: ["user", userId] })
      }
      queryClient.invalidateQueries({
        queryKey: [HIPPIUS_STORAGE_OBJECTS_QUERY_BASE_KEY],
      })
      queryClient.invalidateQueries({ queryKey: ["keyStorage"] })
    },
  }))
}

export function useDeleteHippiusStorageObject() {
  const queryClient = useQueryClient()

  return useMutation<void, Error, DeleteHippiusStorageObjectOptions>(() => ({
    mutationFn: async (input) => {
      const result = await deleteHippiusStorageObject(input)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: [HIPPIUS_STORAGE_OBJECTS_QUERY_BASE_KEY],
      })
    },
  }))
}

export function useAdoptHippiusStorageObject() {
  return useMutation<AgentArtifact, Error, AdoptHippiusStorageObjectOptions>(
    () => ({
      mutationFn: async (input) => {
        const result = await adoptHippiusStorageObject(input)
        if (result.err) throw result.err
        return result.ok
      },
    })
  )
}

export function useTestHippiusStorage() {
  return useMutation<
    HippiusStorageTestResponse,
    Error,
    HippiusStorageTestInput | undefined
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
  bucketID: Accessor<string>,
  enabled: Accessor<boolean>
) {
  const { user: authUser } = useAuth()

  return useQuery(() => {
    const userId = authUser()?.uid
    const currentBucketID = bucketID()
    const currentPrefix = prefix()
    return {
      queryKey: hippiusStorageObjectsQueryKey(
        userId,
        currentBucketID,
        currentPrefix
      ),
      queryFn: async () => {
        const result = await listAllHippiusStorageObjects({
          bucketID: currentBucketID,
          prefix: currentPrefix,
          limit: 500,
        })
        if (result.err) throw result.err
        return result.ok
      },
      staleTime: 15 * 1000,
      enabled: !!userId && enabled(),
    }
  })
}

export function useWarmHippiusStorageObjectMetadata(
  buckets: Accessor<readonly HippiusStorageBucket[]>
) {
  const { user: authUser } = useAuth()
  const queryClient = useQueryClient()
  const warmedKeys = new Set<string>()

  onCleanup(() => warmedKeys.clear())

  createEffect(() => {
    const userId = authUser()?.uid
    if (!userId) return
    for (const bucket of buckets()) {
      if (!bucket.enabled || !bucket.id) continue
      const configVersion = [
        bucket.updatedAt?.toISOString() ?? "",
        bucket.bucket,
        bucket.endpoint,
        bucket.region,
        bucket.keyHint ?? "",
      ].join("\u0000")
      const cacheKey = `${userId}\u0000${bucket.id}\u0000${configVersion}`
      if (warmedKeys.has(cacheKey)) continue
      warmedKeys.add(cacheKey)
      void queryClient.prefetchQuery({
        queryKey: hippiusStorageObjectsQueryKey(userId, bucket.id, ""),
        queryFn: async () => {
          const result = await listAllHippiusStorageObjects({
            bucketID: bucket.id,
            limit: 500,
          })
          if (result.err) throw result.err
          return result.ok
        },
        staleTime: 15 * 1000,
      })
    }
  })
}

export function usePresignHippiusStorageObject() {
  return useMutation<
    HippiusStorageObjectURL,
    Error,
    string | { key: string; bucketID?: string }
  >(() => ({
    mutationFn: async (input) => {
      const key = typeof input === "string" ? input : input.key
      const bucketID = typeof input === "string" ? undefined : input.bucketID
      const result = await presignHippiusStorageObject(key, bucketID)
      if (result.err) throw result.err
      return result.ok
    },
  }))
}

export function useReadHippiusStorageObject() {
  return useMutation<
    HippiusStorageObjectRead,
    Error,
    ReadHippiusStorageObjectOptions
  >(() => ({
    mutationFn: async (input) => {
      const result = await readHippiusStorageObject(input)
      if (result.err) throw result.err
      return result.ok
    },
  }))
}

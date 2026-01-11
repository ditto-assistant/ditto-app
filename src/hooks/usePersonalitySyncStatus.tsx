import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query"
import {
  getPersonalityLastSync,
  getPersonalitySyncStatus,
  PersonalityLastSync,
  PersonalitySyncStatus,
  UpdatePersonalitySyncStatusRequest,
  updatePersonalitySyncStatus,
} from "@/api/personalitySync"
import { useAuth } from "./useAuth"

export function usePersonalitySyncStatus(userID: string | undefined) {
  return useQuery<PersonalitySyncStatus, Error>(() => ({
    queryKey: ["personalitySyncStatus", userID],
    queryFn: async () => {
      if (!userID) throw new Error("User ID is required")
      const result = await getPersonalitySyncStatus()
      if (result instanceof Error) {
        throw result
      }
      return result
    },
    enabled: !!userID,
    refetchInterval: 5000, // Poll every 5 seconds
    refetchOnMount: false, // Reduce unnecessary requests
    refetchOnWindowFocus: false, // Reduce unnecessary requests
  }))
}

export function usePersonalityLastSync(userID: string | undefined) {
  return useQuery<PersonalityLastSync, Error>(() => ({
    queryKey: ["personalityLastSync", userID],
    queryFn: async () => {
      if (!userID) throw new Error("User ID is required")
      const result = await getPersonalityLastSync(userID)
      if (result instanceof Error) {
        throw result
      }
      return result
    },
    enabled: !!userID,
    refetchInterval: 30000, // Poll every 30 seconds (rate limits don't change as frequently)
  }))
}

export function useUpdatePersonalitySyncStatus() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation<void, Error, UpdatePersonalitySyncStatusRequest>(() => ({
    mutationFn: async (request: UpdatePersonalitySyncStatusRequest) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await updatePersonalitySyncStatus(user()!.uid, request)
      if (result instanceof Error) {
        throw result
      }
    },
    onSuccess: () => {
      // Invalidate and refetch sync status
      queryClient.invalidateQueries({
        queryKey: ["personalitySyncStatus", user()?.uid],
      })
    },
  }))
}

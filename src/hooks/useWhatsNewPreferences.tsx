import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query"
import { Accessor } from "solid-js"
import {
  getWhatsNewDismissedVersions,
  saveWhatsNewDismissedVersions,
} from "@/api/appPreferences"
import { useAuth } from "./useAuth"

export function useWhatsNewDismissedVersions(
  userID: Accessor<string | undefined>
) {
  return useQuery<string[], Error>(() => ({
    queryKey: ["whatsNewDismissedVersions", userID()],
    queryFn: async () => {
      const uid = userID()
      if (!uid) return []
      const result = await getWhatsNewDismissedVersions(uid)
      if (result instanceof Error) {
        // Fallback to empty array on error
        console.error("Failed to get dismissed versions:", result)
        return []
      }
      return result
    },
    enabled: !!userID(),
    staleTime: 5 * 60 * 1000, // Consider data fresh for 5 minutes
  }))
}

export function useSaveWhatsNewDismissedVersions() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation<void, Error, string[]>(() => ({
    mutationFn: async (dismissedVersions: string[]) => {
      const currentUser = user()
      if (!currentUser?.uid) throw new Error("User not authenticated")
      const result = await saveWhatsNewDismissedVersions(
        currentUser.uid,
        dismissedVersions
      )
      if (result instanceof Error) {
        throw result
      }
    },
    onSuccess: () => {
      // Invalidate and refetch dismissed versions
      queryClient.invalidateQueries({
        queryKey: ["whatsNewDismissedVersions", user()?.uid],
      })
    },
  }))
}

import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { z } from "zod"
import { useAuth } from "@/hooks/useAuth"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { useDittoQuery } from "@/lib/useDittoQuery"

const WhatsNewPreferencesSchema = z.object({
  dismissedVersions: z.array(z.string()),
})

export function useWhatsNewDismissedVersions() {
  return useDittoQuery({
    queryKey: "whatsNewDismissedVersions",
    url: (userId) => `/api/v3/users/${userId}/app-preferences/whats-new`,
    schema: WhatsNewPreferencesSchema,
    transform: (data) => data.dismissedVersions,
    // Errors must stay observable: acknowledgement replaces this full list.
    staleTime: 5 * 60 * 1000, // Consider data fresh for 5 minutes
  })
}

export function useSaveWhatsNewDismissedVersions() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation<void, Error, string[]>(() => ({
    mutationFn: async (dismissedVersions: string[]) => {
      return await fetchDittoAPIOrThrow(
        (userID) => `/api/v3/users/${userID}/app-preferences/whats-new`,
        z.void(),
        { method: "POST", body: { dismissedVersions } }
      )
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["whatsNewDismissedVersions", user()?.uid],
      })
    },
  }))
}

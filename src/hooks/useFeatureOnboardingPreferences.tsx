import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { z } from "zod"
import { useAuth } from "@/hooks/useAuth"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { useDittoQuery } from "@/lib/useDittoQuery"
import type { FeatureOnboardingStateMap } from "@/lib/featureOnboarding"

export const FeatureOnboardingStatusSchema = z.enum([
  "unseen",
  "seen",
  "dismissed",
  "completed",
])

export const FeatureOnboardingStateSchema = z.object({
  status: FeatureOnboardingStatusSchema,
  revision: z.number().int().min(1),
  updatedAt: z.string().min(1),
  seenAt: z.string().optional(),
  dismissedAt: z.string().optional(),
  completedAt: z.string().optional(),
})

const FeatureOnboardingPreferencesSchema = z.object({
  features: z.record(z.string(), FeatureOnboardingStateSchema),
})

export function useFeatureOnboardingState() {
  return useDittoQuery({
    queryKey: "featureOnboardingState",
    url: (userId) =>
      `/api/v3/users/${userId}/app-preferences/feature-onboarding`,
    schema: FeatureOnboardingPreferencesSchema,
    transform: (data) => data.features,
    fallback: {},
    staleTime: 5 * 60 * 1000,
  })
}

export function useSaveFeatureOnboardingState() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation<void, Error, FeatureOnboardingStateMap>(() => ({
    mutationFn: async (features) => {
      return await fetchDittoAPIOrThrow(
        (userID) =>
          `/api/v3/users/${userID}/app-preferences/feature-onboarding`,
        z.void(),
        { method: "POST", body: { features } }
      )
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["featureOnboardingState", user()?.uid],
      })
    },
  }))
}

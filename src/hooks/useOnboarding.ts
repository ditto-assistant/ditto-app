import { useAuth } from "@/hooks/useAuth"
import { withCachedQueryData } from "@/lib/untrackedQueryData"
import { useMutation, useQueryClient } from "@tanstack/solid-query"
import type { Accessor } from "solid-js"
import {
  activateJourney,
  createJourney,
  OnboardingJourneySchema,
  OnboardingJourneysSchema,
  patchJourney,
  resolveRequirement,
} from "@/api/onboarding"
import { useDittoQuery } from "@/lib/useDittoQuery"

export const onboardingJourneyKey = (id: string) => ["onboarding-journey", id]

export const onboardingJourneysKey = ["onboarding-journeys"]

export function useOnboardingJourneys() {
  const { user } = useAuth()
  const query = useDittoQuery({
    queryKey: onboardingJourneysKey,
    url: "/api/v5/onboarding/journeys",
    schema: OnboardingJourneysSchema,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    retry: false,
  })
  // The pending setup list stays in the sidebar while a chat opens.
  return withCachedQueryData(query, () => [
    ...onboardingJourneysKey,
    user()?.uid,
  ])
}

export function useOnboardingJourney(id: Accessor<string>) {
  return useDittoQuery({
    queryKey: () => onboardingJourneyKey(id()),
    url: () => `/api/v5/onboarding/journeys/${encodeURIComponent(id())}`,
    schema: OnboardingJourneySchema,
    enabled: () => !!id(),
    staleTime: 0,
    refetchOnWindowFocus: true,
  })
}

export function useOnboardingMutations() {
  const client = useQueryClient()
  const update = (journey: { id: string }) => {
    void client.invalidateQueries({
      queryKey: onboardingJourneyKey(journey.id),
    })
    void client.invalidateQueries({ queryKey: onboardingJourneysKey })
    return journey
  }
  return {
    create: useMutation(() => ({
      mutationFn: createJourney,
      onSuccess: update,
    })),
    patch: useMutation(() => ({
      mutationFn: patchJourney,
      onSuccess: update,
    })),
    resolve: useMutation(() => ({
      mutationFn: resolveRequirement,
      onSuccess: update,
    })),
    activate: useMutation(() => ({
      mutationFn: activateJourney,
      onSuccess: update,
    })),
  }
}

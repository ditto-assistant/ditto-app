import { createMutation, useQueryClient } from "@tanstack/solid-query"
import type { Accessor } from "solid-js"
import {
  activateJourney,
  createJourney,
  OnboardingJourneySchema,
  patchJourney,
  resolveRequirement,
} from "@/api/onboarding"
import { useDittoQuery } from "@/lib/useDittoQuery"

export const onboardingJourneyKey = (id: string) => ["onboarding-journey", id]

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
    return journey
  }
  return {
    create: createMutation(() => ({
      mutationFn: createJourney,
      onSuccess: update,
    })),
    patch: createMutation(() => ({
      mutationFn: patchJourney,
      onSuccess: update,
    })),
    resolve: createMutation(() => ({
      mutationFn: resolveRequirement,
      onSuccess: update,
    })),
    activate: createMutation(() => ({
      mutationFn: activateJourney,
      onSuccess: update,
    })),
  }
}

import { optimisticMutate } from "@/lib/optimisticMutate"
import { useMutation, useQueryClient } from "@tanstack/solid-query"
import {
  EMPTY_ONBOARDING_PROFILE,
  ONBOARDING_PROFILE_PATH,
  type OnboardingProfile,
  type OnboardingProfilePatch,
  OnboardingProfileSchema,
  patchOnboardingProfile,
} from "@/api/onboardingProfile"
import { useAuth } from "@/hooks/useAuth"
import { rememberOnboardingPatch } from "@/lib/onboardingLocalState"
import {
  untrackedQueryData,
  withCachedQueryData,
} from "@/lib/untrackedQueryData"
import { useDittoQuery } from "@/lib/useDittoQuery"

export const onboardingProfileBaseKey = ["onboarding-profile"] as const

/**
 * The account's onboarding record.
 *
 * Seeded with an empty profile (`initialDataUpdatedAt: 0`) so `.data` is never
 * undefined and no consumer can suspend the shell by reading it; the seed is
 * stale on arrival, so the real fetch always runs. Consumers that must tell
 * "not loaded yet" from "never started" read `settled()`: it only turns true
 * once the server has answered, successfully or not.
 */
export function useOnboardingProfile(
  options: { enabled?: () => boolean } = {}
) {
  const { user } = useAuth()
  const observer = useDittoQuery({
    queryKey: onboardingProfileBaseKey[0],
    url: ONBOARDING_PROFILE_PATH,
    schema: OnboardingProfileSchema,
    initialData: EMPTY_ONBOARDING_PROFILE,
    initialDataUpdatedAt: 0,
    // Tiny payload, and a restored snapshot from before the last write must
    // never decide whether someone is sent back into setup.
    staleTime: 0,
    refetchOnMount: "always",
    retry: 1,
    refetchOnWindowFocus: false,
    enabled: options.enabled,
  })

  const query = withCachedQueryData(observer, () => [
    ...onboardingProfileBaseKey,
    user()?.uid,
  ])
  return {
    query,
    /** The profile, read without registering a Suspense boundary. */
    profile: (): OnboardingProfile =>
      untrackedQueryData(query) ?? EMPTY_ONBOARDING_PROFILE,
    /** True once the server has answered (or failed) at least once. */
    settled: (): boolean => query.dataUpdatedAt > 0 || query.isError,
    /** The endpoint answered with an error (e.g. an older backend: 404). */
    unavailable: (): boolean => query.isError,
  }
}

/**
 * Write the person's answers. Optimistic: the cache reflects the patch at once
 * and a local mirror survives a failed request, so a flaky or older backend can
 * never trap someone in a loop of re-onboarding.
 */
export function usePatchOnboardingProfile() {
  const client = useQueryClient()
  const { user } = useAuth()
  const key = () => [...onboardingProfileBaseKey, user()?.uid ?? ""]

  const apply = (patch: OnboardingProfilePatch) => {
    const uid = user()?.uid ?? ""
    rememberOnboardingPatch(uid, patch)
    const previous = client.getQueryData<OnboardingProfile>(key())
    const base = previous ?? EMPTY_ONBOARDING_PROFILE
    const now = new Date().toISOString()
    client.setQueryData<OnboardingProfile>(
      key(),
      {
        ...base,
        exists: true,
        role: patch.role ?? base.role,
        roleDetail: patch.roleDetail ?? base.roleDetail,
        steps: { ...base.steps, ...(patch.steps ?? {}) },
        completedAt:
          patch.completed === undefined
            ? base.completedAt
            : patch.completed
              ? (base.completedAt ?? now)
              : null,
        dismissedAt:
          patch.dismissed === undefined
            ? base.dismissedAt
            : patch.dismissed
              ? (base.dismissedAt ?? now)
              : null,
      },
      // Keep the server's clock: an optimistic write must not make a stale
      // seed look fresh, or `settled()` would lie.
      { updatedAt: client.getQueryState(key())?.dataUpdatedAt || 1 }
    )
  }
  const mutation = useMutation(() => ({
    mutationFn: (patch: OnboardingProfilePatch) =>
      patchOnboardingProfile(patch),
    onSuccess: (saved: OnboardingProfile) => {
      client.setQueryData(key(), saved)
    },
  }))
  return new Proxy(mutation, {
    get(target, property, receiver) {
      if (property === "mutate")
        return (patch: OnboardingProfilePatch) =>
          optimisticMutate(
            () => {
              apply(patch)
            },
            () => target.mutate(patch)
          )
      return Reflect.get(target, property, receiver)
    },
  })
}

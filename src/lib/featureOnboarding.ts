export type FeatureOnboardingStatus =
  | "unseen"
  | "seen"
  | "dismissed"
  | "completed"

export interface FeatureOnboardingState {
  status: FeatureOnboardingStatus
  revision: number
  updatedAt: string
  seenAt?: string
  dismissedAt?: string
  completedAt?: string
}

export interface FeatureOnboardingDefinition {
  id: string
  revision?: number
}

export type FeatureOnboardingStateMap = Record<string, FeatureOnboardingState>

export const DEFAULT_FEATURE_ONBOARDING_REVISION = 1

export function getFeatureOnboardingRevision(
  feature: FeatureOnboardingDefinition
) {
  return feature.revision ?? DEFAULT_FEATURE_ONBOARDING_REVISION
}

export function shouldShowFeatureOnboarding(
  feature: FeatureOnboardingDefinition,
  state?: FeatureOnboardingState
) {
  if (!state) return true
  return (
    state.revision !== getFeatureOnboardingRevision(feature) ||
    state.status === "unseen"
  )
}

export function createFeatureOnboardingState(
  feature: FeatureOnboardingDefinition,
  status: FeatureOnboardingStatus,
  now: string = new Date().toISOString()
): FeatureOnboardingState {
  return {
    status,
    revision: getFeatureOnboardingRevision(feature),
    updatedAt: now,
    seenAt: status === "seen" ? now : undefined,
    dismissedAt: status === "dismissed" ? now : undefined,
    completedAt: status === "completed" ? now : undefined,
  }
}

export function upsertFeatureOnboardingState(
  states: FeatureOnboardingStateMap,
  feature: FeatureOnboardingDefinition,
  status: FeatureOnboardingStatus,
  now?: string
) {
  return {
    ...states,
    [feature.id]: createFeatureOnboardingState(feature, status, now),
  }
}

export function removeFeatureOnboardingState(
  states: FeatureOnboardingStateMap,
  featureId: string
) {
  const nextStates = { ...states }
  delete nextStates[featureId]
  return nextStates
}

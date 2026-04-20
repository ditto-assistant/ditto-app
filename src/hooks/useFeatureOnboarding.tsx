import { createMemo, createSignal } from "solid-js"
import type {
  FeatureOnboardingDefinition,
  FeatureOnboardingStateMap,
  FeatureOnboardingStatus,
} from "@/lib/featureOnboarding"
import {
  removeFeatureOnboardingState,
  shouldShowFeatureOnboarding,
  upsertFeatureOnboardingState,
} from "@/lib/featureOnboarding"
import {
  useFeatureOnboardingState,
  useSaveFeatureOnboardingState,
} from "./useFeatureOnboardingPreferences"

const STORAGE_KEY = "feature-onboarding-state"

function readFeatureOnboardingState(): FeatureOnboardingStateMap {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw ? (JSON.parse(raw) as FeatureOnboardingStateMap) : {}
  } catch {
    return {}
  }
}

interface OpenFeatureOnboardingOptions {
  force?: boolean
  statusOnOpen?: Extract<
    FeatureOnboardingStatus,
    "seen" | "dismissed" | "completed"
  >
}

/**
 * Generic feature onboarding state for launched features.
 *
 * Use stable feature IDs and bump `revision` when a feature should re-surface
 * after copy or UX changes. The frontend defines eligibility; the backend
 * stores per-user lifecycle state.
 */
export function useFeatureOnboarding() {
  const featureStateQuery = useFeatureOnboardingState()
  const saveFeatureState = useSaveFeatureOnboardingState()
  const [localState, setLocalState] = createSignal<FeatureOnboardingStateMap>(
    readFeatureOnboardingState()
  )

  const mergedState = createMemo<FeatureOnboardingStateMap>(() => ({
    ...(featureStateQuery.data ?? {}),
    ...localState(),
  }))

  const persistState = async (nextState: FeatureOnboardingStateMap) => {
    setLocalState(nextState)
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(nextState))
    } catch (error) {
      console.error("Error saving feature onboarding state locally:", error)
    }

    try {
      await saveFeatureState.mutateAsync(nextState)
    } catch (error) {
      console.error("Error saving feature onboarding state remotely:", error)
    }
  }

  const setFeatureStatus = async (
    feature: FeatureOnboardingDefinition,
    status: FeatureOnboardingStatus
  ) => {
    const nextState = upsertFeatureOnboardingState(
      mergedState(),
      feature,
      status
    )
    await persistState(nextState)
    return nextState[feature.id]
  }

  const resetFeature = async (featureId: string) => {
    const nextState = removeFeatureOnboardingState(mergedState(), featureId)
    await persistState(nextState)
  }

  return {
    get featureState() {
      return mergedState()
    },
    getFeatureState: (featureId: string) => mergedState()[featureId],
    shouldShowFeature: (feature: FeatureOnboardingDefinition) =>
      shouldShowFeatureOnboarding(feature, mergedState()[feature.id]),
    markFeatureUnseen: async (feature: FeatureOnboardingDefinition) =>
      setFeatureStatus(feature, "unseen"),
    markFeatureSeen: async (feature: FeatureOnboardingDefinition) =>
      setFeatureStatus(feature, "seen"),
    dismissFeature: async (feature: FeatureOnboardingDefinition) =>
      setFeatureStatus(feature, "dismissed"),
    completeFeature: async (feature: FeatureOnboardingDefinition) =>
      setFeatureStatus(feature, "completed"),
    resetFeature,
    openFeatureOnboarding: async (
      feature: FeatureOnboardingDefinition,
      open: () => void,
      options: OpenFeatureOnboardingOptions = {}
    ) => {
      const shouldOpen =
        options.force ||
        shouldShowFeatureOnboarding(feature, mergedState()[feature.id])

      if (!shouldOpen) return false

      open()
      if (!options.force) {
        await setFeatureStatus(feature, options.statusOnOpen ?? "seen")
      }
      return true
    },
  }
}

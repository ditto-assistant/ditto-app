import { createSignal } from "solid-js"
import { activeGraphAlias, setActiveGraphAlias } from "@/hooks/activeGraphParam"

export const V2_ONBOARDING_STEP_COUNT = 11

const [v2OnboardingDevEnabled, setV2OnboardingDevEnabled] = createSignal(false)
const [v2OnboardingDevStep, setV2OnboardingDevStepSignal] = createSignal(0)
const [v2OnboardingDevStartedAt, setV2OnboardingDevStartedAt] = createSignal(0)
const [v2OnboardingDevRun, setV2OnboardingDevRun] = createSignal(0)
let graphAliasBeforePreview = "main"

export {
  v2OnboardingDevEnabled,
  v2OnboardingDevRun,
  v2OnboardingDevStartedAt,
  v2OnboardingDevStep,
}

export function setV2OnboardingDevStep(step: number): void {
  const boundedStep = Math.min(V2_ONBOARDING_STEP_COUNT - 1, Math.max(0, step))
  setV2OnboardingDevStepSignal(boundedStep)
}

export function activateV2OnboardingDevMode(): void {
  graphAliasBeforePreview = activeGraphAlias() || "main"
  // A new-user preview needs a writable live composer. Enter the user's Main
  // graph through the existing URL-backed selector instead of bypassing graph
  // permissions or mutating the selected workspace.
  setActiveGraphAlias("main")
  setV2OnboardingDevStartedAt(Date.now())
  setV2OnboardingDevStepSignal(0)
  setV2OnboardingDevRun((run) => run + 1)
  setV2OnboardingDevEnabled(true)
}

export function deactivateV2OnboardingDevMode(): void {
  setV2OnboardingDevEnabled(false)
  setV2OnboardingDevStepSignal(0)
  setV2OnboardingDevStartedAt(0)
  setActiveGraphAlias(graphAliasBeforePreview)
}

import { createSignal } from "solid-js"
import { track } from "@/lib/analytics"

// localStorage keys
const STEP_KEY = "onboardingStep"
const DISMISSED_KEY = "onboardingDismissed"
const TOOLTIPS_SEEN_KEY = "featuresTooltipsSeen"
const MSG_COUNT_KEY = "onboardingMessageCount"

type OnboardingStep = 0 | 1 | 2 | 3 | 4

function readStep(): OnboardingStep {
  const raw = localStorage.getItem(STEP_KEY)
  const n = raw !== null ? parseInt(raw, 10) : 0
  return (isNaN(n) ? 0 : Math.max(0, Math.min(4, n))) as OnboardingStep
}

function readDismissed(): boolean {
  return localStorage.getItem(DISMISSED_KEY) === "true"
}

function readTooltipsSeen(): string[] {
  try {
    return JSON.parse(localStorage.getItem(TOOLTIPS_SEEN_KEY) ?? "[]")
  } catch {
    return []
  }
}

function readMessageCount(): number {
  return parseInt(localStorage.getItem(MSG_COUNT_KEY) ?? "0", 10) || 0
}

// Module-level signals so state is shared across hook instances
const [step, setStep] = createSignal<OnboardingStep>(readStep())
const [dismissed, setDismissed] = createSignal(readDismissed())
const [tooltipsSeen, setTooltipsSeen] =
  createSignal<string[]>(readTooltipsSeen())
const [messageCount, setMessageCount] = createSignal(readMessageCount())

function advance() {
  const next = Math.min(step() + 1, 4) as OnboardingStep
  setStep(next)
  localStorage.setItem(STEP_KEY, String(next))
}

function dismiss() {
  setDismissed(true)
  localStorage.setItem(DISMISSED_KEY, "true")
  track("onboarding", { action: "dismiss", step: step() })
}

function isFeatureSeen(id: string): boolean {
  return tooltipsSeen().includes(id)
}

function markFeatureSeen(id: string) {
  if (isFeatureSeen(id)) return
  const next = [...tooltipsSeen(), id]
  setTooltipsSeen(next)
  localStorage.setItem(TOOLTIPS_SEEN_KEY, JSON.stringify(next))
}

function onMessageSent() {
  const next = messageCount() + 1
  setMessageCount(next)
  localStorage.setItem(MSG_COUNT_KEY, String(next))

  // NOTE: phase-2 advancement (first message) is driven by the messageCount
  // effect in HomeScreen.tsx. Advancing here as well double-counted the first
  // message and skipped a phase, so it is intentionally not done here.

  // Phase 4: power-user hint after 10 messages
  if (next === 10) {
    track("onboarding", { action: "power_user_reached" })
  }
}

export function useOnboarding() {
  return {
    step,
    dismissed,
    messageCount,
    advance,
    dismiss,
    isFeatureSeen,
    markFeatureSeen,
    onMessageSent,
  }
}

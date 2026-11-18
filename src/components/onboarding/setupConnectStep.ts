import type { OnboardingStepResolution } from "@/api/onboardingProfile"
import { SETUP_APPS_STEP } from "@/lib/conversationalOnboarding"

// The setup chat's connect step (DITTO-2778): which recorded step each app
// answers. Google Calendar is neither an inbox nor messaging, so it only
// counts towards the step itself.
const INBOX_APPS: ReadonlySet<string> = new Set(["gmail"])
const MESSAGING_APPS: ReadonlySet<string> = new Set([
  "slack",
  "googlemessages",
  "telegram",
])

/**
 * What finishing the connect step records, from the apps verified connected
 * when the person answered: each decision "completed" when an app for it is
 * connected, "skipped" otherwise.
 */
export function connectStepRecord(
  connected: readonly string[]
): Record<string, OnboardingStepResolution> {
  const decided = (apps: ReadonlySet<string>): OnboardingStepResolution =>
    connected.some((slug) => apps.has(slug)) ? "completed" : "skipped"
  return {
    [SETUP_APPS_STEP]: connected.length > 0 ? "completed" : "skipped",
    inbox: decided(INBOX_APPS),
    messaging: decided(MESSAGING_APPS),
  }
}

/** How the person answered the connect step, or null while it is open. */
export function connectStepAnswer(
  steps: Readonly<Record<string, OnboardingStepResolution>>
): "connected" | "skipped" | null {
  const answer = steps[SETUP_APPS_STEP]
  if (answer === "completed") return "connected"
  if (answer === "skipped") return "skipped"
  return null
}

/**
 * Whether the setup chat is still on its connect step: there are apps to
 * offer (`undefined` while their list loads) and it has not been answered.
 */
export function connectStepOpen(
  apps: readonly unknown[] | undefined,
  steps: Readonly<Record<string, OnboardingStepResolution>>
): boolean {
  if (apps !== undefined && apps.length === 0) return false
  return connectStepAnswer(steps) === null
}

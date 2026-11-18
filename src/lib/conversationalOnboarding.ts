import type { OnboardingProfile } from "@/api/onboardingProfile"

/**
 * The steps of conversational onboarding (DITTO-2676), in the order Ditto
 * asks them. Each is a key of `account_onboarding.steps`, written with
 * `PATCH /api/v5/onboarding/profile` as "completed" or "skipped", and each
 * belongs to a stage of the shell's chrome (src/lib/onboardingStage.ts). A
 * slice that adds a step adds its id here. The connect step also records the
 * backend's own `apps` step (SETUP_APPS_STEP below), which gates no chrome.
 */
export const CONVERSATIONAL_ONBOARDING_STEPS = [
  "terms",
  "inbox",
  "messaging",
  "ai-apps",
  "encryption",
  "agents",
] as const

export type ConversationalOnboardingStep =
  (typeof CONVERSATIONAL_ONBOARDING_STEPS)[number]

/**
 * The step this flow writes, with `terms`, when the person agrees in Ditto's
 * chat. It is what tells this flow's setup record from a terms-only record
 * the retired `/onboarding` setup left behind: that screen also wrote
 * `terms` first, so an account that closed the tab right after it carries
 * the same step without this one.
 */
export const CONVERSATIONAL_ONBOARDING_MARKER = "chat-consent"

/**
 * The setup chat's connect step (DITTO-2778): "completed" when the person
 * finished it with at least one app connected, "skipped" otherwise. It is
 * the backend's own connect-apps step id (onboarding.StepConnectApps), which
 * its setup reminders read. The step also records `inbox` and `messaging`
 * from the apps that were connected; it does not decide `ai-apps`.
 */
export const SETUP_APPS_STEP = "apps"

/**
 * Whether an account belongs in conversational onboarding.
 *
 * - An account that has never accepted any Terms version is new, and is in.
 * - Otherwise only a setup record this flow wrote keeps it in: one that is
 *   neither completed nor dismissed and carries the flow's marker step.
 *   Records other code wrote (a visit's landing context, the retired
 *   multi-step setup, a paid-ad cross-tool setup) never carry it, so an
 *   established account is never dropped back into first-run.
 */
export function inConversationalOnboarding(input: {
  /** tos-status `ever_accepted`; undefined when the backend did not say. */
  everAcceptedTerms: boolean | undefined
  profile: Pick<OnboardingProfile, "exists" | "steps">
  /** Completed or dismissed, on the server or in this browser. */
  finished: boolean
}): boolean {
  if (input.finished) return false
  if (input.everAcceptedTerms === false) return true
  if (!input.profile.exists) return false
  return input.profile.steps[CONVERSATIONAL_ONBOARDING_MARKER] === "completed"
}

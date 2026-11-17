import type { OnboardingProfile } from "@/api/onboardingProfile"

/**
 * The steps of conversational onboarding (DITTO-2676), in the order Ditto
 * asks them. Each is a key of `account_onboarding.steps`, written with
 * `PATCH /api/v5/onboarding/profile` as "completed" or "skipped". A slice that
 * adds a step adds its id here.
 */
export const CONVERSATIONAL_ONBOARDING_STEPS = [
  "terms",
  "inbox",
  "messaging",
  "ai-apps",
  "encryption",
  "agents",
] as const

const STEP_IDS: ReadonlySet<string> = new Set(CONVERSATIONAL_ONBOARDING_STEPS)

/**
 * Whether an account belongs in conversational onboarding.
 *
 * - An account that has never accepted any Terms version is new, and is in.
 * - Otherwise only a setup record this flow wrote keeps it in: one that
 *   exists, is neither completed nor dismissed, has the Terms recorded, and
 *   holds no step but this flow's own. The flow writes `terms` the moment the
 *   person agrees, so its records always have it.
 *
 * The step check is what keeps established accounts out. Other code also
 * writes unfinished records: a visit with landing context (`acquisition`
 * only, no steps) and the retired multi-step setup (`role`, `handle`, `done`,
 * `ct-*`). Either would otherwise drop someone with years of history back
 * into first-run.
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
  const ids = Object.keys(input.profile.steps)
  return (
    input.profile.steps.terms === "completed" &&
    ids.every((id) => STEP_IDS.has(id))
  )
}

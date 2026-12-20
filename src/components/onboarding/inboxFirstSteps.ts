import type { OnboardingStepResolution } from "@/api/onboardingProfile"

/** The flag of the suggested-agents roster, the last setup step (DITTO-2785). */
export const SUGGEST_AGENTS_FLAG = "suggest_agents"

const resolved = (
  steps: Readonly<Record<string, OnboardingStepResolution>>,
  id: string
) => steps[id] === "completed" || steps[id] === "skipped"

/** The first connector decision ends guided setup. Later offers are optional. */
export function inboxFirstSetupAnswered(
  steps: Readonly<Record<string, OnboardingStepResolution>>
): boolean {
  return resolved(steps, "inbox")
}

/**
 * Whether inbox-first setup has finished the email/calendar (and conditional
 * messaging) step(s) and is waiting on the optional memory encryption step.
 * Used to deliver `onboarding.encryption_offer` (or settle it as skipped when
 * unavailable) for accounts resuming mid-setup in Main where InboxFirstSetup is
 * no longer mounted.
 */
export function needsEncryptionOffer(
  steps: Readonly<Record<string, OnboardingStepResolution>>
): boolean {
  if (!resolved(steps, "inbox")) return false
  if (steps.inbox === "skipped" && !resolved(steps, "messaging")) return false
  return !resolved(steps, "encryption") && !resolved(steps, "agents")
}

/**
 * The `agents` step an answer on a suggested team records during setup, or
 * null when the record already says as much (DITTO-2985). An added agent
 * completes it; Not now skips it, unless an agent was already added. Any
 * roster counts, not only the setup chat's own: Ditto can draft a second
 * team in an ordinary turn, and an answer there is the same answer.
 */
export function agentsStepFor(
  current: OnboardingStepResolution | undefined,
  answer: "added" | "dismissed"
): OnboardingStepResolution | null {
  if (current === "completed") return null
  const next = answer === "added" ? "completed" : "skipped"
  return current === next ? null : next
}

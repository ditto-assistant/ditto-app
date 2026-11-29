import type { OnboardingStepResolution } from "@/api/onboardingProfile"

/** The flag of the suggested-agents roster, the last setup step (DITTO-2785). */
export const SUGGEST_AGENTS_FLAG = "suggest_agents"

const resolved = (
  steps: Readonly<Record<string, OnboardingStepResolution>>,
  id: string
) => steps[id] === "completed" || steps[id] === "skipped"

/**
 * Whether inbox-first setup (DITTO-2777, DITTO-2779) has every answer it asks
 * for, in its order: email/calendar (Gmail or Google Calendar connected, or
 * "No, I'm good"); after a no, the chat apps; then optional memory encryption
 * (set up or skipped for now). Accounts already mid-setup from the earlier
 * agents-last flow also finish once `agents` is resolved. Until then setup
 * stays open, and with it the onboarding guide in Ditto's turns (DITTO-2782),
 * however many messages the person sends in between. Skip setup ends it at
 * any point.
 */
export function inboxFirstSetupAnswered(
  steps: Readonly<Record<string, OnboardingStepResolution>>,
  _options?: { agentsOffered?: boolean }
): boolean {
  if (!resolved(steps, "inbox")) return false
  if (steps.inbox === "skipped" && !resolved(steps, "messaging")) return false
  return resolved(steps, "encryption") || resolved(steps, "agents")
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

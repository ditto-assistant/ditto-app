import type { OnboardingStepResolution } from "@/api/onboardingProfile"

/** The flag of the suggested-agents roster, the last setup step (DITTO-2785). */
export const SUGGEST_AGENTS_FLAG = "suggest_agents"

const resolved = (
  steps: Readonly<Record<string, OnboardingStepResolution>>,
  id: string
) => steps[id] === "completed" || steps[id] === "skipped"

/**
 * Whether inbox-first setup (DITTO-2777) has every answer it asks for, in its
 * order: the inbox (Gmail connected, or "No, I'm good"); after a no, the chat
 * apps; then the suggested agents, when the account is offered them (an
 * added agent or Not now on the roster records that step). Until then setup
 * stays open, and with it the onboarding guide in Ditto's turns (DITTO-2782),
 * however many messages the person sends in between. Skip setup ends it at
 * any point.
 */
export function inboxFirstSetupAnswered(
  steps: Readonly<Record<string, OnboardingStepResolution>>,
  options: { agentsOffered: boolean }
): boolean {
  if (!resolved(steps, "inbox")) return false
  if (steps.inbox === "skipped" && !resolved(steps, "messaging")) return false
  return !options.agentsOffered || resolved(steps, "agents")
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

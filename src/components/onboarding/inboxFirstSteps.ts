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

/** Paths a brand-new account lands on; deep links elsewhere are respected. */
const HOME_PATHS = new Set(["/", "/chat", "/chats"])

export type OnboardingGateDecision =
  | { kind: "wait" }
  | { kind: "stay" }
  | { kind: "onboarding" }
  | { kind: "terms"; returnTo: string }

/**
 * Pure decision for the gate, so every branch is testable without a router.
 *
 * - Terms not accepted → onboarding. An established account (finished setup,
 *   or already has conversations), or anyone arriving on a deep link, only
 *   accepts the terms and returns to where they were going.
 * - Terms accepted, setup never finished, no conversations yet, on a home
 *   path → onboarding. An account with history is never pulled into setup.
 */
export function decideOnboardingGate(input: {
  tosKnown: boolean
  tosAccepted: boolean
  profileSettled: boolean
  finished: boolean
  conversationCount: number | null
  path: string
  search: string
}): OnboardingGateDecision {
  if (!input.tosKnown || !input.profileSettled) return { kind: "wait" }
  const home = HOME_PATHS.has(input.path)
  const here = input.path + input.search
  if (!input.tosAccepted) {
    // A deep link (an invite, a settings page) keeps its destination: accept
    // the terms and go there. Full setup waits for the next visit home.
    if (input.finished || !home) return { kind: "terms", returnTo: here }
    if (input.conversationCount === null) return { kind: "wait" }
    return input.conversationCount > 0
      ? { kind: "terms", returnTo: here }
      : { kind: "onboarding" }
  }
  if (input.finished || !home) return { kind: "stay" }
  if (input.conversationCount === null) return { kind: "wait" }
  return input.conversationCount === 0
    ? { kind: "onboarding" }
    : { kind: "stay" }
}

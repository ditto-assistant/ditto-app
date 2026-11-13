/** Paths a brand-new account lands on; deep links elsewhere are respected. */
const HOME_PATHS = new Set(["/", "/chat", "/chats"])

export type OnboardingGateDecision =
  | { kind: "wait" }
  | { kind: "stay" }
  /** The welcome modal; `needsTerms` when it must also collect consent. */
  | { kind: "onboarding"; needsTerms: boolean }
  | { kind: "terms"; returnTo: string }
  /** Resume a paid-ad visitor's unfinished cross-tool setup on /onboarding. */
  | { kind: "cross-tool" }

/**
 * Pure decision for the gate, so every branch is testable without a router.
 *
 * - Terms not accepted → the welcome modal, which collects them. An
 *   established account (finished setup, or already has conversations), or
 *   anyone arriving on a deep link, only accepts the terms on `/onboarding`
 *   and returns to where they were going.
 * - Terms accepted, setup never finished, no conversations yet, on a home
 *   path → the welcome modal. An account with history never sees it.
 * - An account that arrived from a paid ad and has not finished (or skipped)
 *   that setup → back to /onboarding from a home path, which also collects
 *   the Terms if they are still owed (DITTO-2748).
 */
export function decideOnboardingGate(input: {
  tosKnown: boolean
  tosAccepted: boolean
  profileSettled: boolean
  finished: boolean
  conversationCount: number | null
  path: string
  search: string
  /** The account has an unfinished paid-ad cross-tool setup. */
  crossTool?: boolean
}): OnboardingGateDecision {
  if (!input.tosKnown || !input.profileSettled) return { kind: "wait" }
  const home = HOME_PATHS.has(input.path)
  const here = input.path + input.search
  if (input.crossTool && !input.finished && home) return { kind: "cross-tool" }
  if (!input.tosAccepted) {
    // A deep link (an invite, a settings page) keeps its destination: accept
    // the terms and go there. Full setup waits for the next visit home.
    if (input.finished || !home) return { kind: "terms", returnTo: here }
    if (input.conversationCount === null) return { kind: "wait" }
    return input.conversationCount > 0
      ? { kind: "terms", returnTo: here }
      : { kind: "onboarding", needsTerms: true }
  }
  if (input.finished || !home) return { kind: "stay" }
  if (input.conversationCount === null) return { kind: "wait" }
  return input.conversationCount === 0
    ? { kind: "onboarding", needsTerms: false }
    : { kind: "stay" }
}

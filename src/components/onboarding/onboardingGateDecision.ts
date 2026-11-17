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
   * Conversational onboarding: Ditto's main chat asks for consent (when it is
   * still owed) and carries setup. No modal.
   */
  | { kind: "conversational" }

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
 * - With conversational onboarding on, on a home path: an account that has
 *   never accepted any Terms and has no conversations, or one already in
 *   that flow with the Terms accepted, is met in Ditto's chat instead of the
 *   modal. Everything else (an established account owing a new Terms
 *   version, a deep link, an account with history) is decided as before.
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
  /** The conversational_onboarding flag is on for this account. */
  conversational?: boolean
  /** See inConversationalOnboarding. */
  inConversationalOnboarding?: boolean
  /** tos-status says this account has never accepted any Terms version. */
  neverAcceptedTerms?: boolean
}): OnboardingGateDecision {
  if (!input.tosKnown || !input.profileSettled) return { kind: "wait" }
  const home = HOME_PATHS.has(input.path)
  const here = input.path + input.search
  if (input.crossTool && !input.finished && home) return { kind: "cross-tool" }
  if (
    input.conversational &&
    input.inConversationalOnboarding &&
    home &&
    !input.finished
  ) {
    // Already agreed in this flow: carry on in the chat, history or not.
    if (input.tosAccepted) return { kind: "conversational" }
    // Owing a newer version mid-setup is a re-acceptance: /onboarding, as
    // for every established account.
    if (input.neverAcceptedTerms) {
      if (input.conversationCount === null) return { kind: "wait" }
      // A never-accepted account with history predates the Terms; it accepts
      // them on /onboarding like any established account.
      if (input.conversationCount === 0) return { kind: "conversational" }
    }
  }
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

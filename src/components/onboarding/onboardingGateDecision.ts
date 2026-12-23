import { isKnownViewPath } from "@/lib/viewRoutes"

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
   * An account that accepted an earlier Terms version owes the current one:
   * Ditto's chat shows only the consent card, nothing of setup.
   */
  | { kind: "reconsent" }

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
 * - With conversational onboarding on there is no welcome modal. On a home
 *   path, an account that has never accepted any Terms and has no
 *   conversations, or one already in that flow, is met in Ditto's chat; one
 *   that accepted an earlier Terms version and owes the current one sees
 *   only the consent card there. Deep links and an account that never
 *   accepted but has history accept on `/onboarding`, as before; anyone else
 *   stays.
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
  /** tos-status says it accepted an earlier version, not the current one. */
  reacceptance?: boolean
}): OnboardingGateDecision {
  if (!input.tosKnown || !input.profileSettled) return { kind: "wait" }
  const home = HOME_PATHS.has(input.path)
  const here = input.path + input.search
  if (input.crossTool && !input.finished && home) return { kind: "cross-tool" }
  // An account in chat setup comes back to it from any of the app's own
  // surfaces: a reload on Files, a link to Settings, an old chat. Setup never
  // leaves the chat (DITTO-2778). Other links (an invite) keep their place.
  const setupHome =
    home ||
    (!!input.inConversationalOnboarding &&
      !input.finished &&
      isKnownViewPath(input.path))
  if (input.conversational && setupHome) {
    if (input.inConversationalOnboarding && !input.finished) {
      // Agreed in this flow before: carry on in the chat, history or not.
      // A newer Terms version is asked for there first.
      if (!input.neverAcceptedTerms) return { kind: "conversational" }
      if (input.conversationCount === null) return { kind: "wait" }
      // A never-accepted account with history predates the Terms; it accepts
      // them on /onboarding like any established account.
      if (input.conversationCount === 0) return { kind: "conversational" }
    } else if (input.reacceptance) {
      return { kind: "reconsent" }
    }
  }
  if (!input.tosAccepted) {
    // A deep link (an invite, a settings page) keeps its destination: accept
    // the terms and go there. Full setup waits for the next visit home.
    if (input.finished || !home) return { kind: "terms", returnTo: here }
    // No welcome modal with conversational onboarding on.
    if (input.conversational) return { kind: "terms", returnTo: here }
    if (input.conversationCount === null) return { kind: "wait" }
    return input.conversationCount > 0
      ? { kind: "terms", returnTo: here }
      : { kind: "onboarding", needsTerms: true }
  }
  if (input.finished || !home) return { kind: "stay" }
  // No welcome modal with conversational onboarding on: an account outside
  // the flow simply stays in the app.
  if (input.conversational) return { kind: "stay" }
  if (input.conversationCount === null) return { kind: "wait" }
  return input.conversationCount === 0
    ? { kind: "onboarding", needsTerms: false }
    : { kind: "stay" }
}

/** The conversational setup mode the gate chose for an account. */
export type GateConversationalMode = "onboarding" | "reconsent"

/**
 * Whether a settled gate decision for `uid` should be acted on. The gate
 * decides once per account per mount: any account it already decided is
 * ignored, including after switching away and back, while an account it has
 * not decided for (an in-app switch, with the gate still mounted) gets its
 * own decision and settlement.
 */
export function isNewGateDecision(
  decidedUids: ReadonlySet<string>,
  uid: string
): boolean {
  return uid !== "" && !decidedUids.has(uid)
}

/**
 * The conversational setup mode a gate decision asks for, or null when the
 * decision is not Ditto's chat setup.
 */
export function conversationalModeFor(
  kind: string
): GateConversationalMode | null {
  if (kind === "conversational") return "onboarding"
  if (kind === "reconsent") return "reconsent"
  return null
}

/**
 * What the gate does with a settled result for `uid`, given the mode the
 * account's FRESH decision asks for.
 * - `decide`: first result for this account in the mount; run the decision.
 * - `restore`: an account decided earlier in the mount whose fresh decision
 *   still asks for Ditto's chat setup (a switch away moved the setup to
 *   another account); reopen it without repeating one-time effects.
 * - `ignore`: decided earlier and the fresh decision is anything else
 *   (finished, stay, the welcome): nothing is restored or repeated.
 */
export function nextGateAction(
  decidedUids: ReadonlySet<string>,
  uid: string,
  freshMode: GateConversationalMode | null
):
  | { kind: "decide" }
  | { kind: "restore"; mode: GateConversationalMode }
  | { kind: "ignore" } {
  if (isNewGateDecision(decidedUids, uid)) return { kind: "decide" }
  if (uid === "" || !freshMode) return { kind: "ignore" }
  return { kind: "restore", mode: freshMode }
}

/**
 * Whether an ignored repeat result should clear the account's stage hint.
 * Only when the account has just come back from a switch AND its setup has
 * finished (it finished while switched away). A refetch for the account on
 * screen, or a deep link while its setup is unfinished, keeps the hint, so
 * setup chrome stays held.
 */
export function clearsStageHintOnRepeat(input: {
  returning: boolean
  finished: boolean
}): boolean {
  return input.returning && input.finished
}

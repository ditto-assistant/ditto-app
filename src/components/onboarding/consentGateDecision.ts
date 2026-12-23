import { getAPIBaseURL, trustedLinkAPIBaseURL } from "@/lib/apiBase"

/**
 * Whether a page's link names a different, trusted backend than this app's
 * own (the OAuth consent page's `_api_base`, for staging and preview lanes).
 * The app's consent status then describes another backend's account record,
 * so ConsentGate leaves the page alone; that backend's own gate still holds.
 */
export function linkNamesOtherAPIBase(
  search: string,
  ownBase: string = getAPIBaseURL()
): boolean {
  const named = trustedLinkAPIBaseURL(
    new URLSearchParams(search).get("_api_base")
  )
  return !!named && named !== ownBase
}

export type ConsentGateDecision =
  /** Not known yet: show a loader, render nothing that could mint or link. */
  | "wait"
  /** Render the page. */
  | "open"
  /** Show the Terms + AI processing step first. */
  | "consent"

/**
 * Pure decision for ConsentGate (DITTO-2772), so every branch is testable
 * without a router or queries.
 *
 * - Signed out: the page under the gate signs the person in (each one already
 *   does), and the gate decides again once they are.
 * - Signed in: the page opens only when both the current Terms and the current
 *   AI processing notice are accepted. A failed lookup asks for consent rather
 *   than opening: the step itself reports a load error and retries, and
 *   recording consent again is harmless.
 */
export function decideConsentGate(input: {
  authLoading: boolean
  signedIn: boolean
  /** The Terms status and the current Terms both answered. */
  termsKnown: boolean
  termsAccepted: boolean
  termsError: boolean
  /** The AI consent status answered (successfully or not). */
  aiKnown: boolean
  aiAccepted: boolean
}): ConsentGateDecision {
  if (input.authLoading) return "wait"
  if (!input.signedIn) return "open"
  if (input.termsAccepted && input.aiAccepted) return "open"
  if (input.termsError) return "consent"
  if (!input.termsKnown || !input.aiKnown) return "wait"
  return "consent"
}

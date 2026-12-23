/**
 * How Ditto records the one consent its checkbox asks for: the current Terms
 * of Service, then the AI processing notice (DITTO-2772). The backend's
 * consent gate (pkg/services/consentgate) admits an account only once both
 * are on record.
 *
 * useAcceptTerms runs it with the app's queries; the separate auth site
 * (apps/auth) runs it on its server with the same requests (DITTO-2792). It
 * holds no transport of its own, so both record exactly the same consent.
 *
 * A step already on record is skipped: a save that outlived its deadline can
 * still land, and the backend refuses a second Terms acceptance once one is
 * recorded. Resolves once both are recorded; throws when one is not.
 */
export async function recordTermsAndAIConsent(steps: {
  /** Read after any earlier attempt settled, never cached by the caller. */
  termsAccepted: () => boolean
  /** Resolves false when the backend did not record the Terms. */
  acceptTerms: () => Promise<boolean>
  aiAccepted: () => boolean
  acceptAI: () => Promise<unknown>
}): Promise<void> {
  if (!steps.termsAccepted()) {
    const ok = await steps.acceptTerms()
    if (!ok) throw new Error("Failed to record terms acceptance")
  }
  if (!steps.aiAccepted()) await steps.acceptAI()
}

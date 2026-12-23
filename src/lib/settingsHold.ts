import { createSignal } from "solid-js"

/**
 * While an account is in conversational onboarding, general Settings entry
 * points stay shut (DITTO-2778): app connections happen in chat cards, in-place
 * dialogs and OAuth pop-outs that come back to the same chat. requestSettings
 * checks this; visible Settings entries are hidden by stage as well, so no
 * button is left that does nothing.
 *
 * After Terms consent is accepted, explicit Billing (`usage`) and out-of-usage
 * recovery requests can still open Settings without dismissing setup so a
 * zero-credit account can add credits (including Pay with TAO), subscribe, or
 * add an API key and return straight to onboarding. Before consent is accepted
 * (`settingsHeldForConsent`), Settings stays shut unconditionally.
 *
 * conversationalOnboardingState owns it; it holds no hooks so the surface
 * plumbing can read it without pulling in auth.
 */
const [held, setHeld] = createSignal(false)
const [heldForConsent, setHeldForConsent] = createSignal(false)

export const settingsHeld = held
export const settingsHeldForConsent = heldForConsent

/** conversationalOnboardingState only. */
export const setSettingsHeld = (
  value: boolean,
  options?: { awaitingConsent?: boolean }
): void => {
  setHeld(value)
  setHeldForConsent(value && Boolean(options?.awaitingConsent))
}

type HeldRequest = (tab: string | undefined) => void
let heldRequest: HeldRequest | null = null

/**
 * Who answers a Settings request made while held, so an action that still
 * asks for Settings (a failed prompt's "Manage provider keys", say) is told
 * why nothing opened and offered the way out, instead of doing nothing.
 * Returns the unregister.
 */
export function answerHeldSettingsRequests(handler: HeldRequest): () => void {
  heldRequest = handler
  return () => {
    if (heldRequest === handler) heldRequest = null
  }
}

/** requestSettings only: a request arrived while held. */
export function noteHeldSettingsRequest(tab: string | undefined): void {
  heldRequest?.(tab)
}

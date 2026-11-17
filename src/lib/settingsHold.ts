import { createSignal } from "solid-js"

/**
 * While an account is in conversational onboarding, nothing opens Settings
 * (DITTO-2778): app connections happen in chat cards, in-place dialogs and
 * OAuth pop-outs that come back to the same chat. requestSettings is the one
 * way onto the Settings surface, so it checks this; the visible entry points
 * are hidden by stage as well, so no button is left that does nothing.
 *
 * conversationalOnboardingState owns it; it holds no hooks so the surface
 * plumbing can read it without pulling in auth.
 */
const [held, setHeld] = createSignal(false)

export const settingsHeld = held

/** conversationalOnboardingState only. */
export const setSettingsHeld = (value: boolean): void => {
  setHeld(value)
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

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

import { createSignal } from "solid-js"
import { requestSettings } from "@/hooks/useHomeScreen"

// Bring-your-own provider keys decide which model runs and who pays, so they
// live on Customize > Models beside the billing source (DITTO-2127). Callers
// that used to send people to Plans & usage for a key open them here instead.
const [revealPending, setRevealPending] = createSignal(false)

/** True from a reveal request until the keys section has shown itself. */
export const providerKeysRevealPending = revealPending

/** Called by the keys section once it is open and in view. */
export function finishProviderKeysReveal(): void {
  setRevealPending(false)
}

/** Open Customize > Models with its provider keys expanded and in view. */
export function openProviderKeys(): void {
  setRevealPending(true)
  requestSettings("models")
}

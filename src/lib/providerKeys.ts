import { createSignal } from "solid-js"
import { requestSettings } from "@/hooks/useHomeScreen"

// Bring-your-own provider keys decide which model runs and who pays, so they
// live on Customize > Models beside the billing source (DITTO-2127). Callers
// that used to send people to Plans & usage for a key open them here instead.
const [revealPending, setRevealPending] = createSignal(false)
// A request the Models page never shows (the leave guard cancelled the
// navigation, or the section was not mounted) expires instead of opening the
// keys on some later, unrelated visit.
const REVEAL_TTL_MS = 10_000
let revealTimer: ReturnType<typeof setTimeout> | undefined

/** True from a reveal request until the keys section has shown itself. */
export const providerKeysRevealPending = revealPending

/** Called by the keys section once it is open and in view. */
export function finishProviderKeysReveal(): void {
  clearTimeout(revealTimer)
  setRevealPending(false)
}

/** Open Customize > Models with its provider keys expanded and in view. */
export function openProviderKeys(): void {
  clearTimeout(revealTimer)
  setRevealPending(true)
  revealTimer = setTimeout(() => setRevealPending(false), REVEAL_TTL_MS)
  requestSettings("models")
}

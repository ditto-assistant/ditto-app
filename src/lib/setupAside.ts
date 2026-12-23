import { createSignal } from "solid-js"

/**
 * What the setup chat shows in place of Settings (DITTO-2778). During
 * conversational onboarding a held Settings request that has an answer
 * inside the chat opens it there instead: Settings › Models' provider keys
 * become a card at the end of the setup chat.
 *
 * `request` counts the asks, so a second one while the card is already open
 * brings it back into view.
 */
export type SetupAsideKind = "provider-keys"

const [aside, setAside] = createSignal<{
  kind: SetupAsideKind
  request: number
  provider?: string
} | null>(null)
let requests = 0

/** The aside the setup chat shows, or null. */
export const setupAside = aside

/** ConversationalOnboardingController only: a held request it answers. */
export function openSetupAside(kind: SetupAsideKind, provider?: string): void {
  requests += 1
  setAside({ kind, request: requests, provider })
}

/** The aside's own Done, and setup ending. */
export function closeSetupAside(): void {
  setAside(null)
}

// The last ask the card took focus for. A remount of the setup chat with the
// card still open is not a new ask, and must not move focus or scroll.
let focusedRequest = 0

/** SetupConversation only: true once for each ask. */
export function takeSetupAsideFocus(request: number): boolean {
  if (request <= focusedRequest) return false
  focusedRequest = request
  return true
}

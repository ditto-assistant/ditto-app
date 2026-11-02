import { createSignal } from "solid-js"

export type ChatSearchMediaTab = "messages" | "media" | "files"

const [requestedTab, setRequestedTab] = createSignal<ChatSearchMediaTab>()
const [focusRequest, setFocusRequest] = createSignal(0)
// One focus per header press: a panel mounted later (Chat details opened
// from its own button) must not take focus for an old request.
let focusPending = false

/**
 * The header's search button opens Chat details on the search panel with its
 * field focused (DITTO-1996), the way iMessage's details open on search. Kept
 * apart from the panel so the header does not load it.
 */
export function requestChatSearch(tab: ChatSearchMediaTab = "messages"): void {
  setRequestedTab(tab)
  focusPending = true
  setFocusRequest((count) => count + 1)
}

/** True once per header press, for the panel that answers it. */
export function takeChatSearchFocus(): boolean {
  const pending = focusPending
  focusPending = false
  return pending
}

export { focusRequest, requestedTab, setRequestedTab }

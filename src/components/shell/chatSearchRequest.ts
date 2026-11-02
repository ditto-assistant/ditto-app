import { createSignal } from "solid-js"

export type ChatSearchMediaTab = "messages" | "media" | "files"

let requestedTab: ChatSearchMediaTab = "messages"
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
  requestedTab = tab
  focusPending = true
  setFocusRequest((count) => count + 1)
}

/**
 * The tab a header press asked for, once, for the panel that answers it;
 * undefined when there is no unanswered press. Consuming it clears both the
 * focus and the tab, so a later mount opens on its own default.
 */
export function takeChatSearchRequest(): ChatSearchMediaTab | undefined {
  if (!focusPending) return undefined
  focusPending = false
  const tab = requestedTab
  requestedTab = "messages"
  return tab
}

export { focusRequest }

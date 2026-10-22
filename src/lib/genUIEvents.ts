import type { ComposeSubmitReceipt } from "@/contexts/ComposeContext"
import type { A2UIClientAction } from "@/components/chat-message/genUIProtocol"

const GEN_UI_RESPOND_EVENT = "ditto:gen-ui-respond"

export type GenUIResponseRequest = {
  uiId: string
  actionId: string
  response: string
  a2uiAction: A2UIClientAction
  /** Stable card-session target captured when the A2UI control was rendered. */
  sessionId?: string
  /** Card identity for provenance: the sent bubble links back to its card. */
  cardTitle?: string
  actionLabel?: string
}

type GenUIResponseEventDetail = GenUIResponseRequest & {
  handled: boolean
  complete: (receipt: ComposeSubmitReceipt) => void
}

export function requestGenUIResponse(
  request: GenUIResponseRequest
): Promise<ComposeSubmitReceipt> {
  return new Promise((resolve) => {
    const detail: GenUIResponseEventDetail = {
      ...request,
      handled: false,
      complete: resolve,
    }
    window.dispatchEvent(
      new CustomEvent<GenUIResponseEventDetail>(GEN_UI_RESPOND_EVENT, {
        detail,
      })
    )
    if (!detail.handled) {
      resolve({
        status: "unavailable",
        reason: "The active composer is not ready.",
      })
    }
  })
}

/**
 * Register a handler for card responses.
 *
 * `claims` lets a surface take only the cards it owns. Without it the first
 * registered listener swallowed every response, so a card rendered outside the
 * chat composer — the Search panel, for instance — had no way to be answered:
 * the chat listener either claimed it and sent it to the wrong place, or was
 * not mounted at all and the user got "The active composer is not ready."
 * A handler that does not claim an event leaves it for the next listener.
 */
export function onGenUIResponse(
  handler: (request: GenUIResponseRequest) => Promise<ComposeSubmitReceipt>,
  claims?: (request: GenUIResponseRequest) => boolean
): () => void {
  const listener = (event: Event): void => {
    const detail = (event as CustomEvent<GenUIResponseEventDetail>).detail
    if (!detail || detail.handled) return
    if (claims && !claims(detail)) return
    detail.handled = true
    void Promise.resolve()
      .then(() => handler(detail))
      .then(detail.complete)
      .catch((error: unknown) => {
        detail.complete({
          status: "failed",
          reason:
            error instanceof Error
              ? error.message
              : "Ditto could not send that response.",
        })
      })
  }
  window.addEventListener(GEN_UI_RESPOND_EVENT, listener)
  return () => window.removeEventListener(GEN_UI_RESPOND_EVENT, listener)
}

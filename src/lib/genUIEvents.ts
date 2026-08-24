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

export function onGenUIResponse(
  handler: (request: GenUIResponseRequest) => Promise<ComposeSubmitReceipt>
): () => void {
  const listener = (event: Event): void => {
    const detail = (event as CustomEvent<GenUIResponseEventDetail>).detail
    if (!detail || detail.handled) return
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

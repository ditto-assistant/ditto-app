import type { ComposeSubmitReceipt } from "@/contexts/ComposeContext"

/**
 * "Retry" on a reply that was cut off: the chat message asks the mounted
 * composer to send the original prompt again. Same window-event transport as
 * errorFeedback, so the resend takes the composer's normal path (auth,
 * queueing, optimistic rows) and leaves whatever the person is typing alone.
 */
const RETRY_REPLY_EVENT = "ditto:retry-reply"

export type RetryReplyRequest = {
  prompt: string
  /** Called when the resend draws its own row. */
  onSending?: () => void
}

type Detail = RetryReplyRequest & {
  handled: boolean
  complete: (receipt: ComposeSubmitReceipt) => void
}

export function requestRetryReply(
  request: RetryReplyRequest
): Promise<ComposeSubmitReceipt> {
  return new Promise((resolve) => {
    const detail: Detail = { ...request, handled: false, complete: resolve }
    window.dispatchEvent(new CustomEvent<Detail>(RETRY_REPLY_EVENT, { detail }))
    if (!detail.handled)
      resolve({ status: "unavailable", reason: "The composer is not ready." })
  })
}

/** Registered by the chat composer. Returns an unsubscribe function. */
export function onRetryReplyRequest(
  handler: (request: RetryReplyRequest) => Promise<ComposeSubmitReceipt>
): () => void {
  const listener = (event: Event): void => {
    const detail = (event as CustomEvent<Detail>).detail
    if (!detail || detail.handled) return
    detail.handled = true
    void Promise.resolve()
      .then(() => handler(detail))
      .then(detail.complete)
      .catch(() => {
        // Not "failed": the composer reports those itself, and a throw is silent.
        detail.complete({
          status: "unavailable",
          reason: "Could not reach Ditto.",
        })
      })
  }
  window.addEventListener(RETRY_REPLY_EVENT, listener)
  return () => window.removeEventListener(RETRY_REPLY_EVENT, listener)
}

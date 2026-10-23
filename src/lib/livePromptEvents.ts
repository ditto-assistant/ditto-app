import type { ComposeSubmitReceipt } from "@/contexts/ComposeContext"

/**
 * Live Mode asks the chat composer to send a message on the user's behalf.
 *
 * When the user tells Live Mode "ask the research agent to …", the message has
 * to land in that agent's feed as the user's own message, through the same
 * submit path as typing it: auth, consent, graph targeting, queueing,
 * optimistic rows and streaming. Transport mirrors genUIEvents and
 * errorFeedback: a window event the mounted composer claims, submitting the
 * text while setting aside and restoring whatever the person had typed.
 */

const LIVE_PROMPT_EVENT = "ditto:live-prompt"

export type LivePromptRequest = {
  text: string
  /** The thread the message must land in; omit for the open draft target. */
  threadId?: string
}

type Detail = LivePromptRequest & {
  handled: boolean
  complete: (receipt: ComposeSubmitReceipt) => void
}

export function requestLivePrompt(
  request: LivePromptRequest
): Promise<ComposeSubmitReceipt> {
  return new Promise((resolve) => {
    const detail: Detail = { ...request, handled: false, complete: resolve }
    window.dispatchEvent(new CustomEvent<Detail>(LIVE_PROMPT_EVENT, { detail }))
    if (!detail.handled) {
      resolve({ status: "unavailable", reason: "The composer is not ready." })
    }
  })
}

/** Registered by the chat composer. Returns an unsubscribe function. */
export function onLivePromptRequest(
  handler: (request: LivePromptRequest) => Promise<ComposeSubmitReceipt>
): () => void {
  const listener = (event: Event): void => {
    const detail = (event as CustomEvent<Detail>).detail
    if (!detail || detail.handled) return
    detail.handled = true
    void Promise.resolve()
      .then(() => handler(detail))
      .then(detail.complete)
      .catch(() => {
        detail.complete({ status: "failed", reason: "Could not reach Ditto." })
      })
  }
  window.addEventListener(LIVE_PROMPT_EVENT, listener)
  return () => window.removeEventListener(LIVE_PROMPT_EVENT, listener)
}

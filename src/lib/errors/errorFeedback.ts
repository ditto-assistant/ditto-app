import type { ComposeSubmitReceipt } from "@/contexts/ComposeContext"
import { formatErrorDetails, type UserFacingError } from "./userFacingError"

/**
 * "Send feedback" on an error asks the current agent to draft a report.
 *
 * The app does not file anything itself: it sends the agent one message with
 * the error reference, and the agent calls `file_feedback_for_team`, which
 * proposes a draft card the person reviews, edits and sends. The backend
 * resolves the reference against error_events, so the report carries what
 * actually broke without the app ever holding it.
 *
 * Transport mirrors genUIEvents: a window event that the mounted composer
 * claims and submits through its normal path (auth, queueing, optimistic rows)
 * while preserving whatever the person had typed.
 */

const ERROR_FEEDBACK_EVENT = "ditto:error-feedback"

export type ErrorFeedbackRequest = {
  /** The prompt the agent receives. Built by buildErrorFeedbackPrompt. */
  prompt: string
}

type Detail = ErrorFeedbackRequest & {
  handled: boolean
  complete: (receipt: ComposeSubmitReceipt) => void
}

/**
 * The message sent to the agent. Plain and short: it becomes a visible user
 * message in the thread, so it reads as the person asking for help.
 */
export function buildErrorFeedbackPrompt(
  error: UserFacingError,
  where?: string,
  when?: Date
): string {
  return [
    `I ran into an error in the app: "${error.title}". Please draft a bug report for the Ditto team with file_feedback_for_team so I can review it before it's sent.`,
    "",
    formatErrorDetails(error, { where, when }),
  ].join("\n")
}

export function requestErrorFeedback(
  request: ErrorFeedbackRequest
): Promise<ComposeSubmitReceipt> {
  return new Promise((resolve) => {
    const detail: Detail = { ...request, handled: false, complete: resolve }
    window.dispatchEvent(
      new CustomEvent<Detail>(ERROR_FEEDBACK_EVENT, { detail })
    )
    if (!detail.handled) {
      resolve({ status: "unavailable", reason: "The composer is not ready." })
    }
  })
}

/** Registered by the chat composer. Returns an unsubscribe function. */
export function onErrorFeedbackRequest(
  handler: (request: ErrorFeedbackRequest) => Promise<ComposeSubmitReceipt>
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
  window.addEventListener(ERROR_FEEDBACK_EVENT, listener)
  return () => window.removeEventListener(ERROR_FEEDBACK_EVENT, listener)
}

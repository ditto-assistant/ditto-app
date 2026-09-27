import { toast } from "sonner-solid"
import { msg, type TranslateFn } from "@/i18n"
import { copyTextToClipboard } from "@/lib/clipboard"
import { errorActionHandler } from "./errorActions"
import { buildErrorFeedbackPrompt, requestErrorFeedback } from "./errorFeedback"
import {
  formatErrorDetails,
  toUserFacingError,
  type UserErrorAction,
  type UserFacingError,
} from "./userFacingError"

export type NotifyErrorOptions = {
  /** What failed, in the user's words; becomes the toast title. */
  operation?: string
  /** Where it happened, for the report ("Settings › Account"). */
  where?: string
  /** Offered as the action when the error is retryable. */
  onRetry?: () => void
  /** Stable toast id: re-raising the same failure updates in place. */
  id?: string
}

export function errorActionLabel(
  action: UserErrorAction,
  t: TranslateFn
): string | undefined {
  switch (action) {
    case "sign_in":
      return t(msg("Sign in again"))
    case "add_credits":
    case "upgrade":
      return t(msg("Add credits"))
    case "update_settings":
      return t(msg("Open settings"))
    case "reconnect":
      return t(msg("Reconnect"))
    case "retry":
      return t(msg("Try again"))
    default:
      return undefined
  }
}

/**
 * Show an error to the person: what failed, why in plain words, and the one
 * thing they can do. When they can't do anything, the button is "Send
 * feedback", which asks the current agent to draft a report they approve.
 * "Copy details" is always there: the reference is what the team looks up.
 *
 * Raw error text never reaches the toast; it goes to the console for
 * developers.
 */
export function notifyError(
  error: unknown,
  t: TranslateFn,
  options: NotifyErrorOptions = {}
): UserFacingError {
  const ue = toUserFacingError(error, t, { operation: options.operation })
  console.warn("[notifyError]", ue.referenceId ?? "", ue.technical)

  const description = ue.message
  const reference = ue.referenceId
    ? ` ${t(msg("Reference {{ref}}"), { ref: ue.referenceId })}`
    : ""

  toast.error(ue.title, {
    id: options.id,
    description: `${description}${reference}`,
    action: primaryAction(ue, t, options),
    cancel: {
      label: t(msg("Copy details")),
      onClick: () => {
        void copyTextToClipboard(
          formatErrorDetails(ue, { where: options.where })
        ).then((copied) => {
          if (copied) toast.success(t(msg("Error details copied")))
        })
      },
    },
  })
  return ue
}

function primaryAction(
  ue: UserFacingError,
  t: TranslateFn,
  options: NotifyErrorOptions
): { label: string; onClick: () => void } | undefined {
  if (ue.action === "retry" && options.onRetry) {
    return { label: t(msg("Try again")), onClick: options.onRetry }
  }
  const handler = errorActionHandler(ue.action)
  const label = ue.action ? errorActionLabel(ue.action, t) : undefined
  if (handler && label && ue.action !== "retry") {
    return { label, onClick: handler }
  }
  if (ue.reportable) {
    return {
      label: t(msg("Send feedback")),
      onClick: () => sendErrorFeedback(ue, t, options.where),
    }
  }
  return undefined
}

/** Ask the current agent to draft a report for this error. */
export function sendErrorFeedback(
  ue: UserFacingError,
  t: TranslateFn,
  where?: string
): void {
  void requestErrorFeedback({
    prompt: buildErrorFeedbackPrompt(ue, where),
  }).then((receipt) => {
    if (receipt.status === "unavailable" || receipt.status === "failed") {
      // No composer mounted (e.g. a full-screen error): fall back to copy.
      void copyTextToClipboard(formatErrorDetails(ue, { where }))
      toast.info(t(msg("Open a chat and paste these details to report it.")), {
        description: t(msg("Error details copied")),
      })
    }
  })
}

import { toast } from "@/lib/toast"
import { msg, type TranslateFn } from "@/i18n"
import { copyTextToClipboard } from "@/lib/clipboard"
import { errorActionHandler } from "./errorActions"
import { buildErrorFeedbackPrompt, requestErrorFeedback } from "./errorFeedback"
import { fileErrorNotification } from "./errorInbox"
import {
  formatErrorDetails,
  isSpendLimitErrorCode,
  toUserFacingError,
  type UserErrorAction,
  type UserFacingError,
} from "./userFacingError"

export type NotifyErrorOptions = {
  /** What failed, in the user's words; becomes the toast title. */
  operation?: string
  /** The person only asked something (see UserFacingErrorOptions). */
  readOnly?: boolean
  /** Where it happened, for the report ("Settings › Account"). */
  where?: string
  /** Offered as the action when the error is retryable. */
  onRetry?: () => void
  /** Stable toast id: re-raising the same failure updates in place. */
  id?: string
  /**
   * Show as a transient toast only: do not persist to the notification drawer,
   * unread count, or `/api/v5/notifications/errors` (DITTO-3586).
   */
  transient?: boolean
  /**
   * Nobody pressed anything: a socket frame, an effect or a scroll raised it.
   * The same failure is then shown once, not each time it repeats. Leave it
   * unset for something the person did, which must always get an answer.
   */
  background?: boolean
}

export function errorActionLabel(
  action: UserErrorAction,
  t: TranslateFn
): string | undefined {
  switch (action) {
    case "sign_in":
      return t(msg("Sign in again"))
    case "add_credits":
      return t(msg("Add credits"))
    // A plan limit (Spaces, workflows, org funding) is lifted by a plan, not
    // by credits.
    case "upgrade":
      return t(msg("See plans"))
    case "update_settings":
      return t(msg("Open settings"))
    case "update_app":
      return t(msg("Update Ditto"))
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
 * The drawer shows one error immediately and keeps its safe details. When
 * server persistence succeeds, that row adopts the durable id without losing
 * its local retry action or announcing the error a second time.
 *
 * Raw error text never reaches the toast or the drawer; it goes to the
 * console for developers.
 */
export function notifyError(
  error: unknown,
  t: TranslateFn,
  options: NotifyErrorOptions = {}
): UserFacingError {
  const ue = toUserFacingError(error, t, {
    operation: options.operation,
    readOnly: options.readOnly,
  })
  console.warn("[notifyError]", ue.referenceId ?? "", ue.technical)

  const primary = errorPrimaryAction(ue, t, options)
  const copyDetails = () => {
    void copyTextToClipboard(
      formatErrorDetails(ue, { where: options.where })
    ).then((copied) => {
      if (copied) toast.success(t(msg("Error details copied")))
    })
  }
  fileErrorNotification(ue, {
    where: options.where,
    id: options.id,
    retention: options.transient ? "transient" : "history",
    showAgain: !options.background,
    actions: [
      ...(primary
        ? [{ id: "primary", label: primary.label, role: "primary" as const }]
        : []),
      { id: "copy", label: t(msg("Copy details")), role: "secondary" },
    ],
    runtime: {
      actions: {
        ...(primary ? { primary: primary.onClick } : {}),
        copy: copyDetails,
      },
    },
  })
  return ue
}

/**
 * The one button an error offers: the fix when the person can make it,
 * otherwise "Send feedback". Shared by the toast and the drawer entry, so the
 * two never disagree about what can be done.
 */
export function errorPrimaryAction(
  ue: UserFacingError,
  t: TranslateFn,
  options: { where?: string; when?: Date; onRetry?: () => void } = {}
): { label: string; onClick: () => void } | undefined {
  // "Wait" errors clear on their own; the caller's retry is how the person
  // tries again once they have waited.
  if ((ue.action === "retry" || ue.action === "wait") && options.onRetry) {
    return { label: t(msg("Try again")), onClick: options.onRetry }
  }
  const handler = errorActionHandler(ue.action)
  const label = isSpendLimitErrorCode(ue.code)
    ? t(msg("Review spending limits"))
    : ue.action
      ? errorActionLabel(ue.action, t)
      : undefined
  if (handler && label && ue.action !== "retry") {
    return { label, onClick: () => handler(ue) }
  }
  if (ue.reportable) {
    return {
      label: t(msg("Send feedback")),
      onClick: () => sendErrorFeedback(ue, t, options.where, options.when),
    }
  }
  return undefined
}

/**
 * Ask the current agent to draft a report for this error. `when` is when it
 * happened, for a report sent later from the drawer.
 */
export function sendErrorFeedback(
  ue: UserFacingError,
  t: TranslateFn,
  where?: string,
  when?: Date
): void {
  void requestErrorFeedback({
    prompt: buildErrorFeedbackPrompt(ue, where, when),
  }).then((receipt) => {
    if (receipt.status === "unavailable" || receipt.status === "failed") {
      // No composer mounted (e.g. a full-screen error): fall back to copy.
      void copyTextToClipboard(formatErrorDetails(ue, { where, when }))
      toast.info(t(msg("Open a chat and paste these details to report it.")), {
        description: t(msg("Error details copied")),
      })
    }
  })
}

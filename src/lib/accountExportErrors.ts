import { msg, type TranslateFn } from "@/i18n"
import { getErrorCode } from "@/types/errors"

/**
 * The app's copy for a full-export refusal the person can act on, picked from
 * the backend's `code` (never its text). Anything else returns undefined and
 * goes through toUserFacingError / notifyError as usual.
 */
export function accountExportRefusalMessage(
  error: unknown,
  t: TranslateFn
): string | undefined {
  switch (getErrorCode(error)) {
    case "account_export_rate_limited":
      return t(
        msg(
          "You've already asked for an export today. You can ask again tomorrow."
        )
      )
    case "account_export_in_progress":
      return t(
        msg(
          "An export is already being prepared. We'll email you when it's ready."
        )
      )
    case "account_export_email_unverified":
      return t(
        msg("Verify your email address first. The export link is sent there.")
      )
    case "account_export_session_required":
      return t(msg("Sign in to the Ditto app to export your data."))
    case "account_export_account_deleting":
      return t(
        msg("Your account is being deleted, so a new export can't be made.")
      )
    case "account_export_unavailable":
      return t(msg("Full exports aren't available right now. Try again later."))
    case "account_export_not_found":
      return t(
        msg(
          "This export wasn't found. It may belong to a different account: sign in to the account that asked for it."
        )
      )
    case "account_export_expired":
      return t(
        msg(
          "This export has expired and was deleted. You can ask for a new one in Settings, under Export & backup."
        )
      )
    case "account_export_not_ready":
      return t(msg("This export isn't ready to download yet."))
    case "account_export_link_invalid":
    case "account_export_bad_request":
      return t(
        msg(
          "Open the download link from your export email to download this file."
        )
      )
    case "account_export_ticket_invalid":
      return t(
        msg("That download link was already used. Press Download again.")
      )
    default:
      return undefined
  }
}

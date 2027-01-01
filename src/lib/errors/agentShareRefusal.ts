import { msg, type TranslateFn } from "@/i18n"
import type { UserFacingError } from "./userFacingError"

/**
 * Why an agent wasn't shared with a person (DITTO-5181, backend
 * pkg/api/v5/agent_shares.go). Before the 404 and 429 fallbacks, which would
 * say that something was deleted, or to wait a few seconds.
 */
export function agentShareRefusal(
  code: string | undefined,
  t: TranslateFn
): Omit<UserFacingError, "technical"> | null {
  switch (code) {
    case "agent_share_target_not_found":
      return {
        title: t(msg("We couldn't find that")),
        message: t(
          msg(
            "No one on Ditto has that username. Check the spelling, or enter their email address to invite them."
          )
        ),
        action: "fix_input",
        retryable: false,
        reportable: false,
      }
    case "agent_share_rate_limited":
      return {
        title: t(msg("Too many requests right now")),
        message: t(
          msg(
            "You've shared with many email addresses in a short time. Try again in an hour."
          )
        ),
        action: "wait",
        retryable: true,
        reportable: false,
      }
    default:
      return null
  }
}

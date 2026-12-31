import { msg, type TranslateFn } from "@/i18n"
import { DittoHTTPError, getErrorCode } from "@/types/errors"
import type { UserFacingError } from "./userFacingError"

export const DAILY_LIMIT_CODE = "daily_limit_reached"

type Refusal = Omit<UserFacingError, "technical">

function payloadOf(error: unknown): { retryAfterMs?: unknown } | undefined {
  const payload = error instanceof DittoHTTPError ? error.payload : error
  return payload && typeof payload === "object" ? payload : undefined
}

/** When a daily limit ends, as one sentence. The backend sends the time left. */
function againLine(error: unknown, t: TranslateFn): string {
  const ms = payloadOf(error)?.retryAfterMs
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) {
    return t(msg("Try again tomorrow."))
  }
  const hours = Math.ceil(ms / 3_600_000)
  return hours === 1
    ? t(msg("Try again in an hour."))
    : t(msg("Try again in {{hours}} hours."), { hours })
}

/** Limits, and an email address that has to be confirmed first. */
export function limitRefusal(
  error: unknown,
  code: string | undefined,
  t: TranslateFn
): Refusal | null {
  switch (code) {
    case DAILY_LIMIT_CODE:
      return {
        title: t(msg("Today's limit is reached")),
        message: `${t(msg("You've reached today's limit for this."))} ${againLine(error, t)}`,
        action: "wait",
        retryable: false,
        reportable: false,
      }
    case "people_search_daily_limit":
      return {
        title: t(msg("Today's search limit is reached")),
        message: `${t(msg("You've reached today's limit for finding people. People you know still show up."))} ${againLine(error, t)}`,
        action: "wait",
        retryable: false,
        reportable: false,
      }
    case "meeting_bots_at_once":
      return {
        title: t(msg("Too many meeting bots are running")),
        message: t(msg("Stop one first, then try again.")),
        action: "wait",
        retryable: true,
        reportable: false,
      }
    case "email_confirmation_required":
      return {
        title: t(msg("Confirm your email address first")),
        message: t(
          msg(
            "Open the link in the email we sent you, then try again. If you need a new one, sign out, sign in with your password and ask for it there."
          )
        ),
        retryable: true,
        reportable: false,
      }
    case "email_confirmation_unavailable":
      return {
        title: t(msg("We couldn't check your email address")),
        message: t(msg("Try again in a moment.")),
        action: "retry",
        retryable: true,
        reportable: true,
      }
    default:
      return null
  }
}

/** For a search box: why nobody new is found, or undefined for other errors. */
export function peopleSearchLimitLine(
  error: unknown,
  t: TranslateFn
): string | undefined {
  const code = getErrorCode(error)
  return code === "people_search_daily_limit"
    ? limitRefusal(error, code, t)?.message
    : undefined
}

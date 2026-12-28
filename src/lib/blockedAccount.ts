import { msg } from "@/i18n"
import { firebaseErrorCode } from "@/lib/firebaseErrors"
import { getErrorCode } from "@/types/errors"

/** The one sentence a person whose account is blocked reads, wherever they are. */
export const BLOCKED_ACCOUNT_MESSAGE = msg(
  "This account is blocked. If you think this is a mistake, write to support@heyditto.ai."
)

/**
 * Whether sign-in or the server refused an account because it is blocked:
 * Firebase's `auth/user-disabled`, or our `account_blocked`.
 */
export function isBlockedAccountError(error: unknown): boolean {
  return isBlockedAccountCode(firebaseErrorCode(error) ?? getErrorCode(error))
}

export function isBlockedAccountCode(code: string | undefined): boolean {
  return code === "auth/user-disabled" || code === "account_blocked"
}

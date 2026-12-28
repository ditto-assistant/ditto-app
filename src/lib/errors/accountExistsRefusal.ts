import { msg, type TranslateFn } from "@/i18n"
import { getErrorCode } from "@/types/errors"
import type { UserFacingError } from "./userFacingError"

/**
 * The backend refuses to give an account that holds data to a new login of the
 * same address: its memories would stay behind. It sends this only to a login
 * that has proved the address.
 */
export const ACCOUNT_EXISTS_CODE = "account_exists_other_sign_in"

export const isAccountExistsError = (error: unknown): boolean =>
  getErrorCode(error) === ACCOUNT_EXISTS_CODE

export function accountExistsRefusal(
  code: string | undefined,
  t: TranslateFn
): Omit<UserFacingError, "technical"> | null {
  if (code !== ACCOUNT_EXISTS_CODE) return null
  return {
    title: t(msg("An account with this email already exists.")),
    message: t(
      msg(
        "Sign out, then sign in with the method you used before. If you can't, contact support."
      )
    ),
    retryable: false,
    // Offers "Send feedback", the way to support from here.
    reportable: true,
  }
}

/** Both sentences, for a place that shows one line. */
export function accountExistsLine(t: TranslateFn): string {
  const refusal = accountExistsRefusal(ACCOUNT_EXISTS_CODE, t)
  return `${refusal?.title} ${refusal?.message}`
}

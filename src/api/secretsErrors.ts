import { msg } from "@/i18n"
import { getErrorStatus } from "@/types/errors"

/**
 * Turn a failed vault setup / passphrase change / recovery into a sentence a
 * person can act on.
 *
 * The keyring routes answer with plain `errs` bodies, not problem+json, so
 * `error.message` is "HTTP 403: incorrect secrets passphrase". Shown as-is it
 * is technical, and on the recovery path it is actively wrong: someone locked
 * out who mistypes their RECOVERY CODE is told their PASSPHRASE is incorrect —
 * the one thing they no longer have. Copy is therefore keyed on status and on
 * which action failed, never on the server's message.
 */

type TranslateFn = (
  key: string,
  params?: Record<string, string | number>
) => string

export type VaultAction = "setup" | "rotate" | "recover"

const WRONG_SECRET: Record<VaultAction, string> = {
  setup: msg("Ditto couldn't create your vault. Try again in a moment."),
  rotate: msg(
    "That isn't your current passphrase. If you've forgotten it, choose \"Use my recovery code\" instead."
  ),
  recover: msg(
    "That recovery code didn't work. Enter the whole code from your recovery kit, starting with ditto_rec_."
  ),
}

const FALLBACK: Record<VaultAction, string> = {
  setup: msg("Ditto couldn't create your vault. Try again in a moment."),
  rotate: msg("Ditto couldn't change your passphrase. Try again in a moment."),
  recover: msg("Ditto couldn't reset your passphrase. Try again in a moment."),
}

export function vaultErrorMessage(
  error: unknown,
  action: VaultAction,
  t: TranslateFn
): string {
  switch (getErrorStatus(error)) {
    case 400:
      return t(
        msg(
          "Ditto couldn't accept that passphrase. Use at least 12 characters and try again."
        )
      )
    case 401:
      return t(msg("Sign in again, then try again."))
    case 403:
      return t(WRONG_SECRET[action])
    case 409:
      return action === "setup"
        ? t(msg("You already have a secrets vault. Reload Ditto to see it."))
        : t(msg("You don't have a secrets vault yet."))
    case 429:
      return action === "recover"
        ? t(msg("Too many attempts. Wait a minute and try again."))
        : t(
            msg(
              "Too many wrong passphrases. Wait a few minutes, or use your recovery code instead."
            )
          )
    case 503:
      return t(
        msg(
          "Ditto is busy checking passphrases. Wait a few seconds and try again."
        )
      )
    default:
      return t(FALLBACK[action])
  }
}

/**
 * A recovery code as typed from the printed kit. The PDF wraps the code across
 * lines, so people type it with spaces or line breaks; phones capitalise the
 * first letter. The code itself is lowercase `ditto_rec_` + hex, so removing
 * whitespace and lowercasing never changes a valid code.
 */
export function normalizeRecoveryCode(input: string): string {
  return input.replace(/\s+/g, "").toLowerCase()
}

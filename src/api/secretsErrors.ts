import { msg } from "@/i18n"
import { getErrorCode, getErrorStatus } from "@/types/errors"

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

export type VaultAction = "setup" | "rotate" | "recover" | "reissue"

/**
 * The lockout code every passphrase route shares (secrets routes as an errs
 * body, memory-encryption and retained-traffic routes as problem+json). Both
 * carry `retryAfterMs`.
 */
export const VAULT_LOCKED_CODE = "vault_locked"

/** How long a vault_locked refusal asks the caller to wait, if it said. */
export function vaultRetryAfterMs(error: unknown): number | undefined {
  if (!error || typeof error !== "object" || !("payload" in error)) {
    return undefined
  }
  const payload = (error as { payload?: unknown }).payload
  if (!payload || typeof payload !== "object") return undefined
  const ms = (payload as { retryAfterMs?: unknown }).retryAfterMs
  return typeof ms === "number" && Number.isFinite(ms) && ms > 0
    ? ms
    : undefined
}

export function isVaultLockedError(error: unknown): boolean {
  return getErrorCode(error) === VAULT_LOCKED_CODE
}

/**
 * "Too many wrong passphrases" with how long to wait and the way out that
 * does not involve waiting. Worded for someone who may have typed the RIGHT
 * passphrase into a lock: retyping will not help, and the copy says so.
 */
export function vaultLockedMessage(error: unknown, t: TranslateFn): string {
  const ms = vaultRetryAfterMs(error)
  if (ms === undefined) {
    return t(
      msg(
        "Too many wrong passphrases. Wait a few minutes, or reset your passphrase with your recovery kit."
      )
    )
  }
  const minutes = Math.ceil(ms / 60_000)
  if (ms < 30_000) {
    return t(
      msg(
        "Too many wrong passphrases. Try again in a few seconds, or reset your passphrase with your recovery kit."
      )
    )
  }
  if (minutes <= 1) {
    return t(
      msg(
        "Too many wrong passphrases. Try again in 1 minute, or reset your passphrase with your recovery kit."
      )
    )
  }
  return t(
    msg(
      "Too many wrong passphrases. Try again in {{minutes}} minutes, or reset your passphrase with your recovery kit."
    ),
    { minutes }
  )
}

/**
 * For the passphrase-gated secret actions whose hooks otherwise show the
 * server's own message: a lockout gets the wait-or-recover copy instead of
 * "HTTP 429: …", and a wrong passphrase a plain sentence.
 */
export function vaultActionErrorMessage(
  error: unknown,
  t: TranslateFn
): string | undefined {
  if (isVaultLockedError(error)) return vaultLockedMessage(error, t)
  if (getErrorCode(error) === "bad_passphrase") {
    return t(
      msg(
        "That isn't your vault passphrase. Forgot it? Reset it with your recovery kit."
      )
    )
  }
  return undefined
}

const WRONG_SECRET: Record<VaultAction, string> = {
  setup: msg("Ditto couldn't create your vault. Try again in a moment."),
  rotate: msg(
    "That isn't your current passphrase. If you've forgotten it, choose \"Use my recovery code\" instead."
  ),
  recover: msg(
    "That recovery code didn't work. Enter the whole code from your recovery kit, starting with ditto_rec_. If you replaced your kit, only the newest one works."
  ),
  reissue: msg(
    "That isn't your current passphrase. If you've forgotten it, reset it with your recovery kit first."
  ),
}

const FALLBACK: Record<VaultAction, string> = {
  setup: msg("Ditto couldn't create your vault. Try again in a moment."),
  rotate: msg("Ditto couldn't change your passphrase. Try again in a moment."),
  recover: msg("Ditto couldn't reset your passphrase. Try again in a moment."),
  reissue: msg(
    "Ditto couldn't make a new recovery kit. Your current kit still works. Try again in a moment."
  ),
}

export function vaultErrorMessage(
  error: unknown,
  action: VaultAction,
  t: TranslateFn
): string {
  // Codes first: they say exactly which of several same-status refusals this
  // is, where the status alone cannot (a 409 is both "no vault" and "your kit
  // was replaced in another window").
  if (isVaultLockedError(error)) return vaultLockedMessage(error, t)
  if (getErrorCode(error) === "recovery_kit_changed") {
    return t(
      msg(
        "Your recovery kit was just replaced in another window or on another device. Save the code shown there, or replace your kit again here."
      )
    )
  }
  switch (getErrorStatus(error)) {
    case 400:
      if (action === "reissue") {
        return t(msg("Enter your current passphrase."))
      }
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

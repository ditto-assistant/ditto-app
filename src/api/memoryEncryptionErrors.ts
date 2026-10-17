import { msg } from "@/i18n"
import { isVaultLockedError, vaultLockedMessage } from "@/api/secretsErrors"
import {
  getErrorCode,
  getErrorStatus,
  ProblemDetailError,
  ResponseValidationError,
} from "@/types/errors"

/**
 * Turn a failed memory-encryption request into a sentence the user can act on.
 *
 * The backend answers every 4xx from these endpoints with
 * `application/problem+json` carrying a `code` from a fixed set; copy is keyed
 * off that code and falls back to the server's `detail`. What this must NEVER
 * do is show `error.message` from a non-problem response: before the contract,
 * that was "HTTP 400: invalid memory encryption request" for every refusal —
 * no vault, wrong passphrase, not the owner, still converting — and a message
 * the user cannot act on is worse than none.
 */

type TranslateFn = (
  key: string,
  params?: Record<string, string | number>
) => string

/** Every code the contract names. Keys are the wire values. */
const CODE_COPY: Record<string, string> = {
  vault_not_configured: msg(
    "Set up your secrets vault first. Its passphrase is what unlocks this graph's key."
  ),
  bad_passphrase: msg(
    "That isn't your vault passphrase. Check it and try again. Forgot it? Reset it in Settings > Secrets with your recovery kit."
  ),
  not_owner: msg("Only this graph's owner can change how it is stored."),
  company_graph: msg(
    "Company graphs can't be encrypted yet. Only your own personal graphs can be encrypted."
  ),
  shared_graph: msg(
    "Shared graphs can't be encrypted yet. Only your own personal graphs can be encrypted."
  ),
  feature_disabled: msg(
    "Memory encryption isn't available on your account yet."
  ),
  sealed_tier_unavailable: msg(
    "Sealing a graph isn't available. This graph stays on the standard tier."
  ),
  backfill_in_progress: msg(
    "This graph is still encrypting the memories it already had. Try again once that finishes."
  ),
  already_enrolled: msg("This graph is already encrypted."),
  unattended_unavailable: msg(
    "Your secrets vault can't be used while you're away, and an encrypted graph needs that for the features that run in the background."
  ),
  mode_irreversible: msg("This can't be turned off from the app once it's on."),
  kdf_busy: msg(
    "Ditto is busy checking passphrases. Wait a few seconds and try again."
  ),
}

const GENERIC = msg(
  "Ditto couldn't change this graph's encryption. Try again in a moment."
)

const BLOCKED_GENERIC = msg(
  "Encryption can't be turned on for this graph right now."
)

/** Own keys only: `"constructor" in CODE_COPY` is true. */
function copyFor(code: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(CODE_COPY, code)
    ? CODE_COPY[code]
    : undefined
}

/**
 * Why this caller cannot enrol the graph, from `enrolBlockedReason`. Shares the
 * error table on purpose: the codes are the same set and mean the same thing,
 * so the pre-check and the refusal say the same sentence. A reason this client
 * does not know still gets an honest, if general, answer.
 */
export function enrolBlockedMessage(reason: string, t: TranslateFn): string {
  return t(copyFor(reason) ?? BLOCKED_GENERIC)
}

/** The problem `detail`, from either a real problem+json response or the
 * simulator's error path (which carries the body as `payload`). */
function problemDetail(error: unknown): string {
  if (error instanceof ProblemDetailError) return error.problem.detail ?? ""
  if (error && typeof error === "object" && "payload" in error) {
    const payload = (error as { payload?: unknown }).payload
    if (payload && typeof payload === "object" && "detail" in payload) {
      const detail = (payload as { detail?: unknown }).detail
      if (typeof detail === "string") return detail
    }
  }
  return ""
}

export function memoryEncryptionErrorMessage(
  error: unknown,
  t: TranslateFn
): string {
  // Needs the wait from the response, so it cannot be a fixed CODE_COPY line.
  if (isVaultLockedError(error)) return vaultLockedMessage(error, t)
  const code = getErrorCode(error)
  const copy = code && code !== "invalid_request" ? copyFor(code) : undefined
  if (copy) return t(copy)
  // invalid_request is the catch-all, so its detail says more than any fixed
  // sentence could; an unknown future code is the same case.
  const detail = problemDetail(error).trim()
  if (detail) return detail

  if (error instanceof ResponseValidationError) {
    return t(
      msg(
        "Ditto answered in a way this version of the app doesn't understand. Reload the app and try again."
      )
    )
  }
  switch (getErrorStatus(error)) {
    case 401:
      return t(msg("Sign in again to change this graph's encryption."))
    case 403:
      return t(CODE_COPY.not_owner)
    case 429:
      return t(CODE_COPY.kdf_busy)
    default:
      return t(GENERIC)
  }
}

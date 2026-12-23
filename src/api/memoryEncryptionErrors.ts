import { msg } from "@/i18n"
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
  private_search_unavailable: msg(
    "Memory encryption isn't available on your account yet."
  ),
  search_privacy_size_limit: msg(
    "This Memory needs private search indexes before its search data can be encrypted. Choose a smaller Memory or contact support."
  ),
  vault_not_configured: msg(
    "Create a passphrase first to protect your memories."
  ),
  bad_passphrase: msg("That isn't your passphrase. Check it and try again."),
  not_owner: msg("Only this Memory's owner can encrypt it."),
  company_graph: msg(
    "Company Memories can't be encrypted yet. Choose a personal Memory you own."
  ),
  shared_graph: msg(
    "Shared Memories can't be encrypted yet. Choose a personal Memory you own."
  ),
  feature_disabled: msg(
    "Memory encryption isn't available on your account yet."
  ),
  sealed_tier_unavailable: msg(
    "This encryption option is no longer available."
  ),
  backfill_in_progress: msg(
    "Your memories are still being encrypted. Wait for that to finish."
  ),
  already_enrolled: msg("This Memory is already encrypted."),
  unattended_unavailable: msg(
    "Background access needs to be restored before you can encrypt this Memory."
  ),
  mode_irreversible: msg("This can't be turned off from the app once it's on."),
  kdf_busy: msg(
    "Ditto is busy checking passphrases. Wait a few seconds and try again."
  ),
  passphrase_not_configured: msg(
    "This vault uses your TAO wallet instead of a passphrase. Sign with your wallet to continue."
  ),
  wallet_not_configured: msg(
    "This vault uses a passphrase rather than a TAO wallet."
  ),
  wallet_mismatch: msg(
    "That coldkey doesn't match the wallet protecting your encrypted vault. Switch to the linked coldkey and try again."
  ),
  bittensor_wallet_not_linked: msg(
    "Link this TAO coldkey to your account before using it for encryption."
  ),
  bittensor_signature_invalid: msg(
    "That wallet signature didn't match. Approve the exact request with your linked coldkey and try again."
  ),
  bittensor_challenge_expired: msg(
    "That wallet approval expired. Start again and sign the fresh request."
  ),
  wallet_sr25519_not_deterministic: msg(
    "SR25519 wallets use randomized signatures and can't derive a key directly. Ditto uses wallet-challenge unlock for SR25519 coldkeys."
  ),
  wallet_non_deterministic_signature: msg(
    "Your wallet produced a different signature for the same derivation message. Use your recovery kit to recover access."
  ),
  wallet_signature_form_mismatch: msg(
    "Sign with the same wallet type you used when setting up encryption (browser extension vs Desktop/btcli)."
  ),
  bittensor_wallet_no_extension: msg(
    "No Bittensor wallet extension was found in this browser. Install Crucible, Taostats, Talisman, SubWallet, or Polkadot.js and try again."
  ),
  bittensor_wallet_no_accounts: msg(
    "Your wallet didn't share a coldkey with Ditto. Allow Ditto to see your coldkey and try again."
  ),
  bittensor_wallet_rejected: msg(
    "Signature request declined in your wallet. Try again when you're ready."
  ),
  bittensor_wallet_connect_failed: msg(
    "Couldn't connect to your wallet. Unlock it or reload this page and try again."
  ),
  bittensor_wallet_unsupported: msg(
    "This wallet can't sign plain messages. Try Crucible, Taostats, Talisman, SubWallet, or Polkadot.js."
  ),
  bittensor_wallet_bad_signature: msg(
    "Your wallet returned an unreadable signature. Try again."
  ),
  bittensor_signature_malformed: msg(
    "That doesn't look like a valid 64-byte signature. Paste the full 0x-prefixed hex signature btcli printed, then try again."
  ),
  bittensor_signature_unreadable: msg(
    "Paste the 64-byte signature btcli printed, then try again."
  ),
  bittensor_device_wallet_unavailable: msg(
    "This computer's local Bittensor key isn't available right now."
  ),
  bittensor_device_wallet_failed: msg(
    "Couldn't sign with this computer's local Bittensor key. Try again."
  ),
}

const GENERIC = msg(
  "Ditto couldn't change this Memory's encryption. Try again in a moment."
)

const BLOCKED_GENERIC = msg(
  "Encryption can't be turned on for this Memory right now."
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
      return t(msg("Sign in again to change this Memory's encryption."))
    case 403:
      return t(CODE_COPY.not_owner)
    case 429:
      return t(CODE_COPY.kdf_busy)
    default:
      return t(GENERIC)
  }
}

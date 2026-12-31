import { describe, expect, it } from "vitest"
import { DittoBackendError } from "@/types/errors"
import { DesktopWalletError } from "@/lib/bittensorSignIn"
import { toUserFacingError } from "./userFacingError"

const backend = (status: number, code: string, action?: string) =>
  new DittoBackendError({
    status,
    code,
    action,
    message: `internal ${code} detail from upstream`,
    ref: `ref-${code}`,
  })

describe("Sign in with Bittensor error copy", () => {
  it.each([
    [
      400,
      "bittensor_signature_malformed",
      "That isn't a signature",
      "fix_input",
    ],
    [
      403,
      "bittensor_signature_invalid",
      "The signature doesn't match",
      "fix_input",
    ],
    [403, "bittensor_hotkey_not_allowed", "Use your coldkey", "fix_input"],
    [
      410,
      "bittensor_challenge_expired",
      "This sign-in request expired",
      "retry",
    ],
    [410, "bittensor_redeem_invalid", "This sign-in request expired", "retry"],
    [429, "bittensor_rate_limited", "Too many attempts", "wait"],
    [
      429,
      "bittensor_signup_rate_limited",
      "Too many new accounts from this network",
      "wait",
    ],
    [
      409,
      "bittensor_key_in_use",
      "This coldkey belongs to another account",
      undefined,
    ],
    [
      409,
      "bittensor_hotkey_private_chats",
      "This hotkey's own account has private chats",
      undefined,
    ],
    [
      409,
      "bittensor_last_sign_in_method",
      "This is your only way to sign in",
      "update_settings",
    ],
    [
      403,
      "bittensor_link_account_mismatch",
      "You switched accounts",
      "sign_in",
    ],
    [
      503,
      "bittensor_unavailable",
      "Wallet sign-in is unavailable right now",
      "retry",
    ],
  ])("%s %s reads as %s", (status, code, title, action) => {
    const ue = toUserFacingError(backend(status, code, action))
    expect(ue.title).toBe(title)
    expect(ue.action).toBe(action)
    expect(ue.code).toBe(code)
    expect(ue.referenceId).toBe(`ref-${code}`)
    expect(ue.reportable).toBe(false)
    // The backend's own wording never reaches the screen.
    expect(`${ue.title} ${ue.message}`).not.toContain("internal")
  })

  it("never suggests a hotkey", () => {
    for (const code of [
      "bittensor_hotkey_not_allowed",
      "bittensor_signature_invalid",
      "bittensor_wallet_no_accounts",
      "bittensor_address_invalid",
    ]) {
      const ue = toUserFacingError(backend(400, code))
      expect(`${ue.title} ${ue.message}`.toLowerCase()).not.toContain("hotkey")
    }
  })

  it("leaves an unexplained wallet failure reportable", () => {
    const ue = toUserFacingError(backend(500, "bittensor_failed", "retry"))
    expect(ue.code).toBe("bittensor_failed")
    expect(`${ue.title} ${ue.message}`).not.toContain("internal")
  })
})

describe("Desktop instant start error copy", () => {
  it.each([
    [
      "unavailable",
      "Instant start isn't available on this computer",
      undefined,
      false,
    ],
    ["failed", "Couldn't use this computer's wallet", "retry", true],
  ] as const)(
    "a desktop key that answers %s reads as %s",
    (reason, title, action, retryable) => {
      const ue = toUserFacingError(new DesktopWalletError(reason))
      expect(ue.title).toBe(title)
      expect(ue.action).toBe(action)
      expect(ue.retryable).toBe(retryable)
      expect(ue.reportable).toBe(false)
      // The bridge's own reason never reaches the screen.
      expect(`${ue.title} ${ue.message}`).not.toContain("desktop wallet:")
    }
  )

  it("an old shell without the key reads as unavailable", () => {
    expect(toUserFacingError(new DesktopWalletError("absent")).code).toBe(
      "bittensor_device_wallet_unavailable"
    )
    expect(toUserFacingError(new DesktopWalletError("refused")).code).toBe(
      "bittensor_device_wallet_failed"
    )
  })
})

describe("Pay with TAO error copy", () => {
  const chainError = (code: string) =>
    Object.assign(new Error(`${code}: internal`), { code })

  it("never offers a retry for an endpoint the app refused", () => {
    for (const code of [
      "chain_gamma_rpc_untrusted",
      "chain_gamma_wrong_chain",
    ]) {
      const shown = toUserFacingError(chainError(code))
      expect(shown.retryable, code).toBe(false)
      expect(shown.action, code).not.toBe("retry")
      expect(shown.reportable, code).toBe(true)
    }
  })

  it("explains insufficient TAO without guessing at price movement", () => {
    const shown = toUserFacingError(
      chainError("chain_gamma_insufficient_balance")
    )
    expect(shown.message).toMatch(/network fee/i)
    expect(shown.action).toBe("fix_input")
    expect(
      toUserFacingError(chainError("chain_gamma_tx_failed")).message
    ).not.toMatch(/price moved/i)
  })

  it("keeps a retry for a node that is only unreachable", () => {
    const shown = toUserFacingError(chainError("chain_gamma_unavailable"))
    expect(shown.retryable).toBe(true)
  })

  it("never invites a second payment when one may still land", () => {
    for (const code of [
      "chain_gamma_tx_pending",
      "chain_gamma_deposit_unreadable",
    ]) {
      const shown = toUserFacingError(chainError(code))
      expect(shown.retryable, code).toBe(false)
      expect(shown.action, code).not.toBe("retry")
      expect(shown.message, code).not.toMatch(/Nothing was (charged|sent)/)
    }
  })

  it("tells a missing key apart from nothing pending", () => {
    const missing = toUserFacingError(chainError("chain_gamma_key_missing"))
    const nothing = toUserFacingError(chainError("chain_gamma_nothing_pending"))
    expect(missing.message).toMatch(/browser/)
    expect(nothing.message).not.toMatch(/browser/)
  })
})

describe("Lock to subscribe error copy", () => {
  it.each([
    "alpha_lock_unavailable",
    "alpha_lock_chain_unavailable",
    "alpha_lock_rate_limited",
    "alpha_lock_failed",
    "alpha_lock_other_hotkey",
    "alpha_lock_not_enough_stake",
    "alpha_lock_no_fee",
    "alpha_lock_wallet_not_here",
    "alpha_lock_wallet_timeout",
    "alpha_lock_tx_failed",
    "alpha_lock_tx_pending",
  ])("%s has its own copy and never calls it a payment", (code) => {
    const shown = toUserFacingError(backend(400, code))
    expect(shown.title).not.toMatch(/something went wrong/i)
    expect(`${shown.title} ${shown.message}`).not.toMatch(
      /payment|paying|internal/i
    )
  })
})

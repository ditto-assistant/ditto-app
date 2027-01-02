import { describe, expect, it } from "vitest"
import type { TranslateFn } from "@/i18n"
import { DittoBackendError } from "@/types/errors"
import { VaultError } from "@heyditto/sovereign-memory/vault"
import { sovereignErrorMessage } from "./sovereignErrors"

const t: TranslateFn = (key) => String(key)
const relay = (status: number, code: string) =>
  new DittoBackendError({ status, message: `backend text for ${code}`, code })

describe("sovereignErrorMessage for relay codes", () => {
  it.each([
    [
      409,
      "sovereign_legacy_wallet_challenge",
      "Your secrets vault unlocks with a wallet sign-in that Ditto's servers can open. Change how it unlocks, then set up your vault.",
    ],
    [
      428,
      "sovereign_recent_sign_in_required",
      "To protect your account, setting up your vault needs a fresh sign-in. Sign out, sign in again, then set it up within ten minutes. Nothing was changed.",
    ],
    [
      409,
      "sovereign_account_leaving",
      "This account is being deleted or merged into another one, so a vault here would be deleted with it. Nothing was changed.",
    ],
    [
      403,
      "sovereign_device_proof_required",
      "Only a trusted device can switch to private recall. Check that this device's clock is right, then try again. Your copy is safe.",
    ],
    [
      409,
      "sovereign_encrypted_content",
      "Your account uses Ditto's earlier encryption, which a vault can't move yet. Nothing was changed.",
    ],
    [
      403,
      "sovereign_device_inactive",
      "This device was removed from your vault. Restore it with your recovery PDF to use it again.",
    ],
    [
      503,
      "sovereign_mpc_unavailable",
      "Not enough enclave brokers are reachable right now, so 24/7 access stayed off.",
    ],
  ])("%s %s → app copy, never the backend text", (status, code, copy) => {
    const text = sovereignErrorMessage(relay(status, code), t, "op")
    expect(text).toBe(copy)
    expect(text).not.toContain("backend text")
  })
})

it("speaks of a space only for a space's own keys", () => {
  const text = (code: "unknown_space" | "no_epoch_key") =>
    sovereignErrorMessage(new VaultError(code), t, "Couldn't restore")
  expect(text("unknown_space")).toContain("this space's keys")
  expect(text("no_epoch_key")).toContain("Couldn't update your vault")
})

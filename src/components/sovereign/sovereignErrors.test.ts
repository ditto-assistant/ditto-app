import { describe, expect, it } from "vitest"
import type { TranslateFn } from "@/i18n"
import { DittoBackendError } from "@/types/errors"
import { sovereignErrorMessage } from "./sovereignErrors"

const t: TranslateFn = (key) => String(key)
const relay = (status: number, code: string) =>
  new DittoBackendError({ status, message: `backend text for ${code}`, code })

describe("sovereignErrorMessage for relay codes", () => {
  it.each([
    [
      409,
      "sovereign_legacy_wallet_challenge",
      "Your secrets vault unlocks with a wallet sign-in that Ditto's servers can open. Change how it unlocks, then set up Sovereign Memory.",
    ],
    [
      409,
      "sovereign_encrypted_content",
      "Your account uses Ditto's earlier encryption, which Sovereign Memory can't move yet. Nothing was changed.",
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

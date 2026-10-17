import { describe, expect, it, vi } from "vitest"
import type { ZodType } from "zod"

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPI: mocks.fetch }))

import {
  recoverPassphrase,
  reissueRecoveryKit,
  rotatePassphrase,
} from "./secrets"

/** The schema a call handed to fetchDittoAPI, and the request it described. */
async function captured(call: () => Promise<unknown>) {
  mocks.fetch.mockReset()
  mocks.fetch.mockResolvedValue({ ok: undefined })
  await call()
  const [url, schema, options] = mocks.fetch.mock.calls[0] as [
    string,
    ZodType,
    { method?: string; body?: unknown },
  ]
  return { url, schema, options }
}

describe("keyring client", () => {
  // The backend answers {"status":"recovered"}. These were parsed as a
  // keyring, which requires `configured`, so every successful reset was
  // reported to the user as a failure.
  it("accepts what the recover and rotate routes actually return", async () => {
    const recover = await captured(() =>
      recoverPassphrase("ditto_rec_x", "a brand new passphrase")
    )
    expect(recover.url).toBe("/api/v5/secrets/keyring/recover")
    expect(recover.schema.safeParse({ status: "recovered" }).success).toBe(true)

    const rotate = await captured(() =>
      rotatePassphrase("old passphrase!", "a brand new passphrase")
    )
    expect(rotate.url).toBe("/api/v5/secrets/keyring/rotate")
    expect(rotate.schema.safeParse({ status: "rotated" }).success).toBe(true)
  })

  it("asks for a new kit with the current passphrase only", async () => {
    const kit = await captured(() => reissueRecoveryKit("my passphrase"))
    expect(kit.url).toBe("/api/v5/secrets/keyring/recovery-kit")
    expect(kit.options).toEqual({
      method: "POST",
      body: { currentPassphrase: "my passphrase" },
    })
    expect(
      kit.schema.safeParse({
        recoveryCode: "ditto_rec_" + "0".repeat(64),
        issuedAt: "2026-09-26T12:00:00Z",
      }).success
    ).toBe(true)
    expect(kit.schema.safeParse({ status: "ok" }).success).toBe(false)
  })
})

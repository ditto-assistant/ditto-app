import type { User } from "firebase/auth"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  canConfirmWithPasskey,
  requestPasskeyConfirmationProof,
} from "@/api/passkeys"

const mocks = vi.hoisted(() => ({
  fetchDittoAPI: vi.fn(),
  authenticate: vi.fn(),
  supported: true,
  native: false,
}))
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPI: mocks.fetchDittoAPI }))
vi.mock("@/lib/webauthn", () => ({
  authenticateBrowserPasskey: mocks.authenticate,
  createBrowserPasskey: vi.fn(),
  isWebAuthnSupported: () => mocks.supported,
}))
vi.mock("@/lib/platform", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/platform")>()),
  isNativePlatform: () => mocks.native,
}))

const user = { uid: "b" } as User
const aged = (days: number) => ({
  id: String(days),
  createdAt: new Date(Date.now() - days * 86_400_000).toISOString(),
})

beforeEach(() => {
  mocks.fetchDittoAPI.mockReset()
  mocks.supported = true
  mocks.native = false
})

describe("confirming an account step with a passkey", () => {
  it("offers only passkeys that are a week old", async () => {
    mocks.fetchDittoAPI.mockResolvedValueOnce({ ok: { passkeys: [aged(6)] } })
    await expect(canConfirmWithPasskey(user)).resolves.toBe(false)
    mocks.fetchDittoAPI.mockResolvedValueOnce({
      ok: { passkeys: [aged(6), aged(8)] },
    })
    await expect(canConfirmWithPasskey(user)).resolves.toBe(true)
    expect(mocks.fetchDittoAPI.mock.lastCall?.[2]).toMatchObject({ user })
    mocks.fetchDittoAPI.mockResolvedValueOnce({ err: new Error("offline") })
    await expect(canConfirmWithPasskey(user)).resolves.toBe(false)
  })

  it("asks nothing where passkeys don't work", async () => {
    mocks.supported = false
    await expect(canConfirmWithPasskey(user)).resolves.toBe(false)
    mocks.supported = true
    mocks.native = true
    await expect(canConfirmWithPasskey(user)).resolves.toBe(false)
    expect(mocks.fetchDittoAPI).not.toHaveBeenCalled()
  })

  it("gets a proof for this step as the given account", async () => {
    mocks.fetchDittoAPI
      .mockResolvedValueOnce({ ok: { challengeId: "c", publicKey: {} } })
      .mockResolvedValueOnce({ ok: { verified: true, approvalProof: "p" } })
    mocks.authenticate.mockResolvedValueOnce({ credentialId: "k" })
    const { signal } = new AbortController()
    await expect(
      requestPasskeyConfirmationProof("account:merge", user, signal)
    ).resolves.toEqual({ ok: "p" })
    expect(mocks.authenticate).toHaveBeenCalledWith({}, signal)
    const [options, verify] = mocks.fetchDittoAPI.mock.calls
    expect(options?.[2]).toMatchObject({
      user,
      body: { purpose: "confirm_step", targetId: "account:merge" },
    })
    expect(verify?.[2]).toMatchObject({
      user,
      body: { challengeId: "c", credentialId: "k" },
    })
  })
})

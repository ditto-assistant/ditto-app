import { beforeEach, describe, expect, it, vi } from "vitest"

const electron = vi.hoisted(() => ({
  invoke: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
}))

vi.mock("electron", () => ({ ipcRenderer: { invoke: electron.invoke } }))

const { localWalletPreload } = await import("./preloadLocalWallet")

const ADDRESS = "5FA9nQDVg267DEd8m1ZypXLBnvN7SFxYwV7ndqSYGiN9TTpu"
const SIGNATURE = `0x${"ab".repeat(64)}`

describe("local wallet preload", () => {
  beforeEach(() => electron.invoke.mockReset())

  it("sends only the three operations main accepts", async () => {
    electron.invoke.mockResolvedValue({ ok: true, value: ADDRESS })
    await localWalletPreload.address()
    electron.invoke.mockResolvedValue({ ok: true, value: SIGNATURE })
    await localWalletPreload.signChallenge("Sign in to Ditto (x)")
    electron.invoke.mockResolvedValue({ ok: true, value: {} })
    await localWalletPreload.status()
    expect(electron.invoke.mock.calls).toEqual([
      ["desktop:local-wallet", "address"],
      ["desktop:local-wallet", "sign-challenge", "Sign in to Ditto (x)"],
      ["desktop:local-wallet", "status"],
    ])
    expect(Object.keys(localWalletPreload).sort()).toEqual([
      "address",
      "signChallenge",
      "status",
    ])
  })

  it("passes through a valid address and signature", async () => {
    electron.invoke.mockResolvedValueOnce({ ok: true, value: ADDRESS })
    await expect(localWalletPreload.address()).resolves.toEqual({
      ok: true,
      value: ADDRESS,
    })
    electron.invoke.mockResolvedValueOnce({ ok: true, value: SIGNATURE })
    await expect(localWalletPreload.signChallenge("m")).resolves.toEqual({
      ok: true,
      value: SIGNATURE,
    })
  })

  it("reads malformed answers as failed and keeps known codes", async () => {
    electron.invoke.mockResolvedValueOnce({ ok: true, value: "not-an-address" })
    await expect(localWalletPreload.address()).resolves.toEqual({
      ok: false,
      code: "failed",
    })
    electron.invoke.mockResolvedValueOnce({ ok: true, value: "0x1234" })
    await expect(localWalletPreload.signChallenge("m")).resolves.toEqual({
      ok: false,
      code: "failed",
    })
    electron.invoke.mockResolvedValueOnce({ ok: false, code: "refused" })
    await expect(localWalletPreload.signChallenge("m")).resolves.toEqual({
      ok: false,
      code: "refused",
    })
    electron.invoke.mockResolvedValueOnce({ ok: false, code: "unauthorized" })
    await expect(localWalletPreload.address()).resolves.toEqual({
      ok: false,
      code: "failed",
    })
    electron.invoke.mockResolvedValueOnce(undefined)
    await expect(localWalletPreload.address()).resolves.toEqual({
      ok: false,
      code: "failed",
    })
  })

  it("reads an unknown status as unavailable", async () => {
    electron.invoke.mockResolvedValueOnce({ ok: false, code: "unauthorized" })
    await expect(localWalletPreload.status()).resolves.toEqual({
      available: false,
      hasWallet: false,
      freshInstall: false,
    })
    electron.invoke.mockResolvedValueOnce({
      ok: true,
      value: { available: true, hasWallet: "yes", freshInstall: true },
    })
    await expect(localWalletPreload.status()).resolves.toEqual({
      available: true,
      hasWallet: false,
      freshInstall: true,
    })
  })
})

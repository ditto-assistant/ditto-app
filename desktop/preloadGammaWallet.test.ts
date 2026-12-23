import { beforeEach, describe, expect, it, vi } from "vitest"

const electron = vi.hoisted(() => ({
  invoke: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
}))

vi.mock("electron", () => ({ ipcRenderer: { invoke: electron.invoke } }))

const { gammaWalletPreload } = await import("./preloadGammaWallet")

const ADDRESS = "5FA9nQDVg267DEd8m1ZypXLBnvN7SFxYwV7ndqSYGiN9TTpu"
const PUBLISHER = "5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty"

describe("gamma wallet preload", () => {
  beforeEach(() => electron.invoke.mockReset())

  it("sends only the named operations main accepts", async () => {
    electron.invoke.mockResolvedValue({ ok: false, code: "failed" })
    await gammaWalletPreload.status()
    await gammaWalletPreload.address()
    await gammaWalletPreload.services()
    await gammaWalletPreload.balance()
    await gammaWalletPreload.importBtcliHotkey()
    await gammaWalletPreload.request({
      method: "POST",
      url: "https://router.heyditto.ai/v1/chat/completions",
      body: "{}",
      sessionId: "s-1",
    })
    expect(electron.invoke.mock.calls).toEqual([
      ["desktop:gamma-wallet", "status"],
      ["desktop:gamma-wallet", "address"],
      ["desktop:gamma-wallet", "services"],
      ["desktop:gamma-wallet", "balance"],
      ["desktop:gamma-wallet", "import-btcli"],
      [
        "desktop:gamma-wallet",
        "request",
        {
          method: "POST",
          url: "https://router.heyditto.ai/v1/chat/completions",
          body: "{}",
          sessionId: "s-1",
        },
      ],
    ])
    expect(Object.keys(gammaWalletPreload).sort()).toEqual([
      "address",
      "balance",
      "importBtcliHotkey",
      "request",
      "services",
      "status",
    ])
  })

  it("never forwards a renderer-chosen path or extra fields", async () => {
    electron.invoke.mockResolvedValue({ ok: false, code: "cancelled" })
    await (
      gammaWalletPreload.importBtcliHotkey as unknown as (p: string) => unknown
    )("/etc/passwd")
    await gammaWalletPreload.request({
      method: "GET",
      url: "https://router.heyditto.ai/v1/models",
      headers: { Authorization: "Bearer x" },
    } as never)
    expect(electron.invoke.mock.calls).toEqual([
      ["desktop:gamma-wallet", "import-btcli"],
      [
        "desktop:gamma-wallet",
        "request",
        { method: "GET", url: "https://router.heyditto.ai/v1/models" },
      ],
    ])
  })

  it("refuses malformed requests without calling main", async () => {
    await expect(
      gammaWalletPreload.request({ method: "POST", url: 1 } as never)
    ).resolves.toEqual({ ok: false, code: "refused" })
    await expect(
      gammaWalletPreload.request({
        method: "POST",
        url: "https://router.heyditto.ai/v1/messages",
        body: { a: 1 },
      } as never)
    ).resolves.toEqual({ ok: false, code: "refused" })
    expect(electron.invoke).not.toHaveBeenCalled()
  })

  it("shape-checks answers and reads anything else as failed", async () => {
    electron.invoke.mockResolvedValueOnce({ ok: true, value: ADDRESS })
    await expect(gammaWalletPreload.address()).resolves.toEqual({
      ok: true,
      value: ADDRESS,
    })
    electron.invoke.mockResolvedValueOnce({ ok: true, value: "nope" })
    await expect(gammaWalletPreload.address()).resolves.toEqual({
      ok: false,
      code: "failed",
    })
    electron.invoke.mockResolvedValueOnce({
      ok: true,
      value: {
        hotkey: ADDRESS,
        credited_usd: "5.00",
        used_usd: "1.25",
        remaining_usd: "3.75",
      },
    })
    await expect(gammaWalletPreload.balance()).resolves.toMatchObject({
      ok: true,
      value: { remaining_usd: "3.75" },
    })
    electron.invoke.mockResolvedValueOnce({
      ok: true,
      value: { hotkey: ADDRESS, remaining_usd: 3.75 },
    })
    await expect(gammaWalletPreload.balance()).resolves.toEqual({
      ok: false,
      code: "failed",
    })
    electron.invoke.mockResolvedValueOnce({
      ok: true,
      value: {
        netuid: 118,
        publisher: PUBLISHER,
        inferenceBase: "https://router.heyditto.ai",
        balanceUrl: "https://api.heyditto.ai/b",
        defaultModel: null,
      },
    })
    await expect(gammaWalletPreload.services()).resolves.toMatchObject({
      ok: true,
      value: { publisher: PUBLISHER },
    })
    electron.invoke.mockResolvedValueOnce({ ok: false, code: "unauthorized" })
    await expect(gammaWalletPreload.status()).resolves.toEqual({
      ok: false,
      code: "failed",
    })
    electron.invoke.mockResolvedValueOnce({ ok: false, code: "unsupported" })
    await expect(gammaWalletPreload.importBtcliHotkey()).resolves.toEqual({
      ok: false,
      code: "unsupported",
    })
  })
})

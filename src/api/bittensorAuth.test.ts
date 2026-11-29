import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ fetchDittoAPI: vi.fn() }))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: mocks.fetchDittoAPI,
  fetchDittoAPIOrThrow: vi.fn(),
}))

const {
  BittensorStatusSchema,
  fetchBittensorSignInEnabled,
  fetchBittensorStatus,
} = await import("./bittensorAuth")

describe("Bittensor status", () => {
  beforeEach(() => mocks.fetchDittoAPI.mockReset())

  it("reads instant start and mobileEnabled when the backend reports them", async () => {
    mocks.fetchDittoAPI.mockResolvedValue({
      ok: { enabled: true, instantStart: true, mobileEnabled: true },
    })
    await expect(fetchBittensorStatus()).resolves.toEqual({
      enabled: true,
      instantStart: true,
      mobileEnabled: true,
    })
    expect(mocks.fetchDittoAPI).toHaveBeenCalledWith(
      "/api/v5/auth/bittensor/status",
      BittensorStatusSchema
    )
  })

  it("reads a backend from before instant start and mobile flags as both off", async () => {
    mocks.fetchDittoAPI.mockResolvedValue({ ok: { enabled: true } })
    await expect(fetchBittensorStatus()).resolves.toEqual({
      enabled: true,
      instantStart: false,
      mobileEnabled: false,
    })
    await expect(fetchBittensorSignInEnabled()).resolves.toBe(true)
  })

  it("reads a 404 (flags off) as everything off", async () => {
    mocks.fetchDittoAPI.mockResolvedValue({ err: new Error("404") })
    await expect(fetchBittensorStatus()).resolves.toEqual({
      enabled: false,
      instantStart: false,
      mobileEnabled: false,
    })
    await expect(fetchBittensorSignInEnabled()).resolves.toBe(false)
  })

  it("reads instant start independently of wallet sign-in and keeps mobile off when sign-in is off", async () => {
    mocks.fetchDittoAPI.mockResolvedValue({
      ok: { enabled: false, instantStart: true, mobileEnabled: true },
    })
    await expect(fetchBittensorStatus()).resolves.toEqual({
      enabled: false,
      instantStart: true,
      mobileEnabled: false,
    })
    await expect(fetchBittensorSignInEnabled()).resolves.toBe(false)
  })
})

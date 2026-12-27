import { afterEach, describe, expect, it, vi } from "vitest"

const platform = vi.hoisted(() => ({ native: false, pwa: false }))
vi.mock("@/lib/platform", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/platform")>()),
  isNativePlatform: () => platform.native,
  getPlatformInfo: () => ({ isPWA: platform.pwa }),
}))

import { canOpenPlansBeside, openPlansBeside } from "./openPlans"

describe("opening Plans & usage beside the editor", () => {
  afterEach(() => {
    platform.native = false
    platform.pwa = false
    delete window.dittoDesktop
    vi.restoreAllMocks()
  })

  it("is offered on the web and desktop, not in the mobile apps or an installed web app", () => {
    expect(canOpenPlansBeside()).toBe(true)
    platform.pwa = true
    expect(canOpenPlansBeside()).toBe(false)
    platform.pwa = false
    platform.native = true
    expect(canOpenPlansBeside()).toBe(false)
  })

  it("reports whether the desktop app opened the browser", async () => {
    const openExternal = vi.fn()
    window.dittoDesktop = { openExternal } as unknown as NonNullable<
      typeof window.dittoDesktop
    >
    openExternal.mockResolvedValueOnce({ ok: true })
    expect(await openPlansBeside()).toBe(true)
    openExternal.mockResolvedValueOnce({ ok: false })
    expect(await openPlansBeside()).toBe(false)
    openExternal.mockRejectedValueOnce(new Error("blocked"))
    expect(await openPlansBeside()).toBe(false)
  })

  it("counts a new web window as opened", async () => {
    vi.spyOn(window, "open").mockReturnValue(null)
    expect(await openPlansBeside()).toBe(true)
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const originalLocation = window.location

describe("openURLForCurrentPlatform", () => {
  beforeEach(() => {
    vi.resetModules()
    delete window.dittoDesktop
  })

  afterEach(() => {
    vi.restoreAllMocks()
    Object.defineProperty(window, "location", {
      value: originalLocation,
      configurable: true,
    })
  })

  it("uses normal browser navigation outside the desktop app", async () => {
    const assign = vi.fn()
    Object.defineProperty(window, "location", {
      value: { assign },
      configurable: true,
    })

    const { openURLForCurrentPlatform } = await import("./desktop")
    await openURLForCurrentPlatform("https://checkout.stripe.com/test")

    expect(assign).toHaveBeenCalledWith("https://checkout.stripe.com/test")
  })

  it("uses the Electron bridge when running in the desktop app", async () => {
    const openExternal = vi.fn(() => Promise.resolve({ ok: true as const }))
    Object.defineProperty(window, "dittoDesktop", {
      value: {
        platform: "electron",
        openExternal,
        persistWindowStateForSmoke: vi.fn(),
        onCommand: vi.fn(),
      },
      configurable: true,
    })

    const { openURLForCurrentPlatform } = await import("./desktop")
    await openURLForCurrentPlatform("https://checkout.stripe.com/test")

    expect(openExternal).toHaveBeenCalledWith(
      "https://checkout.stripe.com/test"
    )
  })

  it("throws when the Electron bridge blocks a URL", async () => {
    Object.defineProperty(window, "dittoDesktop", {
      value: {
        platform: "electron",
        openExternal: vi.fn(() =>
          Promise.resolve({
            error: "URL is not allowlisted for external navigation",
            ok: false as const,
          })
        ),
        persistWindowStateForSmoke: vi.fn(),
        onCommand: vi.fn(),
      },
      configurable: true,
    })

    const { openURLForCurrentPlatform } = await import("./desktop")

    await expect(
      openURLForCurrentPlatform("https://example.invalid")
    ).rejects.toThrow("URL is not allowlisted")
  })
})

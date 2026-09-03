import { beforeEach, describe, expect, it, vi } from "vitest"
import { InAppBrowser } from "@capacitor/inappbrowser"
import {
  buildConsoleURL,
  consoleSurfaceForSettingsTab,
  openConsole,
  resolveConsoleOrigin,
} from "./consoleLinks"

const platformMocks = vi.hoisted(() => ({ native: false }))

vi.mock("@capacitor/inappbrowser", () => ({
  InAppBrowser: { openInExternalBrowser: vi.fn(() => Promise.resolve()) },
}))

vi.mock("@/lib/platform", () => ({
  isNativePlatform: () => platformMocks.native,
}))

describe("console links", () => {
  beforeEach(() => {
    platformMocks.native = false
    vi.restoreAllMocks()
  })

  it("uses the production admin origin without a redundant API override", () => {
    expect(
      buildConsoleURL("admin", { apiBaseURL: "https://api.heyditto.ai" })
    ).toBe("https://admin.heyditto.ai/")
  })

  it("preserves the selected staging backend and company context", () => {
    expect(
      buildConsoleURL("developer", {
        apiBaseURL: "https://staging-api-3.heyditto.ai",
        companyID: "company 1",
      })
    ).toBe(
      "https://developer.heyditto.ai/?apiBase=https%3A%2F%2Fstaging-api-3.heyditto.ai&company=company+1"
    )
  })

  it("maps only extracted settings tabs to consoles", () => {
    expect(consoleSurfaceForSettingsTab("companies")).toBe("admin")
    expect(consoleSurfaceForSettingsTab("developer")).toBe("developer")
    expect(consoleSurfaceForSettingsTab("general")).toBeNull()
  })

  it("accepts only the matching production or Cloudflare preview origin", () => {
    expect(
      resolveConsoleOrigin(
        "admin",
        "https://feat-console-bootstrap-sso-console-admin.omni-aura.workers.dev"
      )
    ).toBe(
      "https://feat-console-bootstrap-sso-console-admin.omni-aura.workers.dev"
    )
    expect(
      resolveConsoleOrigin(
        "developer",
        "https://1684b9b0-console-platform.omni-aura.workers.dev"
      )
    ).toBe("https://1684b9b0-console-platform.omni-aura.workers.dev")
    expect(
      resolveConsoleOrigin("admin", "https://attacker.example/redirect")
    ).toBe("https://admin.heyditto.ai")
    expect(
      resolveConsoleOrigin(
        "admin",
        "https://feat-console-bootstrap-sso-console-platform.omni-aura.workers.dev"
      )
    ).toBe("https://admin.heyditto.ai")
  })

  it("falls back to the current tab when a popup is blocked", async () => {
    vi.spyOn(window, "open").mockReturnValue(null)
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {})

    await expect(openConsole("admin")).resolves.toBe("same-tab")
    expect(click).toHaveBeenCalledOnce()
  })

  it("falls back to the current tab when native external launch fails", async () => {
    platformMocks.native = true
    vi.mocked(InAppBrowser.openInExternalBrowser).mockRejectedValueOnce(
      new Error("plugin unavailable")
    )
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {})

    await expect(openConsole("developer")).resolves.toBe("same-tab")
    expect(click).toHaveBeenCalledOnce()
  })
})

import { describe, expect, it, vi } from "vitest"
import { buildConsoleURL, consoleSurfaceForSettingsTab } from "./consoleLinks"

vi.mock("@capacitor/inappbrowser", () => ({
  InAppBrowser: { openInExternalBrowser: vi.fn() },
}))

describe("console links", () => {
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
})

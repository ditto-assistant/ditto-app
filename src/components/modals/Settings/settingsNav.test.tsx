import { beforeEach, describe, expect, it, vi } from "vitest"
import { settingsNavItems, settingsNavTitleForTab } from "./settingsNav"

const mocks = vi.hoisted(() => ({
  isNative: false,
}))

vi.mock("@/lib/platform", () => ({
  isNativePlatform: () => mocks.isNative,
}))

beforeEach(() => {
  mocks.isNative = false
})

describe("settingsNavTitleForTab", () => {
  it("keeps the account page title explicit", () => {
    expect(settingsNavTitleForTab("general")).toBe("Account Controls")
  })

  it("uses the settings item label for section page titles", () => {
    expect(settingsNavTitleForTab("apps")).toBe("Apps")
    expect(settingsNavTitleForTab("agents")).toBe("Agents")
    expect(settingsNavTitleForTab("models")).toBe("Models")
    expect(settingsNavTitleForTab("usage")).toBe("Usage")
    expect(settingsNavTitleForTab("friends")).toBe("Friends")
    expect(settingsNavTitleForTab("groups")).toBe("Dittos")
    expect(settingsNavTitleForTab("storage")).toBe("Private Storage")
    expect(settingsNavTitleForTab("keyboard")).toBe("Keyboard Shortcuts")
  })
})

describe("settingsNavItems", () => {
  it("does not include the removed app-store tab", () => {
    // Cast to string: "app-store" is no longer a member of SettingsSurfaceTab,
    // so the comparison is intentional at runtime even though the type is gone.
    const ids = settingsNavItems().map((item) => item.id as string)
    expect(ids).not.toContain("app-store")
    expect(settingsNavItems().some((item) => item.label === "App Store")).toBe(
      false
    )
  })

  it("keeps the apps, developer, and dev tabs", () => {
    const ids = settingsNavItems().map((item) => item.id)
    expect(ids).toContain("apps")
    expect(ids).toContain("developer")
    expect(ids).toContain("storage")
    expect(ids).toContain("keyboard")
    expect(ids).toContain("dev")
  })

  it("places keyboard shortcuts under Personalization", () => {
    expect(
      settingsNavItems().find((item) => item.id === "keyboard")?.section
    ).toBe("Personalization")
  })

  it("hides the Dev tab in native apps", () => {
    mocks.isNative = true

    const ids = settingsNavItems().map((item) => item.id)

    expect(ids).not.toContain("dev")
    expect(ids).toContain("developer")
  })
})

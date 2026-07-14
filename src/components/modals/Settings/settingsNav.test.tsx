import { describe, expect, it } from "vitest"
import { settingsNavItems, settingsNavTitleForTab } from "./settingsNav"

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
    expect(settingsNavTitleForTab("groups")).toBe("Groups")
    expect(settingsNavTitleForTab("storage")).toBe("Private Storage")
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
    expect(ids).toContain("dev")
  })
})

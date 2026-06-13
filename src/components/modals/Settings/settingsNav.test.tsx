import { describe, expect, it } from "vitest"
import { settingsNavTitleForTab } from "./settingsNav"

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
  })
})

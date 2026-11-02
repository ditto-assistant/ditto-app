import { describe, expect, it, vi } from "vitest"
import { GoogleStatusSchema } from "@/api/apps"
import { GOOGLE_APP_ICONS, GOOGLE_APPS } from "./GoogleIcons"

vi.mock("@/firebaseConfig", () => ({
  getAPIBaseURL: () => "https://api.example.com",
}))

describe("Google Drive app metadata", () => {
  it("exposes all four Drive tools and its icon", () => {
    const drive = GOOGLE_APPS.find((app) => app.id === "drive")

    expect(drive).toMatchObject({
      name: "Drive",
      toolCount: 4,
      settingsKey: "driveEnabled",
    })
    expect(GOOGLE_APP_ICONS.drive).toBeDefined()
  })

  it("defaults Drive to disabled against an older backend response", () => {
    const status = GoogleStatusSchema.parse({
      isConnected: false,
      gmailEnabled: false,
      calendarEnabled: false,
      docsEnabled: false,
      sheetsEnabled: false,
      accounts: [],
    })

    expect(status.driveEnabled).toBe(false)
  })
})

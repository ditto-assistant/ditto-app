import { describe, expect, it } from "vitest"
import { isNativeAppVisible } from "./nativeAppVisibility"

describe("isNativeAppVisible", () => {
  it("hides chat apps when the Connections surface is unavailable", () => {
    const features = {
      whatsapp: true,
      slack: true,
      discord: true,
      telegram: true,
    }

    for (const slug of ["whatsapp", "slack", "discord", "telegram"]) {
      expect(isNativeAppVisible(slug, features)).toBe(false)
    }
  })

  it("requires both the Connections flag and the app-specific flag", () => {
    const features = {
      chat_connectors: true,
      whatsapp: true,
      slack: false,
      discord: false,
      telegram: false,
    }

    expect(isNativeAppVisible("whatsapp", features)).toBe(true)
    expect(isNativeAppVisible("slack", features)).toBe(false)
    expect(isNativeAppVisible("discord", features)).toBe(false)
    expect(isNativeAppVisible("telegram", features)).toBe(false)
  })

  it("leaves native apps without feature requirements visible", () => {
    expect(isNativeAppVisible("github", {})).toBe(true)
    expect(isNativeAppVisible("google", {})).toBe(true)
  })
})

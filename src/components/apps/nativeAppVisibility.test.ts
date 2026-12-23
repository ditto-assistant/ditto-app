import { describe, expect, it } from "vitest"
import { isNativeAppVisible } from "./nativeAppVisibility"

describe("isNativeAppVisible", () => {
  it("shows WhatsApp, Slack and Telegram with an empty features map", () => {
    for (const slug of ["whatsapp", "slack", "telegram"]) {
      expect(isNativeAppVisible(slug, {})).toBe(true)
    }
  })

  it("keeps Discord behind its own flag", () => {
    expect(isNativeAppVisible("discord", {})).toBe(false)
    expect(isNativeAppVisible("discord", { discord: false })).toBe(false)
    expect(isNativeAppVisible("discord", { discord: true })).toBe(true)
  })

  it("leaves native apps without feature requirements visible", () => {
    expect(isNativeAppVisible("github", {})).toBe(true)
    expect(isNativeAppVisible("google", {})).toBe(true)
  })
})

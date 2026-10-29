import { describe, expect, it } from "vitest"
import { resolveDesktopApiBase } from "./apiBase"

describe("resolveDesktopApiBase", () => {
  it("defaults to production and accepts only Ditto HTTPS hosts", () => {
    expect(resolveDesktopApiBase(undefined, false)).toBe(
      "https://api.heyditto.ai"
    )
    expect(
      resolveDesktopApiBase("https://pr-12-api.heyditto.ai/x", false)
    ).toBe("https://pr-12-api.heyditto.ai")
    for (const hostile of [
      "https://api.heyditto.ai.evil.com",
      "http://api.heyditto.ai",
      "https://user:pass@api.heyditto.ai",
      "https://evilheyditto.ai",
      "not a url",
    ])
      expect(resolveDesktopApiBase(hostile, false)).toBe(
        "https://api.heyditto.ai"
      )
  })

  it("allows plain loopback only for the smoke profile", () => {
    expect(resolveDesktopApiBase("http://127.0.0.1:4100", false)).toBe(
      "https://api.heyditto.ai"
    )
    expect(resolveDesktopApiBase("http://127.0.0.1:4100", true)).toBe(
      "http://127.0.0.1:4100"
    )
  })
})

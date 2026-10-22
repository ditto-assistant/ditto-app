import { describe, expect, it } from "vitest"
import {
  canonicalPreviewAppURL,
  previewEnvironmentID,
  previewServiceURL,
  serviceURL,
} from "./previewEnvironment"

describe("unified preview services", () => {
  it("routes the matching raw Firebase PR channel to its trusted app origin", () => {
    const raw = new URL(
      "https://ditto-app-dev--pr2968-codex-telegram-emoji-00a9wo20.web.app/login?next=%2Fchats#messages"
    )
    expect(canonicalPreviewAppURL(raw, "https://pr-2968-api.heyditto.ai")).toBe(
      "https://pr-2968-app.heyditto.ai/login?next=%2Fchats#messages"
    )
    expect(
      canonicalPreviewAppURL(
        new URL(
          "https://ditto-v2--pr2968-codex-telegram-emoji-og3jbw6c.web.app/login"
        ),
        "https://pr-2968-api.heyditto.ai"
      )
    ).toBe("https://pr-2968-app.heyditto.ai/login")
  })
  it("does not redirect another PR or an unpinned Firebase channel", () => {
    const raw = new URL(
      "https://ditto-app-dev--pr2968-codex-telegram-emoji-00a9wo20.web.app/"
    )
    expect(
      canonicalPreviewAppURL(raw, "https://pr-2969-api.heyditto.ai")
    ).toBeNull()
    expect(canonicalPreviewAppURL(raw, null)).toBeNull()
    expect(
      canonicalPreviewAppURL(
        new URL("https://ditto-app-dev--pr2968.evil.test/"),
        "https://pr-2968-api.heyditto.ai"
      )
    ).toBeNull()
  })
  it.each(["app", "platform", "admin", "landing", "backroom", "api", "share"])(
    "keeps %s within the exact PR environment",
    (service) => {
      expect(previewEnvironmentID(`pr-2605-${service}.heyditto.ai`)).toBe(
        "2605"
      )
      expect(previewServiceURL("api", `pr-2605-${service}.heyditto.ai`)).toBe(
        "https://pr-2605-api.heyditto.ai"
      )
      expect(
        serviceURL(
          "platform",
          "/endpoints/e-1",
          `pr-2605-${service}.heyditto.ai`
        )
      ).toBe("https://pr-2605-platform.heyditto.ai/endpoints/e-1")
    }
  )
  it.each([
    "pr-0-app.heyditto.ai",
    "pr-01-admin.heyditto.ai",
    "pr-2-evil.heyditto.ai",
    "pr-2-app.heyditto.ai.evil.test",
    "pr-2-app.example.com",
  ])("rejects unknown host %s", (host) => {
    expect(previewEnvironmentID(host)).toBeNull()
  })
  it("preserves production URLs", () => {
    expect(serviceURL("platform", "/endpoints", "app.heyditto.ai")).toBe(
      "https://developer.heyditto.ai/endpoints"
    )
    expect(serviceURL("app", "", "admin.heyditto.ai")).toBe(
      "https://app.heyditto.ai"
    )
  })
})

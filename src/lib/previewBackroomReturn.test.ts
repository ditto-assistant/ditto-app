import { describe, expect, it } from "vitest"
import {
  previewBackroomReturn,
  sameOriginPostLoginPath,
} from "@/lib/previewBackroomReturn"

const LANE = "pr-3260-app.heyditto.ai"

describe("previewBackroomReturn", () => {
  it("accepts this lane's Backroom over https", () => {
    expect(
      previewBackroomReturn(
        "https://pr-3260-backroom.heyditto.ai/feature-flags?view=recipients#top",
        LANE
      )
    ).toBe(
      "https://pr-3260-backroom.heyditto.ai/feature-flags?view=recipients#top"
    )
    expect(
      previewBackroomReturn("https://pr-3260-backroom.heyditto.ai/", LANE)
    ).toBe("https://pr-3260-backroom.heyditto.ai/")
  })

  it("matches the app host case-insensitively", () => {
    expect(
      previewBackroomReturn(
        "https://pr-7-backroom.heyditto.ai/feedback",
        "PR-7-App.HeyDitto.ai"
      )
    ).toBe("https://pr-7-backroom.heyditto.ai/feedback")
  })

  it.each([
    ["another lane's Backroom", "https://pr-3261-backroom.heyditto.ai/x"],
    ["a numeric prefix of this lane", "https://pr-326-backroom.heyditto.ai/x"],
    ["a br-N Backroom", "https://br-3260-backroom.heyditto.ai/x"],
    ["production Backroom", "https://backroom.heyditto.ai/x"],
    ["plain http", "http://pr-3260-backroom.heyditto.ai/x"],
    ["a lookalike suffix", "https://pr-3260-backroom.heyditto.ai.evil.com/x"],
    ["a lookalike prefix", "https://evilpr-3260-backroom.heyditto.ai/x"],
    ["userinfo before the host", "https://evil@pr-3260-backroom.heyditto.ai/x"],
    ["the lane as userinfo", "https://pr-3260-backroom.heyditto.ai@evil.com/x"],
    ["an explicit port", "https://pr-3260-backroom.heyditto.ai:8443/x"],
    ["an explicit default port", "https://pr-3260-backroom.heyditto.ai:443/x"],
    ["a bare origin without a path", "https://pr-3260-backroom.heyditto.ai"],
    ["upper-case spelling", "HTTPS://PR-3260-BACKROOM.HEYDITTO.AI/x"],
    ["backslash spelling", "https:\\\\pr-3260-backroom.heyditto.ai/x"],
    ["protocol-relative", "//pr-3260-backroom.heyditto.ai/x"],
    ["protocol-relative elsewhere", "//evil.com/x"],
    ["a javascript: URL", "javascript:alert(document.domain)"],
    ["a data: URL", "data:text/html,<script>alert(1)</script>"],
    ["this app", "https://pr-3260-app.heyditto.ai/x"],
    ["a same-origin path", "/feature-flags"],
    ["an empty string", ""],
  ])("rejects %s", (_label, target) => {
    expect(previewBackroomReturn(target, LANE)).toBeNull()
  })

  it.each([
    "app.heyditto.ai",
    "staging-app.heyditto.ai",
    "localhost:3000",
    "pr-3260-app.heyditto.ai:8443",
    "pr-3260-platform.heyditto.ai",
    "pr-3260-backroom.heyditto.ai",
    "pr-0-app.heyditto.ai",
    "pr-3260-app.heyditto.ai.evil.com",
    "ditto-app-dev--pr3260-abc.web.app",
  ])("never accepts an absolute URL on host %s", (host) => {
    expect(
      previewBackroomReturn("https://pr-3260-backroom.heyditto.ai/x", host)
    ).toBeNull()
  })
})

describe("sameOriginPostLoginPath", () => {
  it("keeps app-internal paths", () => {
    expect(sameOriginPostLoginPath("/mcp/newkey")).toBe("/mcp/newkey")
    expect(sameOriginPostLoginPath("/?openModal=settings")).toBe(
      "/?openModal=settings"
    )
  })

  it.each([
    "https://pr-3260-backroom.heyditto.ai/x",
    "https://evil.com",
    "//evil.com",
    "/\\evil.com",
    "javascript:alert(1)",
    "",
  ])("sends %s to the app root", (target) => {
    expect(sameOriginPostLoginPath(target)).toBe("/")
  })
})

import { describe, expect, it } from "vitest"
import { resolveNativeNotificationHref } from "./nativeNotificationNavigation"

const webLocation = {
  href: "https://app.heyditto.ai/chat",
  origin: "https://app.heyditto.ai",
  protocol: "https:",
  host: "app.heyditto.ai",
}

describe("native notification navigation", () => {
  it("normalizes relative hrefs to an internal path", () => {
    expect(
      resolveNativeNotificationHref("/files?id=file-1#preview", webLocation)
    ).toEqual({
      url: "https://app.heyditto.ai/files?id=file-1#preview",
      path: "/files?id=file-1#preview",
    })
  })

  it("rejects external hrefs before route handling", () => {
    expect(
      resolveNativeNotificationHref(
        "https://example.com/agents?job=external",
        webLocation
      )
    ).toBeNull()
  })

  it("supports Capacitor's opaque iOS origin", () => {
    expect(
      resolveNativeNotificationHref("/agents?job=job-1", {
        href: "capacitor://localhost/chat",
        origin: "null",
        protocol: "capacitor:",
        host: "localhost",
      })
    ).toEqual({
      url: "capacitor://localhost/agents?job=job-1",
      path: "/agents?job=job-1",
    })
  })
})

import { describe, expect, it } from "vitest"
import {
  resolveNativeNotificationHref,
  safeNotificationHref,
} from "./nativeNotificationNavigation"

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

  it.each([
    "javascript:void(0)",
    "data:text/html,x",
    "blob:https://app.heyditto.ai/1",
    "//example.com/a",
    "/\\example.com/a",
    "\n//example.com",
    // Same origin by URL, another host once only the path is assigned.
    "/.//example.com/a",
    "https://app.heyditto.ai//example.com/a",
    "http://[",
  ])("rejects %j", (href) => {
    expect(resolveNativeNotificationHref(href, webLocation)).toBeNull()
    expect(safeNotificationHref(href)).toBe("")
  })

  it("keeps in-app paths when a notification is stored", () => {
    expect(safeNotificationHref("/files?id=1#a")).toBe("/files?id=1#a")
    expect(safeNotificationHref(`${window.location.origin}/agents`)).toBe(
      "/agents"
    )
    expect(safeNotificationHref("")).toBe("")
    expect(safeNotificationHref(undefined)).toBe("")
    expect(safeNotificationHref({ href: "/agents" })).toBe("")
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

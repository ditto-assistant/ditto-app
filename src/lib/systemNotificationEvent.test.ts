import { describe, expect, it } from "vitest"
import { systemNotificationMarker } from "./systemNotificationEvent"

describe("systemNotificationMarker", () => {
  it("draws the marker line of a system notification", () => {
    expect(
      systemNotificationMarker(
        "Skipped connecting an inbox",
        "system_notification"
      )
    ).toBe("Skipped connecting an inbox")
  })

  it("never applies to a typed message, whatever it says", () => {
    expect(systemNotificationMarker("Skipped connecting an inbox")).toBeNull()
    expect(
      systemNotificationMarker("Skipped connecting an inbox", "mcp")
    ).toBeNull()
  })

  it("still claims a notification that carries no marker", () => {
    expect(systemNotificationMarker("", "system_notification")).toBe("")
  })

  it("bounds a long marker", () => {
    const marker = systemNotificationMarker(
      "x".repeat(400),
      "system_notification"
    )
    expect(marker?.length).toBe(160)
  })
})

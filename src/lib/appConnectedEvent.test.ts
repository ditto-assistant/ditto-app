import { describe, expect, it } from "vitest"
import { appConnectedMarker } from "./appConnectedEvent"

// Mirrors backend core.appConnectedPrompt.
const prompt = (marker: string) =>
  `${marker}\n\n(App event from Ditto, not a message the person typed: they just connected Gmail. Reply to them now.)`

describe("appConnectedMarker", () => {
  it("reads the marker from a streaming turn's prompt", () => {
    expect(appConnectedMarker(prompt("Connected Gmail · me@example.com"))).toBe(
      "Connected Gmail · me@example.com"
    )
  })

  it("trusts the server-owned origin on history rows", () => {
    expect(appConnectedMarker("Connected Telegram", "app_connected")).toBe(
      "Connected Telegram"
    )
  })

  it("leaves ordinary messages alone", () => {
    expect(appConnectedMarker("Connected the dots yet?")).toBeNull()
    expect(appConnectedMarker("hello", "app_connected")).toBeNull()
    expect(appConnectedMarker(prompt("Hi there"))).toBeNull()
    expect(
      appConnectedMarker(`Connected ${"x".repeat(200)}`, "app_connected")
    ).toBeNull()
  })
})

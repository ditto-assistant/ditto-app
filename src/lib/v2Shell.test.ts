import { describe, expect, it } from "vitest"
import {
  resolveAppShellVariant,
  V2_PRIMARY_DESTINATIONS,
  v2DestinationForSurface,
} from "./v2Shell"

describe("V2 shell destination registry", () => {
  it("keeps the approved mobile information architecture in order", () => {
    expect(
      V2_PRIMARY_DESTINATIONS.map((destination) => destination.id)
    ).toEqual(["chats", "friends", "files", "search"])
  })

  it("maps both chat states to the Chats destination", () => {
    expect(v2DestinationForSurface("new-chat")).toBe("chats")
    expect(v2DestinationForSurface("chat")).toBe("chats")
  })

  it("does not present Account or task surfaces as primary destinations", () => {
    expect(v2DestinationForSurface("settings")).toBeNull()
    expect(v2DestinationForSurface("agent-tasks")).toBeNull()
  })
})

describe("local V2 shell selection", () => {
  it("defaults to V2 only when the caller declares a local build", () => {
    expect(resolveAppShellVariant("http://localhost/", true)).toBe("v2")
    expect(resolveAppShellVariant("https://app.heydittto.com/", false)).toBe(
      "legacy"
    )
  })

  it("supports explicit local preview and legacy fallback overrides", () => {
    expect(resolveAppShellVariant("http://localhost/?shell=legacy", true)).toBe(
      "legacy"
    )
    expect(resolveAppShellVariant("http://localhost/?shell=v2", false)).toBe(
      "v2"
    )
  })
})

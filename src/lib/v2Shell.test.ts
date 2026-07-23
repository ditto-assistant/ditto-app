import { describe, expect, it } from "vitest"
import {
  resolveAppShellVariant,
  shouldShowV2Dock,
  shouldShowV2MobileCreate,
  V2_DOCK_DESTINATIONS,
  V2_PRIMARY_DESTINATIONS,
  V2_SEARCH_DESTINATION,
  v2DestinationForSurface,
} from "./v2Shell"

describe("V2 shell destination registry", () => {
  it("keeps the approved mobile information architecture in order", () => {
    expect(
      V2_PRIMARY_DESTINATIONS.map((destination) => destination.id)
    ).toEqual(["chats", "files", "friends", "search"])
    expect(V2_DOCK_DESTINATIONS.map((destination) => destination.id)).toEqual([
      "chats",
      "files",
      "friends",
    ])
    expect(
      V2_DOCK_DESTINATIONS.find((destination) => destination.id === "files")
        ?.label
    ).toBe("Storage")
    expect(V2_SEARCH_DESTINATION.id).toBe("search")
  })

  it("maps both chat states to the Chats destination", () => {
    expect(v2DestinationForSurface("new-chat")).toBe("chats")
    expect(v2DestinationForSurface("chat")).toBe("chats")
  })

  it("nests the Memories surface under Storage", () => {
    expect(v2DestinationForSurface("memories")).toBe("files")
  })

  it("does not present Account or task surfaces as primary destinations", () => {
    expect(v2DestinationForSurface("settings")).toBeNull()
    expect(v2DestinationForSurface("agent-tasks")).toBeNull()
  })

  it("keeps the dock present throughout the app except inside settings", () => {
    expect(shouldShowV2Dock("search")).toBe(true)
    expect(shouldShowV2Dock("files")).toBe(true)
    expect(shouldShowV2Dock("chat")).toBe(true)
    expect(shouldShowV2Dock("settings")).toBe(false)
  })

  it("does not duplicate Create on surfaces that already own the composer", () => {
    expect(shouldShowV2MobileCreate("new-chat")).toBe(false)
    expect(shouldShowV2MobileCreate("chat")).toBe(false)
    expect(shouldShowV2MobileCreate("files")).toBe(true)
    expect(shouldShowV2MobileCreate("friends")).toBe(true)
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

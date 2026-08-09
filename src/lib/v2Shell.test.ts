import { afterEach, describe, expect, it } from "vitest"
import {
  requestSettings,
  returnFromSettings,
  setMainSurface,
} from "@/hooks/useHomeScreen"
import {
  resolveAppShellVariant,
  shouldShowV2Composer,
  shouldShowV2Dock,
  shouldShowV2MasterSidebar,
  V2_DOCK_DESTINATIONS,
  V2_PRIMARY_DESTINATIONS,
  V2_SEARCH_DESTINATION,
  v2DestinationForSurface,
} from "./v2Shell"

describe("V2 shell destination registry", () => {
  afterEach(() => {
    setMainSurface("new-chat")
    requestSettings()
    returnFromSettings()
  })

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
      V2_PRIMARY_DESTINATIONS.map((destination) => destination.label)
    ).toEqual(["Chats", "Files", "Friends", "Search"])
    expect(
      V2_PRIMARY_DESTINATIONS.some(
        (destination) => destination.label === "Storage"
      )
    ).toBe(false)
    expect(V2_SEARCH_DESTINATION.id).toBe("search")
  })

  it("maps both chat states to the Chats destination", () => {
    expect(v2DestinationForSurface("new-chat")).toBe("chats")
    expect(v2DestinationForSurface("chat")).toBe("chats")
  })

  it("nests the Memories surface under Files", () => {
    expect(v2DestinationForSurface("memories")).toBe("files")
  })

  it("keeps Settings aligned to its return destination", () => {
    setMainSurface("files")
    requestSettings()
    expect(v2DestinationForSurface("settings")).toBe("files")

    returnFromSettings()
    setMainSurface("friends")
    requestSettings()
    expect(v2DestinationForSurface("settings")).toBe("friends")
  })

  it("falls back to Chats when Settings has no primary return destination", () => {
    setMainSurface("agent-tasks")
    requestSettings()
    expect(v2DestinationForSurface("settings")).toBe("chats")
    expect(v2DestinationForSurface("agent-tasks")).toBeNull()
  })

  it("keeps the canonical dock present throughout every main surface", () => {
    expect(shouldShowV2Dock("search")).toBe(true)
    expect(shouldShowV2Dock("files")).toBe(true)
    expect(shouldShowV2Dock("chat")).toBe(true)
    expect(shouldShowV2Dock("settings")).toBe(true)
    expect(shouldShowV2Dock("agent-tasks")).toBe(true)
  })

  it("reserves the master sidebar for real master-detail surfaces", () => {
    for (const surface of [
      "new-chat",
      "chat",
      "friends",
      "settings",
    ] as const) {
      expect(shouldShowV2MasterSidebar(surface)).toBe(true)
    }

    for (const surface of [
      "files",
      "search",
      "memories",
      "agent-tasks",
    ] as const) {
      expect(shouldShowV2MasterSidebar(surface)).toBe(false)
    }
  })

  it("keeps the command composer available throughout every main surface", () => {
    for (const surface of [
      "new-chat",
      "chat",
      "settings",
      "friends",
      "files",
      "search",
      "memories",
      "agent-tasks",
    ] as const) {
      expect(shouldShowV2Composer(surface)).toBe(true)
    }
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

  // The app drops query strings across its own navigations (most visibly the
  // signed-out redirect to /login), so a remembered choice is what keeps a
  // reviewer in the shell they asked for after signing in.
  it("remembers V2 for previews without letting stale legacy disable local V2", () => {
    expect(
      resolveAppShellVariant("https://preview.web.app/", false, "v2")
    ).toBe("v2")
    expect(
      resolveAppShellVariant("https://preview.web.app/", true, "legacy")
    ).toBe("v2")
  })

  it("lets an explicit param override the stored choice", () => {
    expect(
      resolveAppShellVariant(
        "https://preview.web.app/?shell=legacy",
        false,
        "v2"
      )
    ).toBe("legacy")
    expect(
      resolveAppShellVariant(
        "https://preview.web.app/?shell=v2",
        false,
        "legacy"
      )
    ).toBe("v2")
  })

  it("falls back to the build default when nothing is stored", () => {
    expect(
      resolveAppShellVariant("https://preview.web.app/", false, null)
    ).toBe("legacy")
    expect(resolveAppShellVariant("http://localhost/", true, null)).toBe("v2")
  })
})

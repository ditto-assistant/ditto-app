import { afterEach, describe, expect, it } from "vitest"
import {
  requestSettings,
  returnFromSettings,
  setMainSurface,
} from "@/hooks/useHomeScreen"
import {
  clearLegacyAppShellPreference,
  LEGACY_APP_SHELL_STORAGE_KEY,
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

  it("maps every remaining surface to a dock destination", () => {
    // `agent-tasks` was the only surface with no destination, and it is gone
    // with its screen — so the null branch is now unreachable by construction.
    for (const surface of [
      "new-chat",
      "chat",
      "settings",
      "friends",
      "files",
      "search",
      "memories",
    ] as const) {
      if (surface === "settings") continue
      expect(v2DestinationForSurface(surface), surface).not.toBeNull()
    }
  })

  it("keeps the canonical dock present throughout every main surface", () => {
    expect(shouldShowV2Dock("search")).toBe(true)
    expect(shouldShowV2Dock("files")).toBe(true)
    expect(shouldShowV2Dock("chat")).toBe(true)
    expect(shouldShowV2Dock("settings")).toBe(true)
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
    ] as const) {
      expect(shouldShowV2Composer(surface)).toBe(true)
    }
  })
})

// The `?shell=` selector is gone: V2 is the only shell. Links people already
// pasted around still carry the param, so the contract we care about now is
// that nothing reads it and no stored pin can send anyone somewhere else.
describe("retired app shell selector", () => {
  afterEach(() => {
    window.localStorage.clear()
  })

  it("exposes no shell-variant resolver for callers to branch on", async () => {
    const shellModule = await import("./v2Shell")
    expect(shellModule).not.toHaveProperty("resolveAppShellVariant")
    expect(shellModule).not.toHaveProperty("currentAppShellVariant")
    expect(shellModule).not.toHaveProperty("isV2AppShell")
  })

  it("clears a legacy pin left behind by the old selector", () => {
    window.localStorage.setItem(LEGACY_APP_SHELL_STORAGE_KEY, "legacy")

    clearLegacyAppShellPreference()

    expect(window.localStorage.getItem(LEGACY_APP_SHELL_STORAGE_KEY)).toBeNull()
  })

  it("stays silent when localStorage is unavailable", () => {
    const getItem = window.localStorage.getItem
    const removeItem = window.localStorage.removeItem
    window.localStorage.removeItem = () => {
      throw new Error("blocked")
    }

    expect(() => clearLegacyAppShellPreference()).not.toThrow()

    window.localStorage.getItem = getItem
    window.localStorage.removeItem = removeItem
  })
})

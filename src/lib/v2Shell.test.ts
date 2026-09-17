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
  V2_DESKTOP_MEDIA_QUERY,
  V2_DOCK_DESTINATIONS,
  V2_PRIMARY_DESTINATIONS,
  V2_TEMPORARY_DESTINATION,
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
    ).toEqual(["chats", "files", "friends", "temporary"])
    expect(V2_DOCK_DESTINATIONS.map((destination) => destination.id)).toEqual([
      "chats",
      "files",
      "friends",
    ])
    expect(
      V2_PRIMARY_DESTINATIONS.map((destination) => destination.label)
    ).toEqual(["Chats", "Folders", "Social", "Temporary"])
    expect(
      V2_PRIMARY_DESTINATIONS.some(
        (destination) => destination.label === "Storage"
      )
    ).toBe(false)
    expect(V2_TEMPORARY_DESTINATION.id).toBe("temporary")
  })

  it("starts desktop mode at the Tailwind lg boundary", () => {
    expect(V2_DESKTOP_MEDIA_QUERY).toBe("(min-width: 1024px)")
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

  it("keeps Tasks and its Settings return path inside Folders", () => {
    setMainSurface("agent-tasks")
    requestSettings()
    expect(v2DestinationForSurface("settings")).toBe("files")
    expect(v2DestinationForSurface("agent-tasks")).toBe("files")
  })

  it("keeps the canonical dock present throughout every main surface", () => {
    expect(shouldShowV2Dock("temporary")).toBe(true)
    expect(shouldShowV2Dock("files")).toBe(true)
    expect(shouldShowV2Dock("chat")).toBe(true)
    expect(shouldShowV2Dock("settings")).toBe(true)
    expect(shouldShowV2Dock("agent-tasks")).toBe(true)
  })

  // Temporary Chats keep the composer because a temporary chat IS a chat: it
  // borrows the same input, with its draft kept apart from the chat draft. You
  // could find something and then had to leave to say anything about it.
  it("keeps the command composer on conversational surfaces and Temporary Chats", () => {
    for (const surface of ["new-chat", "chat", "temporary"] as const) {
      expect(shouldShowV2Composer(surface)).toBe(true)
    }
  })

  it("gives the narrow Chats directory sole ownership of its lower viewport", () => {
    expect(shouldShowV2Composer("new-chat", "list", false)).toBe(false)
    expect(shouldShowV2Composer("new-chat", "list", false, true)).toBe(true)
    expect(shouldShowV2Composer("new-chat", "list", true)).toBe(true)
    expect(shouldShowV2Composer("chat", "list", false)).toBe(true)
  })

  it("removes the composer from every browsing surface", () => {
    for (const surface of [
      "settings",
      "friends",
      "memories",
      "agent-tasks",
    ] as const) {
      expect(shouldShowV2Composer(surface)).toBe(false)
    }
    expect(shouldShowV2Composer("files", "list")).toBe(false)
    expect(shouldShowV2Composer("files", "create")).toBe(false)
    expect(shouldShowV2Composer("files", "editor")).toBe(false)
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

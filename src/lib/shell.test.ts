import { flush } from "solid-js"
import { afterEach, describe, expect, it } from "vitest"
import { setActiveCodeThreadId } from "@/lib/codeThreads"
import {
  requestAgentTasks,
  requestCode,
  requestSettings,
  returnFromSettings,
  setMainSurface,
} from "@/hooks/useHomeScreen"
import {
  ALL_DESTINATIONS,
  clearLegacyAppShellPreference,
  DESKTOP_MEDIA_QUERY,
  destinationForSurface,
  DOCK_DESTINATIONS,
  LEGACY_APP_SHELL_STORAGE_KEY,
  MORE_DESTINATIONS,
  navigationEntryIsCurrent,
  panelShowsChats,
  PRIMARY_DESTINATIONS,
  shouldShowComposer,
  shouldShowDock,
  TEMPORARY_DESTINATION,
} from "./shell"
import {
  NAVIGATION_SPACE_TABS,
  navigationSpaceTitle,
} from "@/lib/navigationSpaces"
import {
  SETTINGS_SECTION_ORDER,
  settingsSectionLabel,
} from "@/components/modals/Settings/settingsNav"

describe("V2 shell destination registry", () => {
  afterEach(() => {
    setMainSurface("new-chat")
    flush()
    requestSettings()
    flush()
    returnFromSettings()
    flush()
  })

  it("maps the agent-tasks surface to Code or the Library by its view", () => {
    requestCode()
    flush()
    expect(destinationForSurface("agent-tasks")).toBe("code")
    expect(panelShowsChats("agent-tasks")).toBe(false)
    expect(shouldShowComposer("agent-tasks")).toBe(false)
    requestAgentTasks()
    flush()
    expect(destinationForSurface("agent-tasks")).toBe("files")
  })

  it("keeps the approved mobile information architecture in order", () => {
    // Content first; Customize is one entry, and Friends / Temporary chat
    // move under More.
    expect(PRIMARY_DESTINATIONS.map((destination) => destination.id)).toEqual([
      "chats",
      "code",
      "files",
      "ai",
    ])
    expect(DOCK_DESTINATIONS.map((destination) => destination.id)).toEqual([
      "chats",
      "files",
      "friends",
    ])
    expect(
      PRIMARY_DESTINATIONS.map((destination) => destination.label)
    ).toEqual(["Chats", "Code", "Library", "Customize"])
    expect(MORE_DESTINATIONS).toEqual(["friends", "temporary"])
    // Every visible or More destination resolves through the full registry.
    for (const id of [
      ...PRIMARY_DESTINATIONS.map((destination) => destination.id),
      ...MORE_DESTINATIONS,
    ]) {
      expect(ALL_DESTINATIONS.some((item) => item.id === id)).toBe(true)
    }
    expect(navigationEntryIsCurrent("ai", "ai")).toBe(true)
    expect(navigationEntryIsCurrent("files", "ai")).toBe(false)
    expect(
      PRIMARY_DESTINATIONS.some(
        (destination) => destination.label === "Storage"
      )
    ).toBe(false)
    expect(TEMPORARY_DESTINATION.id).toBe("temporary")
  })

  it("starts desktop mode at the Tailwind lg boundary", () => {
    expect(DESKTOP_MEDIA_QUERY).toBe("(min-width: 1024px)")
  })

  it("maps both chat states to the Chats destination", () => {
    expect(destinationForSurface("new-chat")).toBe("chats")
    expect(destinationForSurface("chat")).toBe("chats")
    // A Ditto Code task's thread is a chat thread framed as Code.
    setActiveCodeThreadId("thread-code-1")
    flush()
    expect(destinationForSurface("chat")).toBe("code")
    expect(panelShowsChats("chat")).toBe(false)
    setActiveCodeThreadId(null)
    flush()
    expect(destinationForSurface("chat")).toBe("chats")
  })

  it("nests the Memories surface under Files", () => {
    expect(destinationForSurface("memories")).toBe("files")
  })

  it("selects Customize for both of its groups", () => {
    expect(destinationForSurface("ai")).toBe("ai")
    expect(destinationForSurface("connections")).toBe("ai")
    expect(destinationForSurface("settings")).toBeNull()
  })

  it("keeps Tasks in Folders and Archive in Chats", () => {
    expect(destinationForSurface("agent-tasks")).toBe("files")
    expect(destinationForSurface("archived")).toBe("chats")
  })

  it("keeps the canonical dock present throughout every main surface", () => {
    expect(shouldShowDock("temporary")).toBe(true)
    expect(shouldShowDock("files")).toBe(true)
    expect(shouldShowDock("chat")).toBe(true)
    expect(shouldShowDock("settings")).toBe(true)
    expect(shouldShowDock("agent-tasks")).toBe(true)
  })

  // Temporary Chats keep the composer because a temporary chat IS a chat: it
  // borrows the same input, with its draft kept apart from the chat draft. You
  // could find something and then had to leave to say anything about it.
  it("keeps the command composer on conversational surfaces and Temporary Chats", () => {
    for (const surface of ["new-chat", "chat", "temporary"] as const) {
      expect(shouldShowComposer(surface)).toBe(true)
    }
  })

  it("gives the narrow Chats directory sole ownership of its lower viewport", () => {
    expect(shouldShowComposer("new-chat", "list", false)).toBe(false)
    expect(shouldShowComposer("new-chat", "list", false, true)).toBe(true)
    expect(shouldShowComposer("new-chat", "list", true)).toBe(true)
    expect(shouldShowComposer("chat", "list", false)).toBe(true)
  })

  it("removes the composer from every browsing surface", () => {
    for (const surface of [
      "settings",
      "ai",
      "connections",
      "archived",
      "friends",
      "memories",
      "agent-tasks",
    ] as const) {
      expect(shouldShowComposer(surface)).toBe(false)
    }
    expect(shouldShowComposer("files", "list")).toBe(false)
    expect(shouldShowComposer("files", "create")).toBe(false)
    expect(shouldShowComposer("files", "editor")).toBe(false)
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
    const shellModule = await import("./shell")
    expect(shellModule).not.toHaveProperty("resolveAppShellVariant")
    expect(shellModule).not.toHaveProperty("currentAppShellVariant")
    expect(shellModule).not.toHaveProperty("isAppShell")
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

describe("Customize has one name (DITTO-2122)", () => {
  it("is one destination, landing on its first Ditto tab", () => {
    expect(ALL_DESTINATIONS.map((destination) => destination.id)).not.toContain(
      "connections"
    )
    expect(
      ALL_DESTINATIONS.filter(
        (destination) => destination.label === "Customize"
      )
    ).toEqual([{ id: "ai", label: "Customize", path: "/ai/instructions" }])
    expect(NAVIGATION_SPACE_TABS.ai[0]).toBe("instructions")
    // Its Connections tabs are still Customize.
    expect(destinationForSurface("connections")).toBe("ai")
    expect(destinationForSurface("ai")).toBe("ai")
    expect(panelShowsChats("connections")).toBe(false)
  })

  it("never titles the space or a group Agents & AI", () => {
    expect(navigationSpaceTitle("ai")).toBe("Customize")
    expect(navigationSpaceTitle("connections")).toBe("Customize")
    expect(navigationSpaceTitle("settings")).toBe("Settings")
    const labels = SETTINGS_SECTION_ORDER.map(settingsSectionLabel)
    expect(labels).not.toContain("Agents & AI")
    expect(labels).toContain("Ditto")
    expect(labels).toContain("Connections")
  })
})

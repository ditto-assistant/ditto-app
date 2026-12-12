import { flush } from "solid-js"
import { afterEach, describe, expect, it } from "vitest"
import {
  setActiveCodeRouterThreadId,
  setActiveCodeThreadId,
  setActivePersonalPRThreadId,
} from "@/lib/codeThreads"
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
import { SETTINGS_TABS } from "@/lib/navigationSpaces"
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
    // Content only: configuration is Settings (DITTO-2472), and Friends /
    // Temporary chat move under More.
    expect(PRIMARY_DESTINATIONS.map((destination) => destination.id)).toEqual([
      "chats",
      "code",
      "files",
    ])
    expect(DOCK_DESTINATIONS.map((destination) => destination.id)).toEqual([
      "chats",
      "files",
      "friends",
    ])
    expect(
      PRIMARY_DESTINATIONS.map((destination) => destination.label)
    ).toEqual(["Chats", "Code", "Library"])
    expect(MORE_DESTINATIONS).toEqual(["friends", "temporary"])
    // Every visible or More destination resolves through the full registry.
    for (const id of [
      ...PRIMARY_DESTINATIONS.map((destination) => destination.id),
      ...MORE_DESTINATIONS,
    ]) {
      expect(ALL_DESTINATIONS.some((item) => item.id === id)).toBe(true)
    }
    expect(navigationEntryIsCurrent("files", "files")).toBe(true)
    expect(navigationEntryIsCurrent("files", "chats")).toBe(false)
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
    // A Ditto Router thread stays framed in Code without claiming a Code job.
    setActiveCodeRouterThreadId("inference:laptop-s1")
    flush()
    expect(destinationForSurface("chat")).toBe("code")
    expect(panelShowsChats("chat")).toBe(false)
    setActiveCodeRouterThreadId(null)
    flush()
    expect(destinationForSurface("chat")).toBe("chats")
    // A personal GitHub PR review thread stays framed in Code so switching back
    // to PRs or Code sidebar works without jumping to Chats.
    setActivePersonalPRThreadId("thread-pr-42")
    flush()
    expect(destinationForSurface("chat")).toBe("code")
    expect(panelShowsChats("chat")).toBe(false)
    setActivePersonalPRThreadId(null)
    flush()
    expect(destinationForSurface("chat")).toBe("chats")
  })

  it("nests the Memories surface under Files", () => {
    expect(destinationForSurface("memories")).toBe("files")
  })

  it("selects no primary destination while Settings is open", () => {
    expect(destinationForSurface("settings")).toBeNull()
    expect(panelShowsChats("settings")).toBe(false)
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

  it("keeps the prompt composer visible on chat and new-chat surfaces at every viewport", () => {
    expect(shouldShowComposer("new-chat", "list", false)).toBe(true)
    expect(shouldShowComposer("new-chat", "list", false, true)).toBe(true)
    expect(shouldShowComposer("new-chat", "list", true)).toBe(true)
    expect(shouldShowComposer("chat", "list", false)).toBe(true)
  })

  it("removes the composer from every browsing surface", () => {
    for (const surface of [
      "settings",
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

describe("Customize is folded into Settings (DITTO-2472)", () => {
  it("is not a destination anywhere", () => {
    const ids: string[] = ALL_DESTINATIONS.map((destination) => destination.id)
    expect(ids).not.toContain("ai")
    expect(ids).not.toContain("connections")
    expect(
      ALL_DESTINATIONS.some((destination) => destination.label === "Customize")
    ).toBe(false)
    expect(
      ALL_DESTINATIONS.some((destination) =>
        /^\/(ai|connections|customize)\b/.test(destination.path)
      )
    ).toBe(false)
  })

  it("keeps every former Customize page as a Settings tab", () => {
    for (const tab of [
      "instructions",
      "groups",
      "models",
      "workflows",
      "ditto-code",
      "agents",
      "apps",
      "mcp",
    ] as const) {
      expect(SETTINGS_TABS).toContain(tab)
    }
  })

  it("titles its groups as Settings sections, never Agents & AI", () => {
    const labels = SETTINGS_SECTION_ORDER.map(settingsSectionLabel)
    expect(labels).not.toContain("Agents & AI")
    expect(labels).toEqual(["Personal", "Assistant", "More"])
  })
})

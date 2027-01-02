import { describe, expect, it } from "vitest"
import {
  navigationPathForTab,
  SETTINGS_TAB_LAYOUTS,
} from "@/lib/navigationSpaces"
import type { SettingsSurfaceTab } from "@/hooks/useHomeScreen"
import {
  currentLiveSurfaceKey,
  findLiveDestination,
  isShellPath,
  liveDestinations,
  liveDestinationSummaries,
  type LiveShellState,
  MAX_LIVE_DESTINATION_DESCRIPTION,
  MAX_LIVE_DESTINATION_LABEL,
  MAX_LIVE_DESTINATIONS,
} from "@/lib/liveDestinations"
import { parsePathToView } from "@/lib/viewRoutes"

const shellState = (path: string): LiveShellState => {
  const view = parsePathToView(path)
  return {
    pathname: path,
    surface: view.surface,
    settingsTab: view.settingsTab ?? "general",
    memoriesTab: view.memoriesTab ?? "map",
    agentTasksView: view.codeView ? "code" : "tasks",
    filesMemoryView: view.filesMemoryView ?? "closed",
    filesCategory: view.filesCategory,
    mainChat: view.surface === "chat" && !view.threadId,
  }
}

describe("live destination registry", () => {
  it("has unique keys and fits the client_context bounds", () => {
    const keys = liveDestinations().map((entry) => entry.key)
    expect(new Set(keys).size).toBe(keys.length)
    const summaries = liveDestinationSummaries()
    expect(summaries.length).toBeLessThanOrEqual(MAX_LIVE_DESTINATIONS)
    expect(summaries.length).toBe(keys.length)
    for (const summary of summaries) {
      expect(summary.label.length).toBeLessThanOrEqual(
        MAX_LIVE_DESTINATION_LABEL
      )
      expect(summary.description.length).toBeLessThanOrEqual(
        MAX_LIVE_DESTINATION_DESCRIPTION
      )
      expect(summary.label.trim()).not.toBe("")
      expect(Object.keys(summary).sort()).toEqual([
        "aliases",
        "description",
        "key",
        "label",
      ])
    }
  })

  // Keys keep the group a page was in (a wire contract), but every page is
  // a Settings page now (DITTO-2472).
  it("covers every Settings page except staff/desktop-only tabs, under /settings", () => {
    for (const [group, tabs] of Object.entries(SETTINGS_TAB_LAYOUTS)) {
      for (const tab of tabs as readonly SettingsSurfaceTab[]) {
        const entry = findLiveDestination(`${group}.${tab}`)
        if (["dev", "local-computer", "launcher"].includes(tab)) {
          expect(entry).toBeNull()
          continue
        }
        expect(entry, `${group}.${tab}`).not.toBeNull()
        expect(entry!.key).toBe(`${group}.${tab}`)
        expect(entry!.target).toEqual({
          kind: "view",
          path: navigationPathForTab(tab),
        })
      }
    }
  })

  it("sends no destination to a retired Customize URL", () => {
    for (const entry of liveDestinations()) {
      expect(entry.target.path, entry.key).not.toMatch(
        /^\/(ai|connections|customize)(\/|$)/
      )
    }
  })

  it("covers the primary surfaces voice users ask for", () => {
    for (const key of [
      "chats",
      "chat.main",
      "chats.archived",
      "temporary",
      "friends",
      "files",
      "tasks",
      "code",
      "memories.map",
      "memories.subjects",
      "memories.insights",
      "memories.facts",
      "browser",
      "settings",
      "ai",
      "connections",
      "ai.groups",
      "connections.apps",
      "rewards",
    ]) {
      expect(findLiveDestination(key), key).not.toBeNull()
    }
    expect(findLiveDestination("nope")).toBeNull()
    expect(findLiveDestination(42)).toBeNull()
  })

  it("routes outside-shell pages through the router and the rest through the shell", () => {
    for (const entry of liveDestinations()) {
      expect(isShellPath(entry.target.path), entry.key).toBe(
        entry.target.kind === "view"
      )
    }
    expect(isShellPath("/")).toBe(true)
    expect(isShellPath("/chat/abc")).toBe(true)
    expect(isShellPath("/rewards")).toBe(false)
    expect(isShellPath("/connect/oauth/google")).toBe(false)
    // A shell path that merely starts with a route prefix's letters.
    expect(isShellPath("/rewardsish")).toBe(true)
  })

  it("reports the surface each view destination lands on as that destination", () => {
    // Container destinations open their first page, which has its own key.
    const landsOn: Record<string, string> = {
      settings: "settings.general",
      ai: "ai.instructions",
      connections: "connections.apps",
    }
    for (const entry of liveDestinations()) {
      if (entry.target.kind !== "view") continue
      expect(
        currentLiveSurfaceKey(shellState(entry.target.path)),
        entry.key
      ).toBe(landsOn[entry.key] ?? entry.key)
    }
  })

  // Secrets and Private storage moved to Settings (DITTO-2126): a key from an
  // older client context still finds the page.
  it("resolves a pre-move destination key to the tab's current home", () => {
    expect(findLiveDestination("connections.secrets")?.key).toBe(
      "settings.secrets"
    )
    expect(findLiveDestination("connections.storage")?.key).toBe(
      "settings.storage"
    )
    // Teleport moved to its own tab under Data controls and preserves repo aliases.
    const teleport = findLiveDestination("connections.teleport")
    expect(teleport?.key).toBe("settings.teleport")
    expect(teleport?.aliases).toEqual(
      expect.arrayContaining(["github", "repositories"])
    )
    expect(findLiveDestination("connections.nope")).toBeNull()
    expect(findLiveDestination("nope")).toBeNull()
  })

  it("reports another agent's chat as chat, not Main's key", () => {
    expect(
      currentLiveSurfaceKey({ ...shellState("/chat/t-ops"), mainChat: false })
    ).toBe("chat")
  })

  it("names route pages by their key and unknown routes by path", () => {
    expect(currentLiveSurfaceKey(shellState("/rewards"))).toBe("rewards")
    expect(currentLiveSurfaceKey(shellState("/device"))).toBe("route:/device")
  })
})

import { describe, expect, it } from "vitest"
import {
  getInlineSettingsActionTarget,
  getUiActionDescription,
  getUiActionLabel,
  parseUiActionResult,
  type UiSettingsTab,
} from "./uiActions"
import type { SettingsFocusTab, SettingsFocusTarget } from "./settingsTargets"

describe("ui action parsing", () => {
  it("parses a single UI action", () => {
    const result = parseUiActionResult({
      kind: "ui_action",
      title: "Open settings",
      action: {
        type: "open_settings_tab",
        tab: "voice",
      },
    })

    expect(result?.title).toBe("Open settings")
    expect(result?.actions).toHaveLength(1)
    expect(result?.actions[0]).toEqual({
      type: "open_settings_tab",
      tab: "voice",
    })
    expect(result?.actions[0] && getUiActionLabel(result.actions[0])).toBe(
      "Open Voice settings"
    )
  })

  it("parses multiple UI actions", () => {
    const result = parseUiActionResult({
      kind: "ui_action",
      actions: [
        { type: "open_surface", surface: "files" },
        { type: "open_memories_tab", tab: "subjects" },
      ],
    })

    expect(result?.actions.map((action) => action.type)).toEqual([
      "open_surface",
      "open_memories_tab",
    ])
  })

  it("parses a targeted settings action", () => {
    const result = parseUiActionResult({
      kind: "ui_action",
      action: {
        type: "open_setting",
        target: "apps.github",
      },
    })

    expect(result?.actions[0]).toEqual({
      type: "open_setting",
      target: "apps.github",
    })
    expect(result?.actions[0] && getUiActionLabel(result.actions[0])).toBe(
      "Open GitHub"
    )
    expect(
      result?.actions[0] && getUiActionDescription(result.actions[0])
    ).toBe("Open the relevant settings controls here.")
    expect(
      result?.actions[0] && getInlineSettingsActionTarget(result.actions[0])
    ).toEqual({
      tab: "apps",
      target: "apps.github",
    })
  })

  it("detects settings actions that can open inline controls", () => {
    expect(
      getInlineSettingsActionTarget({
        type: "open_surface",
        surface: "settings",
        settingsTarget: "preferences.accent",
      })
    ).toEqual({
      tab: "preferences",
      target: "preferences.accent",
    })

    expect(
      getInlineSettingsActionTarget({
        type: "open_settings_tab",
        tab: "voice",
      })
    ).toEqual({
      tab: "voice",
      target: undefined,
    })

    expect(
      getInlineSettingsActionTarget({
        type: "open_surface",
        surface: "files",
      })
    ).toBeNull()
  })

  it("opens every settings tab inline", () => {
    const tabs: UiSettingsTab[] = [
      "general",
      "preferences",
      "friends",
      "graphs",
      "usage",
      "apps",
      "agents",
      "archived",
      "ditto-code",
      "models",
      "memory",
      "voice",
      "mcp",
      "developer",
      "import",
      "passport",
      "dev",
      "about",
      "danger",
    ]

    for (const tab of tabs) {
      expect(
        getInlineSettingsActionTarget({
          type: "open_settings_tab",
          tab,
        })
      ).toEqual({
        tab,
        target: undefined,
      })
    }
  })

  it("opens specific settings targets inside the chat panel", () => {
    const cases: Array<[SettingsFocusTarget, SettingsFocusTab]> = [
      ["general.profile", "general"],
      ["preferences.theme", "preferences"],
      ["friends.add", "friends"],
      ["graphs.address", "graphs"],
      ["usage.billing", "usage"],
      ["apps.github", "apps"],
      ["agents.integrations", "agents"],
      ["archived.agents", "archived"],
      ["ditto-code.model", "ditto-code"],
      ["models.main", "models"],
      ["memory.controls", "memory"],
      ["voice.read-aloud", "voice"],
      ["mcp.keys", "mcp"],
      ["developer.graph-transfers", "graphs"],
      ["developer.tryout", "developer"],
      ["import.memory", "import"],
      ["passport.structure", "passport"],
      ["dev.api-base", "dev"],
      ["about.release-notes", "about"],
      ["danger.delete-account", "danger"],
    ]

    for (const [target, tab] of cases) {
      expect(
        getInlineSettingsActionTarget({
          type: "open_setting",
          target,
        })
      ).toEqual({ tab, target })
    }
  })

  it("rejects unknown or empty actions", () => {
    expect(
      parseUiActionResult({
        kind: "ui_action",
        action: { type: "navigate", path: "/settings" },
      })
    ).toBeNull()

    expect(
      parseUiActionResult({
        kind: "ui_action",
        actions: [],
      })
    ).toBeNull()
  })
})

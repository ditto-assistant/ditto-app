import { describe, expect, it } from "vitest"
import { getUiActionLabel, parseUiActionResult } from "./uiActions"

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

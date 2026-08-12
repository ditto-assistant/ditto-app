import { describe, expect, it } from "vitest"
import { buildViewPath, parsePathToView } from "./viewRoutes"

describe("settings view routes", () => {
  it("builds the canonical Groups settings path", () => {
    expect(
      buildViewPath({
        surface: "settings",
        threadId: null,
        settingsTab: "groups",
        memoriesTab: "map",
      })
    ).toBe("/settings/groups")
  })

  it("maps the legacy Graphs path to the Groups tab", () => {
    expect(parsePathToView("/settings/graphs")).toMatchObject({
      surface: "settings",
      settingsTab: "groups",
    })
  })
})

describe("memories view routes", () => {
  it("round-trips the Timeline tab", () => {
    expect(
      buildViewPath({
        surface: "memories",
        threadId: null,
        settingsTab: "general",
        memoriesTab: "timeline",
      })
    ).toBe("/memories/timeline")
  })

  // normalizeMemoriesTab is the easy step to forget when adding a tab: miss it
  // and the deep link silently falls back instead of selecting the tab.
  it("parses the Timeline deep link", () => {
    expect(parsePathToView("/memories/timeline")).toMatchObject({
      surface: "memories",
      memoriesTab: "timeline",
    })
  })

  it("rejects an unknown memories subtab", () => {
    expect(parsePathToView("/memories/nope")).toMatchObject({
      memoriesTab: null,
    })
  })
})

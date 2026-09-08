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

describe("browser view routes", () => {
  it("round trips the persistent browser surface", () => {
    expect(parsePathToView("/browser")).toMatchObject({ surface: "browser" })
    expect(
      buildViewPath({
        surface: "browser",
        threadId: null,
        settingsTab: "general",
        memoriesTab: "map",
      })
    ).toBe("/browser")
  })
})

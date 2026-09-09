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

  it("builds the branded Router path for the endpoints tab", () => {
    expect(
      buildViewPath({
        surface: "settings",
        threadId: null,
        settingsTab: "endpoints",
        memoriesTab: "map",
      })
    ).toBe("/settings/router")
  })

  it("parses the canonical Router path to the endpoints tab", () => {
    expect(parsePathToView("/settings/router")).toMatchObject({
      surface: "settings",
      settingsTab: "endpoints",
    })
  })

  it("redirects the legacy Endpoints path to the endpoints tab", () => {
    expect(parsePathToView("/settings/endpoints")).toMatchObject({
      surface: "settings",
      settingsTab: "endpoints",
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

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

describe("V2 primary destination routes", () => {
  it.each([
    ["/friends", "friends"],
    ["/files", "files"],
    ["/search", "search"],
  ] as const)("parses %s as the %s surface", (path, surface) => {
    expect(parsePathToView(path)).toMatchObject({ surface })
  })

  it.each([
    ["friends", "/friends"],
    ["files", "/files"],
    ["search", "/search"],
  ] as const)("builds the %s surface path", (surface, path) => {
    expect(
      buildViewPath({
        surface,
        threadId: null,
        settingsTab: "general",
        memoriesTab: "map",
      })
    ).toBe(path)
  })
})

import { describe, expect, it, vi } from "vitest"
import {
  buildGraphSwitchLocation,
  graphAliasMatches,
  graphSwitchPathname,
  normalizeGraphAliasForCompare,
} from "./activeGraphParam"

describe("graph alias matching", () => {
  it("seeds the active alias from the current URL before the provider mounts", async () => {
    const previousUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`
    window.history.pushState({}, "", "/chat/thread-1?graph=%40minos")
    vi.resetModules()
    try {
      const mod = await import("./activeGraphParam")

      expect(mod.activeGraphAlias()).toBe("@minos")
    } finally {
      window.history.pushState({}, "", previousUrl || "/")
    }
  })

  it("treats a leading @ as optional for shared graph URL aliases", () => {
    expect(normalizeGraphAliasForCompare("@minos")).toBe("minos")
    expect(graphAliasMatches("@minos", "minos")).toBe(true)
    expect(graphAliasMatches("@minos/research", "minos/research")).toBe(true)
  })

  it("still prefers exact alias equality and does not match unrelated handles", () => {
    expect(graphAliasMatches("minos-core", "minos-core")).toBe(true)
    expect(graphAliasMatches("@minos", "minos-core")).toBe(false)
  })

  it("clears a graph-scoped thread when switching graphs", () => {
    expect(
      graphSwitchPathname("/chat/external%3Afeedback-triage-946a6b9b")
    ).toBe("/chat")
    expect(graphSwitchPathname("/chat/thread-1/")).toBe("/chat")
  })

  it("keeps graph-independent surfaces when switching graphs", () => {
    expect(graphSwitchPathname("/chat")).toBe("/chat")
    expect(graphSwitchPathname("/files")).toBe("/files")
    expect(graphSwitchPathname("/memories/subjects")).toBe("/memories/subjects")
    expect(graphSwitchPathname("/settings/groups")).toBe("/settings/groups")
  })

  it("changes the graph and thread route in one navigation", () => {
    const destination = buildGraphSwitchLocation({
      pathname: "/chat/external%3Afeedback-triage-946a6b9b",
      search: "?graph=%40minos&apiBase=staging",
      hash: "#composer",
      alias: "omniaura/feedback-triager-51e1d2",
    })
    const url = new URL(destination, "https://app.heyditto.ai")

    expect(url.pathname).toBe("/chat")
    expect(url.searchParams.get("graph")).toBe(
      "omniaura/feedback-triager-51e1d2"
    )
    expect(url.searchParams.get("apiBase")).toBe("staging")
    expect(url.hash).toBe("#composer")
  })

  it("removes the graph query param when switching to main", () => {
    const destination = buildGraphSwitchLocation({
      pathname: "/chat/thread-1",
      search: "?graph=%40minos&snapshotTheme=dark",
      hash: "",
      alias: "main",
    })
    const url = new URL(destination, "https://app.heyditto.ai")

    expect(url.pathname).toBe("/chat")
    expect(url.searchParams.has("graph")).toBe(false)
    expect(url.searchParams.get("snapshotTheme")).toBe("dark")
  })

  it("moves an open to-do board to the Space just picked", () => {
    expect(
      buildGraphSwitchLocation({
        pathname: "/todos",
        search: "?space=app_a_b&issue=ENG-2&graph=team",
        hash: "",
        alias: "other",
      })
    ).toBe("/todos?graph=other")
  })

  it("closes the open memory topic, which belongs to the Space being left", () => {
    expect(
      buildGraphSwitchLocation({
        pathname: "/files/graph",
        search: "?topic=2&graph=team",
        hash: "",
        alias: "other",
      })
    ).toBe("/files/graph?graph=other")
  })
})

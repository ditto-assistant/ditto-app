import { beforeEach, describe, expect, it } from "vitest"
import {
  type AppRecommendationInputs,
  createAppRecommendationFilter,
} from "./appRecommendations"
import type { ComposioApp } from "@/api/composio"

const app = (slug: string, change: Partial<ComposioApp> = {}): ComposioApp => ({
  slug,
  name: slug,
  description: "Project documents",
  categories: ["Productivity"],
  toolCount: 3,
  triggerCount: 0,
  authSchemes: ["OAUTH2"],
  noAuth: false,
  iconUrl: "",
  source: "composio",
  connections: [],
  connectionStatus: "available",
  maxConnections: 10,
  ...change,
})
let visibleAppRecommendations: (
  ...args: AppRecommendationInputs
) => ComposioApp[]
beforeEach(() => {
  const filter = createAppRecommendationFilter()
  visibleAppRecommendations = (...args) => filter("account-a", ...args)
})

describe("visible app recommendations", () => {
  it("keeps identity for fresh recommendation objects outside the current catalog page", () => {
    const first = visibleAppRecommendations(
      [app("notion", { name: "Before" })],
      [],
      [],
      "",
      ""
    )
    const next = visibleAppRecommendations(
      [app("notion", { name: "After" })],
      [],
      [],
      "",
      ""
    )
    expect(next[0]).toBe(first[0])
    expect(next[0].name).toBe("After")
  })
  it("isolates cached views across accounts and clears them on sign-out", () => {
    const filter = createAppRecommendationFilter()
    const a = filter(
      "a",
      [app("notion", { name: "Account A" })],
      [],
      [],
      "",
      ""
    )
    const b = filter(
      "b",
      [app("notion", { name: "Account B" })],
      [],
      [],
      "",
      ""
    )
    expect(b[0]).not.toBe(a[0])
    expect(a[0].name).toBe("Account A")
    expect(b[0].name).toBe("Account B")
    expect(filter(undefined, [app("notion")], [], [], "", "")).toEqual([])
    const again = filter("b", [app("notion")], [], [], "", "")
    expect(again[0]).not.toBe(b[0])
  })
  it("releases views removed from a recommendation response", () => {
    const first = visibleAppRecommendations([app("notion")], [], [], "", "")
    visibleAppRecommendations([], [], [], "", "")
    const next = visibleAppRecommendations([app("notion")], [], [], "", "")
    expect(next[0]).not.toBe(first[0])
  })
  it("retains row identity while refreshing live details", () => {
    const original = app("notion", { recommendationReason: "mentioned" })
    const latest = app("notion", { name: "Before" })
    const first = visibleAppRecommendations([original], [latest], [], "", "")
    latest.name = "After"
    const second = visibleAppRecommendations([original], [latest], [], "", "")
    expect(second[0]).toBe(first[0])
    expect(second[0].name).toBe("After")
    expect(second[0].recommendationReason).toBe("mentioned")
    const changedReason = visibleAppRecommendations(
      [{ ...original, recommendationReason: "workflow" }],
      [latest],
      [],
      "",
      ""
    )
    expect(changedReason[0].recommendationReason).toBe("workflow")
    expect(first[0].recommendationReason).toBe("mentioned")
  })
  it("uses current details and preserves the grounded reason", () => {
    const old = app("notion", {
      name: "Old name",
      categories: ["Old"],
      recommendationReason: "mentioned",
    })
    const current = app("notion", {
      name: "Current name",
      categories: ["CRM"],
      toolCount: 12,
    })
    const got = visibleAppRecommendations(
      [old],
      [current],
      [],
      "current",
      "CRM"
    )
    expect(got).toEqual([{ ...current, recommendationReason: "mentioned" }])
    expect(
      visibleAppRecommendations([old], [current], [], "old name", "")
    ).toEqual([])
  })
  it("maps native connection identities to their covered catalog services", () => {
    const native = [
      { slug: "__github", connected: true, recommendationSlugs: ["github"] },
      {
        slug: "__google",
        connected: true,
        recommendationSlugs: ["gmail", "googledrive"],
      },
    ]
    expect(
      visibleAppRecommendations(
        ["github", "gmail", "googledrive", "googledocs", "notion"].map((slug) =>
          app(slug)
        ),
        [],
        native,
        "",
        ""
      ).map((a) => a.slug)
    ).toEqual(["googledocs", "notion"])
  })
  it("keeps ranking and filters query/category without duplicates", () => {
    const input = [app("notion"), app("github"), app("notion")]
    expect(
      visibleAppRecommendations(input, [], [], "", "").map((a) => a.slug)
    ).toEqual(["notion", "github"])
    expect(
      visibleAppRecommendations(input, [], [], "NOTION", "productivity").map(
        (a) => a.slug
      )
    ).toEqual(["notion"])
    expect(visibleAppRecommendations(input, [], [], "", "CRM")).toEqual([])
  })
  it("drops newly connected, pending, attention and no-auth apps", () => {
    const input = [
      "connected",
      "pending",
      "attention",
      "native",
      "noauth",
      "active",
      "valid",
    ].map((slug) => app(slug))
    const live = [
      app("connected", { connectionStatus: "connected" }),
      app("pending", { connectionStatus: "connecting" }),
      app("attention", { connectionStatus: "needs_attention" }),
      app("noauth", { noAuth: true }),
      app("active", {
        connections: [{ id: "a", status: "ACTIVE", alias: "" }],
      }),
    ]
    expect(
      visibleAppRecommendations(
        input,
        live,
        [{ slug: "native", connected: true }],
        "",
        ""
      ).map((a) => a.slug)
    ).toEqual(["valid"])
  })
})

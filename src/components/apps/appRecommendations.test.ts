import { describe, expect, it } from "vitest"
import { visibleAppRecommendations } from "./appRecommendations"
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
describe("visible app recommendations", () => {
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

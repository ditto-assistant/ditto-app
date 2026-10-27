import { describe, expect, it } from "vitest"
import { AccessibleKnowledgeGraphSchema } from "@/api/accessibleKnowledgeGraphs"
import { ChatAgentSchema } from "@/api/chatAgents"
import {
  agentBelongsToSpace,
  agentLocationHref,
  readableAgentSpaces,
} from "./v2AgentLocations"

const space = (extra = {}) =>
  AccessibleKnowledgeGraphSchema.parse({
    alias: "team/research",
    kgID: "kg-team",
    mode: "company",
    role: "viewer",
    name: "Research",
    canRead: true,
    ...extra,
  })
const agent = (extra = {}) =>
  ChatAgentSchema.parse({
    id: "research",
    name: "Research agent",
    kgId: "kg-team",
    mainThreadId: "research/main",
    ...extra,
  })

describe("agent location identity", () => {
  it("searches only readable resolved Spaces, once per actual graph", () => {
    expect(
      readableAgentSpaces([
        space(),
        space({ alias: "other-alias" }),
        space({ kgID: "private", canRead: false }),
        space({ kgID: "", alias: "unknown" }),
        space({ kgID: "kg-no-alias", alias: "" }),
        space({ kgID: "", alias: "main", isMain: true }),
      ]).map((graph) => graph.kgID)
    ).toEqual(["kg-team", ""])
  })

  it("never attributes a response agent to a different Space", () => {
    expect(agentBelongsToSpace(agent(), space())).toBe(true)
    expect(agentBelongsToSpace(agent({ kgId: "kg-other" }), space())).toBe(
      false
    )
    expect(agentBelongsToSpace(agent({ status: "archived" }), space())).toBe(
      false
    )
    expect(
      agentBelongsToSpace(
        agent({ kgId: "main" }),
        space({ isMain: true, kgID: "" })
      )
    ).toBe(true)
  })

  it("opens the returned main conversation and Space atomically with encoded IDs", () => {
    expect(
      agentLocationHref(
        space(),
        agent(),
        "?graph=old&shell=v2&artifact=file&owner=other"
      )
    ).toBe("/chat/research%2Fmain?graph=team%2Fresearch&shell=v2")
    expect(
      agentLocationHref(
        space({ isMain: true, kgID: "" }),
        agent({ kgId: "", mainThreadId: "main" }),
        "?graph=old&shell=v2"
      )
    ).toBe("/chat/main?shell=v2")
  })

  it("does not guess a missing main conversation or navigate a revoked/mismatched location", () => {
    expect(agentLocationHref(space(), agent({ mainThreadId: "" }))).toBe(
      "/chat?graph=team%2Fresearch"
    )
    expect(
      agentLocationHref(space({ canRead: false }), agent())
    ).toBeUndefined()
    expect(
      agentLocationHref(space(), agent({ kgId: "elsewhere" }))
    ).toBeUndefined()
  })
})

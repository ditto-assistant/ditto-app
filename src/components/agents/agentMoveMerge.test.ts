import { QueryClient } from "@tanstack/solid-query"
import { describe, expect, it } from "vitest"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import type { ChatAgent } from "@/api/chatAgents"
import {
  bothInferenceEndpoints,
  canMoveChatAgent,
  canWriteAgentSourceSpace,
  isCurrentGraph,
  mergeCandidates,
  moveDestinationGroups,
  moveTargetKg,
  resolveEndpointAgent,
} from "./agentMoveMerge"

const agent = (id: string, overrides: Partial<ChatAgent> = {}): ChatAgent => ({
  id,
  kind: "chat",
  name: id,
  mainThreadId: id,
  kgId: "",
  status: "active",
  pinned: false,
  threadCount: 0,
  lastActivityAt: null,
  metadata: {},
  connections: [],
  ...overrides,
})

const endpointConnection = (
  agentId: string,
  refId: string,
  revoked = false
): ChatAgent["connections"][number] => ({
  id: `conn-${refId}`,
  agentId,
  kind: "inference_endpoint",
  refId,
  name: "",
  sessionCooldownSeconds: 600,
  createdAt: new Date(0),
  lastUsedAt: null,
  expiresAt: null,
  revokedAt: revoked ? new Date(1) : null,
})

const graph = (
  overrides: Partial<AccessibleKnowledgeGraph> & { kgID: string }
): AccessibleKnowledgeGraph => ({
  alias: overrides.kgID,
  isMain: false,
  isCompanyMain: false,
  appID: "",
  graphSlug: "",
  mode: "personal",
  role: "owner",
  canRead: true,
  canWrite: true,
  name: "",
  owned: true,
  ...overrides,
})

describe("resolveEndpointAgent", () => {
  const endpointAgent = agent("ep-agent", {
    kind: "inference_endpoint",
    connections: [endpointConnection("ep-agent", "ep-1")],
  })

  it("finds the agent carrying the endpoint's live connection", () => {
    const result = resolveEndpointAgent(
      { id: "ep-1", kgId: "" },
      [agent("work"), endpointAgent],
      ""
    )
    expect(result).toEqual({ status: "resolved", agent: endpointAgent })
  })

  it("ignores revoked connections", () => {
    const stale = agent("old", {
      connections: [endpointConnection("old", "ep-1", true)],
    })
    expect(resolveEndpointAgent({ id: "ep-1", kgId: "" }, [stale], "")).toEqual(
      { status: "no-turns" }
    )
  })

  it("reports an endpoint recording into another graph", () => {
    expect(
      resolveEndpointAgent({ id: "ep-2", kgId: "app_x_u1" }, [agent("a")], "")
    ).toEqual({ status: "other-graph" })
    // "main" and "" both mean personal main.
    expect(
      resolveEndpointAgent({ id: "ep-2", kgId: "main" }, [agent("a")], "")
    ).toEqual({ status: "no-turns" })
  })
})

describe("canMoveChatAgent", () => {
  it("allows custom chat and endpoint agents, but blocks main, space-main, template, and synthetic containers", () => {
    expect(canMoveChatAgent(agent("research"))).toBe(true)
    expect(
      canMoveChatAgent(agent("ep-agent", { kind: "inference_endpoint" }))
    ).toBe(true)
    expect(canMoveChatAgent(agent("main", { kind: "main" }))).toBe(false)
    expect(canMoveChatAgent(agent("main", { kind: "chat" }))).toBe(false)
    expect(canMoveChatAgent(agent("main:app_work_u1", { kind: "main" }))).toBe(
      false
    )
    expect(canMoveChatAgent(agent("main:app_work_u1", { kind: "chat" }))).toBe(
      false
    )
    expect(canMoveChatAgent(agent("custom-id", { kind: "main" }))).toBe(false)
    expect(canMoveChatAgent(agent("template-123"))).toBe(false)
    expect(canMoveChatAgent(agent("other-apps"))).toBe(false)
    expect(canMoveChatAgent(undefined)).toBe(false)
  })
})

describe("moveDestinationGroups", () => {
  const main = graph({ kgID: "main-kg", alias: "main", isMain: true })
  const mine = graph({ kgID: "app_mine_u1", alias: "mine", name: "Mine" })
  const readOnly = graph({
    kgID: "app_ro_u1",
    alias: "ro",
    canWrite: false,
    owned: false,
    mode: "shared",
    role: "viewer",
  })
  const company = graph({
    kgID: "app_acme_u9",
    alias: "acme/eng",
    mode: "company",
    role: "editor",
    owned: false,
    companyID: "c1",
    companyName: "Acme",
  })

  it("offers writable graphs except the current one, grouped like the switcher", () => {
    const groups = moveDestinationGroups([main, mine, readOnly, company], "")
    expect(groups.map((g) => g.kind)).toEqual(["personal", "company"])
    expect(groups[0].items).toEqual([mine])
    expect(groups[1].label).toBe("Acme")
    expect(groups[1].items).toEqual([company])
  })

  it("includes Main memory when the agent is elsewhere", () => {
    const groups = moveDestinationGroups([main, mine, company], "app_acme_u9")
    expect(groups.map((g) => g.kind)).toEqual(["main", "personal"])
    expect(moveTargetKg(groups[0].items[0])).toBe("main")
    expect(moveTargetKg(groups[1].items[0])).toBe("app_mine_u1")
  })

  it("treats '' and 'main' as the personal main graph", () => {
    expect(isCurrentGraph(main, "")).toBe(true)
    expect(isCurrentGraph(main, "main")).toBe(true)
    expect(isCurrentGraph(mine, "")).toBe(false)
    expect(isCurrentGraph(mine, "app_mine_u1")).toBe(true)
  })
})

describe("mergeCandidates", () => {
  it("excludes the source and archived agents, Main Agent first", () => {
    const list = [
      agent("zeta"),
      agent("gone", { status: "archived" }),
      agent("main", { kind: "main", name: "" }),
      agent("alpha"),
      agent("source"),
    ]
    expect(mergeCandidates(list, "source").map((a) => a.id)).toEqual([
      "main",
      "alpha",
      "zeta",
    ])
  })

  it("leaves out Router endpoints, app inboxes and Ditto Code", () => {
    const list = [
      agent("external:inference-abcdef012345", {
        name: "inference:ditto-code",
      }),
      agent("other-apps", {
        name: "Other apps",
        metadata: { mcpAutoCreated: true, mcpInbox: true },
      }),
      agent("slack-dm", { kind: "connector" }),
      agent("legacy-code"),
      agent("main", { kind: "main", name: "" }),
      // The person's own agent stays, even when it fronts an endpoint.
      agent("mine", { connections: [endpointConnection("mine", "ep")] }),
    ]
    expect(
      mergeCandidates(list, "source", new Set(["legacy-code"])).map((a) => a.id)
    ).toEqual(["main", "mine"])
  })
})

describe("bothInferenceEndpoints", () => {
  it("is true only when both agents have a live endpoint connection", () => {
    const a = agent("a", { connections: [endpointConnection("a", "ep-a")] })
    const b = agent("b", { connections: [endpointConnection("b", "ep-b")] })
    expect(bothInferenceEndpoints(a, b)).toBe(true)
    expect(bothInferenceEndpoints(a, agent("c"))).toBe(false)
  })
})

describe("canWriteAgentSourceSpace", () => {
  it("normalizes '' and 'main' and scopes cross-space lookups to the active account", () => {
    const qc = new QueryClient()
    qc.setQueryData(["accessibleKnowledgeGraphs", "u1"], {
      knowledgeGraphs: [
        graph({
          alias: "main",
          kgID: "user_memories_u1",
          isMain: true,
          canWrite: true,
        }),
        graph({ alias: "work", kgID: "app_work_u1", canWrite: true }),
        graph({ alias: "ro", kgID: "app_ro_u2", canWrite: false }),
      ],
    })
    // Conflicting snapshot for another account must never bleed into u1 (or vice versa).
    qc.setQueryData(["accessibleKnowledgeGraphs", "u2"], {
      knowledgeGraphs: [
        graph({ alias: "work", kgID: "app_work_u1", canWrite: false }),
        graph({ alias: "ro", kgID: "app_ro_u2", canWrite: true }),
      ],
    })
    // Same Space (including "main" vs "") uses activeCanWrite.
    expect(canWriteAgentSourceSpace("main", "", true, qc, "u1")).toBe(true)
    expect(canWriteAgentSourceSpace("", "main", false, qc, "u1")).toBe(false)
    // Different Space reads only the active account's snapshot.
    expect(canWriteAgentSourceSpace("app_work_u1", "", false, qc, "u1")).toBe(
      true
    )
    expect(canWriteAgentSourceSpace("app_work_u1", "", false, qc, "u2")).toBe(
      false
    )
    expect(canWriteAgentSourceSpace("app_ro_u2", "", true, qc, "u1")).toBe(
      false
    )
    expect(canWriteAgentSourceSpace("app_ro_u2", "", true, qc, "u2")).toBe(true)
    expect(
      canWriteAgentSourceSpace("main", "app_work_u1", false, qc, "u1")
    ).toBe(true)
    // Unknown Space, missing uid, or missing QueryClient fails closed.
    expect(canWriteAgentSourceSpace("app_unknown_u3", "", true, qc, "u1")).toBe(
      false
    )
    expect(canWriteAgentSourceSpace("app_work_u1", "", true, qc)).toBe(false)
    expect(canWriteAgentSourceSpace("app_work_u1", "", true)).toBe(false)
  })
})

import { describe, expect, it } from "vitest"
import type { ChatAgent } from "@/api/chatAgents"
import type { Session } from "@/api/sessions"
import { workingAgentIds } from "./agentPane"

const agent = (id: string, extra: Partial<ChatAgent> = {}): ChatAgent => ({
  id,
  kind: "chat",
  name: id,
  mainThreadId: `${id}-main`,
  kgId: "",
  status: "active",
  pinned: false,
  threadCount: 1,
  lastActivityAt: null,
  metadata: {},
  connections: [],
  ...extra,
})

const session = (id: string, agentId: string): Session =>
  ({ id, agentId, title: id, status: "active", type: "chat" }) as Session

describe("workingAgentIds", () => {
  const agents = [
    agent("main-uuid", { kind: "main", mainThreadId: "" }),
    agent("ops"),
    agent("research"),
    agent("idle"),
  ]

  it("marks every agent with a streaming thread", () => {
    const working = workingAgentIds(
      ["main", "ops-main", "side"],
      [session("side", "research")],
      agents
    )
    expect([...working].sort()).toEqual(["main-uuid", "ops", "research"])
  })

  it("is empty when nothing streams, and ignores unknown threads", () => {
    expect(workingAgentIds([], [], agents).size).toBe(0)
    expect(workingAgentIds(["stranger"], [], agents).size).toBe(0)
  })

  it("trusts the agent the server named for an unloaded thread", () => {
    const working = workingAgentIds(["unloaded"], [], agents, (id) =>
      id === "unloaded" ? "research" : undefined
    )
    expect([...working]).toEqual(["research"])
  })

  it("maps a main-agent thread recorded as agentId main", () => {
    const working = workingAgentIds(["t1"], [session("t1", "main")], agents)
    expect([...working]).toEqual(["main-uuid"])
  })
})

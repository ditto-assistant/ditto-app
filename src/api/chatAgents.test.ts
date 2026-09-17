import { describe, expect, it } from "vitest"
import { AgentConnectionSchema, ChatAgentSchema } from "./chatAgents"

const link = {
  id: "link-1",
  agentId: "main",
  kind: "mcp_oauth",
  createdAt: "2026-09-15T00:00:00Z",
}

describe("agent connection projection", () => {
  it("keeps source metadata and the explicit write owner", () => {
    expect(
      AgentConnectionSchema.parse({
        ...link,
        kind: "cli",
        metadata: { provider: "cli", logoKey: "terminal" },
        isWriteOwner: true,
      })
    ).toMatchObject({
      kind: "cli",
      metadata: { provider: "cli", logoKey: "terminal" },
      isWriteOwner: true,
    })
  })

  it("defaults older responses to metadata-free read associations", () => {
    const agent = ChatAgentSchema.parse({ id: "main", connections: [link] })
    expect(agent.connections[0]).toMatchObject({
      metadata: {},
      isWriteOwner: false,
    })
  })

  it("continues to accept new connector kinds without dropping the agent", () => {
    expect(
      AgentConnectionSchema.parse({ ...link, kind: "future-source" }).kind
    ).toBe("future-source")
  })
})

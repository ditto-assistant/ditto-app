import { describe, expect, it } from "vitest"
import { ChatAgentsResponseSchema } from "@/api/chatAgents"
import { simulatorChatAgents } from "@/simulator/mockChatState"
import { fetchDittoAPI } from "@/simulator/mockFetchDittoAPI"

describe("simulatorChatAgents", () => {
  it("validates against the chat-agents API schema", () => {
    const parsed = ChatAgentsResponseSchema.safeParse({
      agents: simulatorChatAgents,
    })
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true)
    if (!parsed.success) return
    const kinds = new Map<string, number>()
    for (const agent of parsed.data.agents) {
      kinds.set(agent.kind, (kinds.get(agent.kind) ?? 0) + 1)
    }
    expect(kinds.get("main")).toBe(1)
    expect(kinds.get("inference_endpoint")).toBe(1)
    expect(kinds.get("connector")).toBe(12)
    for (const agent of parsed.data.agents) {
      expect(agent.lastActivityAt?.getTime(), agent.id).not.toBeNaN()
    }
  })

  it("is served by the simulator GET /api/v5/chat-agents without a validation error", async () => {
    const result = await fetchDittoAPI(
      "/api/v5/chat-agents",
      ChatAgentsResponseSchema
    )
    expect("err" in result ? String(result.err) : null).toBeNull()
    expect("ok" in result && result.ok?.agents.length).toBe(
      simulatorChatAgents.length
    )
  })
})

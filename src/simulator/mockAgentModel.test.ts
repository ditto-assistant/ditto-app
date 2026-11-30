import { describe, expect, it } from "vitest"
import { handleMockAgentModel } from "./mockAgentModel"

const account = "anthropic/claude-opus-5.5"

describe("simulator agent model", () => {
  it("resolves Main by every spelling, and overrides and clears its model", () => {
    const scoped =
      "/api/v5/chat-threads/main%3Auser_memories_simulator/model?kg=user_memories_simulator"
    expect(handleMockAgentModel(scoped, {}, account)).toMatchObject({
      status: 200,
      body: { model: account, source: "account", agentId: "main" },
    })

    const agent = "/api/v5/chat-agents/main/model?kg="
    expect(
      handleMockAgentModel(
        agent,
        { method: "PUT", body: { model: "openai/gpt-6" } },
        account
      )?.status
    ).toBe(200)
    for (const path of [scoped, "/api/v5/chat-threads/main/model?kg="])
      expect(handleMockAgentModel(path, {}, account)?.body).toMatchObject({
        model: "openai/gpt-6",
        agentModel: "openai/gpt-6",
        source: "agent",
      })

    expect(
      handleMockAgentModel(agent, { method: "DELETE" }, account)?.body
    ).toMatchObject({ model: account, agentModel: "", source: "account" })
  })

  it("refuses an unknown thread and an empty PUT", () => {
    for (const id of ["nope", "main%3A"])
      expect(
        handleMockAgentModel(
          `/api/v5/chat-threads/${id}/model?kg=`,
          {},
          account
        )?.status
      ).toBe(404)
    expect(
      handleMockAgentModel(
        "/api/v5/chat-agents/main/model?kg=",
        { method: "PUT", body: { model: " " } },
        account
      )?.status
    ).toBe(400)
  })
})

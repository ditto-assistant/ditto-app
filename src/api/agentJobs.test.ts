import { describe, expect, it } from "vitest"
import { AgentJobSchema } from "./agentJobs"

function agentJob(overrides: Record<string, unknown> = {}) {
  return {
    id: "2f8e6e37-4a49-47d4-a2f3-2f3d2f81ad4a",
    userId: "user_123",
    workspaceId: "45bb15d8-0516-4cfe-9738-848a0f21d115",
    status: "completed",
    prompt: "Build a dashboard",
    model: "gpt-5.4",
    billingMode: "ditto_tokens",
    timeoutSeconds: 1800,
    tools: [],
    modelCalls: 2,
    inputTokens: 1200,
    outputTokens: 800,
    totalTokens: 2000,
    estimatedCostMillicents: 350,
    runtimeSeconds: 42.5,
    createdAt: "2026-05-28T03:00:00Z",
    updatedAt: "2026-05-28T03:01:00Z",
    ...overrides,
  }
}

describe("AgentJobSchema", () => {
  it("parses Cursor execution metadata", () => {
    const result = AgentJobSchema.parse(
      agentJob({
        executionBackend: "cursor",
        cursorAgentId: "agent_123",
        cursorRunId: "run_123",
        cursorStatus: "completed",
        cursorPrUrl: "https://github.com/ditto-assistant/backend/pull/1234",
        cursorBranch: "cursor/build-dashboard",
      })
    )

    expect(result.executionBackend).toBe("cursor")
    expect(result.cursorStatus).toBe("completed")
    expect(result.cursorPrUrl).toContain("/pull/1234")
    expect(result.cursorBranch).toBe("cursor/build-dashboard")
  })

  it("defaults older jobs to the Cloud Run backend", () => {
    const result = AgentJobSchema.parse(agentJob())
    expect(result.executionBackend).toBe("cloud_run")
  })
})

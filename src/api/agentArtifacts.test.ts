import { describe, expect, it } from "vitest"
import { agentArtifactReadPath } from "./agentArtifacts"

describe("agentArtifactReadPath", () => {
  it("builds the artifact detail path without optional query params", () => {
    expect(agentArtifactReadPath("main", "artifact-123")).toBe(
      "/api/v5/agents/main/artifacts/artifact-123"
    )
  })

  it("encodes kg and line-window query params", () => {
    expect(
      agentArtifactReadPath("agent/a", "artifact b", {
        kg: "app_zipcode-ai-f5896a_KRh3/sd",
        startLine: 1,
        endLine: 5000,
        maxLines: 5000,
      })
    ).toBe(
      "/api/v5/agents/agent%2Fa/artifacts/artifact%20b?kg=app_zipcode-ai-f5896a_KRh3%2Fsd&startLine=1&endLine=5000&maxLines=5000"
    )
  })
})

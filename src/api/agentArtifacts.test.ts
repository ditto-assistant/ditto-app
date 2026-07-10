import { describe, expect, it } from "vitest"
import {
  agentArtifactCreatePath,
  agentArtifactReadPath,
} from "./agentArtifacts"

describe("agentArtifactCreatePath", () => {
  it("scopes company graph creates and encodes the graph id", () => {
    expect(
      agentArtifactCreatePath("agent/a", "app_feedback-triager-51e1d2_owner/id")
    ).toBe(
      "/api/v5/agents/agent%2Fa/artifacts?kg=app_feedback-triager-51e1d2_owner%2Fid"
    )
  })

  it("keeps main-graph creates on the existing path", () => {
    expect(agentArtifactCreatePath("main")).toBe(
      "/api/v5/agents/main/artifacts"
    )
  })
})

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

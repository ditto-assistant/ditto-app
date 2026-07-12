import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  getAgentArtifactShareState,
  publishAgentArtifactShare,
  unpublishAgentArtifactShare,
} from "./artifactShares"

const mockFetchDittoAPIOrThrow = vi.fn()

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (...args: unknown[]) =>
    mockFetchDittoAPIOrThrow(...args),
}))

vi.mock("@/lib/apiBase", () => ({
  resolveShareURL: (url: string) => url,
}))

describe("artifact share graph scope", () => {
  beforeEach(() => {
    mockFetchDittoAPIOrThrow.mockReset()
    mockFetchDittoAPIOrThrow.mockResolvedValue({
      artifactId: "artifact-1",
      agentId: "main",
      published: false,
    })
  })

  const input = {
    agentId: "main",
    artifactId: "artifact-1",
    kg: "app_omniaura-b6ea13_owner-1",
  }

  it("scopes share reads to the active graph", async () => {
    await getAgentArtifactShareState(input)

    expect(mockFetchDittoAPIOrThrow.mock.calls[0][0]).toBe(
      "/api/v5/agents/main/artifacts/artifact-1/share?kg=app_omniaura-b6ea13_owner-1"
    )
  })

  it("scopes share writes to the active graph", async () => {
    await publishAgentArtifactShare(input, "friends")
    await unpublishAgentArtifactShare(input)

    expect(mockFetchDittoAPIOrThrow.mock.calls[0][0]).toContain(
      "/share?kg=app_omniaura-b6ea13_owner-1"
    )
    expect(mockFetchDittoAPIOrThrow.mock.calls[0][2]).toMatchObject({
      method: "PUT",
      body: { visibility: "friends" },
    })
    expect(mockFetchDittoAPIOrThrow.mock.calls[1][0]).toContain(
      "/share?kg=app_omniaura-b6ea13_owner-1"
    )
    expect(mockFetchDittoAPIOrThrow.mock.calls[1][2]).toMatchObject({
      method: "DELETE",
    })
  })
})

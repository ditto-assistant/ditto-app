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
    await publishAgentArtifactShare(input, { visibility: "friends" })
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

  it("publishes under the exact Ditto public identity", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValueOnce({
      artifactId: "artifact-1",
      agentId: "main",
      shareId: "share-ditto",
      published: true,
      publicUrl: "https://share.heyditto.ai/s/share-ditto",
      handle: "ditto",
      ownerType: "ditto",
      ownerId: "app-ditto",
      ownerName: "ditto",
      kgId: input.kg,
      canonicalHandle: "omniaura/ditto",
      customHandle: "ditto",
      canManagePublicHandle: true,
    })

    const state = await publishAgentArtifactShare(input, {
      visibility: "public",
      handle: "ditto",
    })

    expect(mockFetchDittoAPIOrThrow.mock.calls[0][2]).toMatchObject({
      method: "PUT",
      body: { visibility: "public", handle: "ditto" },
    })
    expect(state).toMatchObject({
      handle: "ditto",
      ownerType: "ditto",
      canonicalHandle: "omniaura/ditto",
      customHandle: "ditto",
      canManagePublicHandle: true,
    })
  })

  it("uses the backend canonical company owner and route", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValueOnce({
      artifactId: "artifact-1",
      agentId: "main",
      shareId: "share-company",
      published: true,
      publicUrl: "https://share.heyditto.ai/s/share-company",
      username: "actor-personal",
      handle: "omniaura",
      ownerType: "company",
      ownerId: "company-id",
      ownerName: "Omniaura",
      kgId: input.kg,
    })

    const state = await publishAgentArtifactShare(input)

    expect(state).toMatchObject({
      handle: "omniaura",
      ownerType: "company",
      ownerId: "company-id",
      ownerName: "Omniaura",
      kgId: input.kg,
      publicUrl: "https://share.heyditto.ai/s/share-company",
    })
    expect(state.handle).not.toBe("actor-personal")
  })
})

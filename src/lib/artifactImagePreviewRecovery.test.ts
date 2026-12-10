import { afterEach, describe, expect, it, vi } from "vitest"

const apiMocks = vi.hoisted(() => ({
  fetchAgentArtifactContent: vi.fn(),
  readAgentArtifact: vi.fn(),
}))

vi.mock("@/api/agentArtifacts", () => ({
  fetchAgentArtifactContent: apiMocks.fetchAgentArtifactContent,
  readAgentArtifact: apiMocks.readAgentArtifact,
}))

import {
  collectArtifactImageCandidateURLs,
  fetchRecoveredArtifactImage,
  isNonImageBlobType,
  recoverChatArtifactImage,
} from "./artifactImagePreviewRecovery"

afterEach(() => {
  apiMocks.fetchAgentArtifactContent.mockReset()
  apiMocks.readAgentArtifact.mockReset()
  vi.restoreAllMocks()
})

describe("artifactImagePreviewRecovery", () => {
  it("deduplicates and filters candidate URLs in display order", () => {
    const urls = collectArtifactImageCandidateURLs(
      {
        previewURL: "https://cdn.example.com/a.png?sig=1",
        fileURL: "javascript:alert(1)",
        downloadURL: "https://cdn.example.com/a.png?sig=1",
      },
      {
        previewURL: "https://cdn.example.com/b.png?sig=2",
        url: "https://cdn.example.com/c.png?sig=3",
      }
    )

    expect(urls).toEqual([
      "https://cdn.example.com/a.png?sig=1",
      "https://cdn.example.com/b.png?sig=2",
      "https://cdn.example.com/c.png?sig=3",
    ])
  })

  it("rejects positively non-image MIME types while accepting image and legacy kinds", () => {
    expect(isNonImageBlobType("text/html; charset=utf-8")).toBe(true)
    expect(isNonImageBlobType("application/json")).toBe(true)
    expect(isNonImageBlobType("image/png")).toBe(false)
    expect(isNonImageBlobType("application/octet-stream")).toBe(false)
    expect(isNonImageBlobType("image")).toBe(false)
    expect(isNonImageBlobType("")).toBe(false)
  })

  it("recovers via authenticated content blob when presigned URL expires", async () => {
    const blob = new Blob([new Uint8Array([137, 80, 78, 71])], {
      type: "image/png",
    })
    apiMocks.fetchAgentArtifactContent.mockResolvedValue({
      blob: async () => blob,
    })
    const createURL = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:recovered-image")

    const recovered = await fetchRecoveredArtifactImage({
      agentId: "main",
      artifactId: "art-1",
      kg: "main",
    })

    expect(apiMocks.fetchAgentArtifactContent).toHaveBeenCalledWith(
      "main",
      "art-1",
      { kg: "main", download: true, signal: undefined }
    )
    expect(createURL).toHaveBeenCalledWith(blob)
    expect(recovered).toEqual({ url: "blob:recovered-image", revoke: true })
  })

  it("rejects non-image HTML error bodies from authenticated fetch", async () => {
    apiMocks.fetchAgentArtifactContent.mockResolvedValue({
      blob: async () => new Blob(["<html>404</html>"], { type: "text/html" }),
    })

    await expect(
      fetchRecoveredArtifactImage({
        agentId: "main",
        artifactId: "art-missing",
        kg: "main",
      })
    ).rejects.toThrow("Artifact content was not a displayable image")
  })

  it("prefers a fresh distinct URL from readAgentArtifact before authenticated blob fallback", async () => {
    apiMocks.readAgentArtifact.mockResolvedValue({
      artifact: {
        previewURL: "https://cdn.example.com/fresh.png?sig=2",
      },
    })

    const recovered = await recoverChatArtifactImage({
      agentId: "main",
      artifactId: "art-2",
      kg: "main",
      failedURL: "https://cdn.example.com/expired.png?sig=1",
    })

    expect(recovered).toEqual({
      url: "https://cdn.example.com/fresh.png?sig=2",
      revoke: false,
    })
    expect(apiMocks.fetchAgentArtifactContent).not.toHaveBeenCalled()
  })

  it("falls back to authenticated content when readAgentArtifact returns the same broken URL", async () => {
    const sameURL = "https://cdn.example.com/stale.png?sig=1"
    apiMocks.readAgentArtifact.mockResolvedValue({
      artifact: { previewURL: sameURL },
    })
    apiMocks.fetchAgentArtifactContent.mockResolvedValue({
      blob: async () => new Blob(["png-bytes"], { type: "image/png" }),
    })
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:fallback-image")

    const recovered = await recoverChatArtifactImage({
      agentId: "main",
      artifactId: "art-3",
      kg: "main",
      failedURL: sameURL,
    })

    expect(recovered).toEqual({ url: "blob:fallback-image", revoke: true })
    expect(apiMocks.fetchAgentArtifactContent).toHaveBeenCalledTimes(1)
  })

  it("rejects unsafe refreshed URLs from readAgentArtifact and falls back to authenticated content", async () => {
    apiMocks.readAgentArtifact.mockResolvedValue({
      artifact: { previewURL: "javascript:alert(1)" },
    })
    apiMocks.fetchAgentArtifactContent.mockResolvedValue({
      blob: async () => new Blob(["png-bytes"], { type: "image/png" }),
    })
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:safe-fallback")

    const recovered = await recoverChatArtifactImage({
      agentId: "main",
      artifactId: "art-4",
      kg: "main",
      failedURL: "https://cdn.example.com/expired.png",
    })

    expect(recovered).toEqual({ url: "blob:safe-fallback", revoke: true })
    expect(apiMocks.fetchAgentArtifactContent).toHaveBeenCalledTimes(1)
  })
})

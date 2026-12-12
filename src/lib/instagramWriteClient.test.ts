import { describe, expect, it, vi } from "vitest"
import {
  executeInstagramWriteAction,
  type InstagramWriteBridgeAdapter,
  type InstagramWriteProposal,
  isSafeInstagramWebUrl,
  parseDittoArtifactUri,
  parseInstagramWriteProposal,
  resolveInstagramAttachmentArtifactRef,
} from "./instagramWriteClient"

function makeConnectedAdapter(
  overrides: Partial<InstagramWriteBridgeAdapter> = {}
): InstagramWriteBridgeAdapter {
  return {
    getStatus: vi.fn(async () => ({
      supported: true,
      platform: "desktop" as const,
      connected: true,
      browserAvailable: true,
      storageBackend: "local_chrome_profile" as const,
      pendingAuth: false,
      userPresenceSupported: false,
      account: { username: "studio.ditto", name: "Ditto Studio" },
      connectedAt: "2026-12-09T14:00:00.000Z",
      policy: {
        requireUserPresence: false,
        writeApprovalMode: "always_ask" as const,
      },
    })),
    execute: vi.fn(async (req) => ({
      ok: true as const,
      value: {
        action: req.action,
        postId: "C9abc123",
        postUrl: "https://www.instagram.com/p/C9abc123/",
        mediaCount: req.mediaFiles?.length ?? 0,
        isCarousel: (req.mediaFiles?.length ?? 0) >= 2,
      },
    })),
    ...overrides,
  }
}

describe("instagramWriteClient", () => {
  it("validates Instagram web URLs and parses proposal envelopes", () => {
    expect(isSafeInstagramWebUrl("https://www.instagram.com/p/C9abc/")).toBe(
      true
    )
    expect(isSafeInstagramWebUrl("https://evil.example/p/C9abc/")).toBe(false)
    expect(isSafeInstagramWebUrl("javascript:alert(1)")).toBe(false)

    const parsed = parseInstagramWriteProposal({
      ok: true,
      kind: "instagram_write_proposal",
      status: "awaiting_confirmation",
      executionTarget: "device_local",
      neverAutoPost: true,
      requiresExplicitApproval: true,
      spec: {
        proposalId: "ig-prop-1",
        toolName: "instagram_create_post",
        action: "create_post",
        postKind: "carousel",
        editable: true,
        caption: "Hello carousel!",
      },
    })
    expect(parsed?.spec.action).toBe("create_post")
    expect(parsed?.spec.postKind).toBe("carousel")
  })

  it("executes a carousel post after explicit approval and refuses empty media", async () => {
    const adapter = makeConnectedAdapter()
    const proposal: InstagramWriteProposal = {
      ok: true,
      kind: "instagram_write_proposal",
      status: "awaiting_confirmation",
      executionTarget: "device_local",
      neverAutoPost: true,
      requiresExplicitApproval: true,
      message: "",
      spec: {
        proposalId: "ig-prop-2",
        toolName: "instagram_create_post",
        action: "create_post",
        postKind: "carousel",
        editable: true,
        caption: "Initial caption",
      },
    }

    await expect(
      executeInstagramWriteAction(
        proposal,
        { approvedByUserClick: true, mediaSlides: [] },
        { adapter }
      )
    ).rejects.toMatchObject({ code: "invalid_draft" })

    await expect(
      executeInstagramWriteAction(
        proposal,
        {
          approvedByUserClick: true,
          mediaSlides: [
            {
              filePath: "/tmp/only-one.jpg",
              fileName: "only-one.jpg",
              mimeType: "image/jpeg",
              sizeBytes: 1200,
            },
          ],
        },
        { adapter }
      )
    ).rejects.toMatchObject({ code: "invalid_draft" })
    expect(adapter.execute).not.toHaveBeenCalled()

    const receipt = await executeInstagramWriteAction(
      proposal,
      {
        approvedByUserClick: true,
        editedCaption: "Updated carousel caption!",
        mediaSlides: [
          {
            filePath: "/tmp/s1.jpg",
            fileName: "s1.jpg",
            mimeType: "image/jpeg",
            sizeBytes: 1200,
          },
          {
            filePath: "/tmp/s2.png",
            fileName: "s2.png",
            mimeType: "image/png",
            sizeBytes: 1500,
          },
        ],
      },
      { adapter }
    )
    expect(receipt.isCarousel).toBe(true)
    expect(receipt.mediaCount).toBe(2)
    expect(adapter.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        proposalId: "ig-prop-2",
        action: "create_post",
        caption: "Updated carousel caption!",
      })
    )
  })

  it("refuses autonomous execution when policy is always_ask", async () => {
    const adapter = makeConnectedAdapter()
    const proposal: InstagramWriteProposal = {
      ok: true,
      kind: "instagram_write_proposal",
      status: "awaiting_confirmation",
      executionTarget: "device_local",
      neverAutoPost: true,
      requiresExplicitApproval: true,
      message: "",
      spec: {
        proposalId: "ig-prop-3",
        toolName: "instagram_schedule_post",
        action: "schedule_post",
        editable: true,
        caption: "Scheduled",
        scheduledFor: new Date(Date.now() + 3600_000).toISOString(),
      },
    }

    await expect(
      executeInstagramWriteAction(
        proposal,
        {
          autonomous: true,
          mediaSlides: [
            {
              filePath: "/tmp/s1.jpg",
              fileName: "s1.jpg",
              mimeType: "image/jpeg",
              sizeBytes: 1200,
            },
          ],
        },
        { adapter }
      )
    ).rejects.toMatchObject({ code: "approval_required" })
  })

  it("parses ditto://artifact URIs, rejects external URLs, and accepts 2 or 10 carousel slides while refusing 11", async () => {
    expect(
      parseDittoArtifactUri(
        "ditto://artifact/1797022063782/831db2f5-d8a6-4d5f-bd20-71e269b59868"
      )
    ).toEqual({
      agentId: "1797022063782",
      artifactId: "831db2f5-d8a6-4d5f-bd20-71e269b59868",
    })
    expect(parseDittoArtifactUri("https://evil.example/a.png")).toBeNull()
    expect(parseDittoArtifactUri("about:blank")).toBeNull()

    const adapter = makeConnectedAdapter()
    const makeProposal = (id: string): InstagramWriteProposal => ({
      ok: true,
      kind: "instagram_write_proposal",
      status: "awaiting_confirmation",
      executionTarget: "device_local",
      neverAutoPost: true,
      requiresExplicitApproval: true,
      message: "",
      spec: {
        proposalId: id,
        toolName: "instagram_create_post",
        action: "create_post",
        postKind: "carousel",
        editable: true,
        caption: "Carousel boundaries",
      },
    })
    const makeSlides = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        filePath: `/tmp/slide-${i + 1}.png`,
        fileName: `slide-${i + 1}.png`,
        mimeType: "image/png" as const,
        sizeBytes: 2048,
      }))

    const r2 = await executeInstagramWriteAction(
      makeProposal("ig-car-2"),
      { approvedByUserClick: true, mediaSlides: makeSlides(2) },
      { adapter }
    )
    expect(r2.isCarousel).toBe(true)
    expect(r2.mediaCount).toBe(2)

    const r10 = await executeInstagramWriteAction(
      makeProposal("ig-car-10"),
      { approvedByUserClick: true, mediaSlides: makeSlides(10) },
      { adapter }
    )
    expect(r10.isCarousel).toBe(true)
    expect(r10.mediaCount).toBe(10)

    await expect(
      executeInstagramWriteAction(
        makeProposal("ig-car-11"),
        { approvedByUserClick: true, mediaSlides: makeSlides(11) },
        { adapter }
      )
    ).rejects.toMatchObject({ code: "invalid_draft" })
  })
  it("keeps the agent named in an artifact URI even when the attachment carries another agentId", () => {
    expect(
      resolveInstagramAttachmentArtifactRef({
        name: "cover.png",
        mimeType: "image/png",
        artifactUri: "ditto://artifact/agent-a/artifact-1",
        agentId: "agent-b",
      })
    ).toEqual({ agentId: "agent-a", artifactId: "artifact-1" })
    expect(
      resolveInstagramAttachmentArtifactRef({
        name: "cover.png",
        mimeType: "image/png",
        artifactId: "artifact-2",
        agentId: "agent-b",
      })
    ).toEqual({ agentId: "agent-b", artifactId: "artifact-2" })
  })
})

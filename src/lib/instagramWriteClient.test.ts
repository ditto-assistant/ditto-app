import { describe, expect, it, vi } from "vitest"
import {
  executeInstagramWriteAction,
  type InstagramWriteBridgeAdapter,
  type InstagramWriteProposal,
  isSafeInstagramWebUrl,
  parseInstagramWriteProposal,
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
})

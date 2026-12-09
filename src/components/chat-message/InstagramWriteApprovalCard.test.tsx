import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import type {
  InstagramWriteBridgeAdapter,
  InstagramWriteProposal,
} from "@/lib/instagramWriteClient"
import { InstagramWriteApprovalCard } from "./InstagramWriteApprovalCard"

const outcomeMock = vi.hoisted(() => vi.fn())
vi.mock("./cardOutcome", () => ({
  useCardOutcome: () => outcomeMock,
}))

function makeAdapter(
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
    getProposalStatus: vi.fn(async (proposalId) => ({
      ok: true as const,
      status: { proposalId, executed: false, outcome: "pending" as const },
    })),
    pickMediaFiles: vi.fn(async () => ({
      ok: true as const,
      files: [
        {
          filePath: "/tmp/slide1.jpg",
          fileName: "slide1.jpg",
          mimeType: "image/jpeg" as const,
          sizeBytes: 2048,
        },
        {
          filePath: "/tmp/slide2.png",
          fileName: "slide2.png",
          mimeType: "image/png" as const,
          sizeBytes: 4096,
        },
      ],
    })),
    execute: vi.fn(async (req) => ({
      ok: true as const,
      value: {
        action: req.action,
        scheduledPostId:
          req.action === "schedule_post" ? "ig_sched_99" : undefined,
        scheduledFor: req.scheduledFor,
        postId: req.action === "create_post" ? "C9post1" : undefined,
        postUrl:
          req.action === "create_post"
            ? "https://www.instagram.com/p/C9post1/"
            : undefined,
        mediaCount: req.mediaFiles?.length ?? 0,
        isCarousel: (req.mediaFiles?.length ?? 0) >= 2,
      },
    })),
    ...overrides,
  }
}

describe("InstagramWriteApprovalCard", () => {
  it("picks carousel images, updates badge, and schedules post on user click", async () => {
    const adapter = makeAdapter()
    const saveStatus = vi.fn(async () => undefined)
    const futureIso = new Date(Date.now() + 2 * 3600_000).toISOString()

    const proposal: InstagramWriteProposal = {
      ok: true,
      kind: "instagram_write_proposal",
      status: "awaiting_confirmation",
      executionTarget: "device_local",
      neverAutoPost: true,
      requiresExplicitApproval: true,
      message: "",
      spec: {
        proposalId: "ig-card-1",
        toolCallId: "tc-ig-1",
        toolName: "instagram_schedule_post",
        action: "schedule_post",
        postKind: "carousel",
        editable: true,
        caption: "Carousel teaser",
        scheduledFor: futureIso,
        timezone: "America/New_York",
      },
    }

    render(() => (
      <InstagramWriteApprovalCard
        proposal={proposal}
        toolCallId="tc-ig-1"
        executeOptions={{ adapter }}
        persistence={{
          loadStatus: async () => "pending",
          saveStatus,
        }}
      />
    ))

    await waitFor(() => {
      expect(screen.getByTestId("instagram-write-approval-card")).toBeTruthy()
    })

    const pickBtn = screen.getByTestId(
      "instagram-pick-media-btn"
    ) as HTMLButtonElement
    await waitFor(() => {
      expect(pickBtn.disabled).toBe(false)
    })

    // Approve button stays disabled until images are attached.
    const approveBtn = screen.getByTestId(
      "instagram-write-approve-btn"
    ) as HTMLButtonElement
    expect(approveBtn.disabled).toBe(true)

    // Pick 2 carousel images via native file picker bridge.
    fireEvent.click(pickBtn)
    await waitFor(() => {
      expect(screen.getByTestId("instagram-slides-list")).toBeTruthy()
    })
    expect(
      screen.getByTestId("instagram-post-kind-badge").textContent
    ).toContain("Carousel (2 images)")

    // Now approve button is enabled and clicking it schedules the carousel.
    await waitFor(() => {
      expect(approveBtn.disabled).toBe(false)
    })
    fireEvent.click(approveBtn)

    await waitFor(() => {
      expect(adapter.execute).toHaveBeenCalledTimes(1)
      expect(saveStatus).toHaveBeenCalledWith("tc-ig-1", {
        status: "applied",
        scheduledPostId: "ig_sched_99",
      })
    })
  })
})

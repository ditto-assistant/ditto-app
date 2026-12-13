import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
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
  afterEach(() => {
    cleanup()
    outcomeMock.mockReset()
    vi.useRealTimers()
  })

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
      expect(saveStatus).toHaveBeenCalledWith(
        "tc-ig-1",
        expect.objectContaining({
          status: "applied",
          outcome: "scheduled",
          scheduledPostId: "ig_sched_99",
        })
      )
    })
  })

  it("disables approval when the schedule input is cleared and when time advances into the final-minute window", async () => {
    vi.useFakeTimers()
    const baseMs = Date.parse("2026-12-09T14:00:00.000Z")
    vi.setSystemTime(baseMs)

    const adapter = makeAdapter()
    const proposal: InstagramWriteProposal = {
      ok: true,
      kind: "instagram_write_proposal",
      status: "awaiting_confirmation",
      executionTarget: "device_local",
      neverAutoPost: true,
      requiresExplicitApproval: true,
      message: "",
      spec: {
        proposalId: "ig-card-sched-time",
        toolCallId: "tc-ig-time",
        toolName: "instagram_schedule_post",
        action: "schedule_post",
        postKind: "single",
        editable: true,
        caption: "Timed post",
        // 90 seconds ahead: valid on mount, invalid after 60 seconds elapse.
        scheduledFor: new Date(baseMs + 90_000).toISOString(),
        timezone: "UTC",
      },
    }

    render(() => (
      <InstagramWriteApprovalCard
        proposal={proposal}
        toolCallId="tc-ig-time"
        executeOptions={{ adapter }}
        initialMediaSlides={[
          {
            filePath: "/tmp/one.jpg",
            fileName: "one.jpg",
            mimeType: "image/jpeg",
            sizeBytes: 1024,
          },
        ]}
        persistence={{
          loadStatus: async () => "pending",
          saveStatus: async () => undefined,
        }}
      />
    ))

    await vi.advanceTimersByTimeAsync(0)
    const approveBtn = screen.getByTestId(
      "instagram-write-approve-btn"
    ) as HTMLButtonElement
    expect(approveBtn.disabled).toBe(false)

    // Advance 60s without input or focus: scheduled time is now only 30s away (< 1 min).
    await vi.advanceTimersByTimeAsync(60_000)
    expect(approveBtn.disabled).toBe(true)

    // Set a new future time, then enter an incomplete edit, complete it, and finally clear it.
    const timeInput = screen.getByTestId(
      "instagram-schedule-time-input"
    ) as HTMLInputElement
    fireEvent.input(timeInput, { target: { value: "2026-12-10T18:00" } })
    flush()
    expect(approveBtn.disabled).toBe(false)

    // Incomplete/unparseable draft disables approval without wiping the draft signal.
    fireEvent.input(timeInput, { target: { value: "2026-12-" } })
    flush()
    expect(approveBtn.disabled).toBe(true)

    fireEvent.input(timeInput, { target: { value: "2026-12-10T19:30" } })
    flush()
    expect(approveBtn.disabled).toBe(false)

    fireEvent.input(timeInput, { target: { value: "" } })
    flush()
    expect(approveBtn.disabled).toBe(true)
  })

  it("explains Instagram-held scheduling and says who publishes after approval", async () => {
    const adapter = makeAdapter({
      execute: vi.fn(async (req) => ({
        ok: true as const,
        value: {
          action: req.action,
          scheduledPostId: "ig_sched_held",
          scheduledFor: req.scheduledFor,
          mediaCount: 1,
          isCarousel: false,
          heldBy: "instagram" as const,
        },
      })),
    })
    const proposal: InstagramWriteProposal = {
      ok: true,
      kind: "instagram_write_proposal",
      status: "awaiting_confirmation",
      executionTarget: "device_local",
      neverAutoPost: true,
      requiresExplicitApproval: true,
      message: "",
      spec: {
        proposalId: "ig-card-held",
        toolCallId: "tc-ig-held",
        toolName: "instagram_schedule_post",
        action: "schedule_post",
        postKind: "single",
        editable: true,
        caption: "Held post",
        scheduledFor: new Date(Date.now() + 48 * 3600_000).toISOString(),
        timezone: "UTC",
      },
    }

    render(() => (
      <InstagramWriteApprovalCard
        proposal={proposal}
        toolCallId="tc-ig-held"
        nativeScheduleEnabled
        executeOptions={{ adapter }}
        initialMediaSlides={[
          {
            filePath: "/tmp/one.jpg",
            fileName: "one.jpg",
            mimeType: "image/jpeg",
            sizeBytes: 1024,
          },
        ]}
        persistence={{
          loadStatus: async () => "pending",
          saveStatus: async () => undefined,
        }}
      />
    ))

    await waitFor(() => {
      expect(
        screen.getByText(/Ditto asks Instagram to hold the post/)
      ).toBeTruthy()
    })
    const approveBtn = screen.getByTestId(
      "instagram-write-approve-btn"
    ) as HTMLButtonElement
    await waitFor(() => {
      expect(approveBtn.disabled).toBe(false)
    })
    fireEvent.click(approveBtn)

    await waitFor(() => {
      expect(
        screen.getByTestId("instagram-write-held-by-instagram").textContent
      ).toContain("publishes even if this computer is off")
    })
  })

  it("auto-stages Ditto artifact carousel images without manual file picking and publishes on approve", async () => {
    const stageArtifactMedia = vi.fn(async () => ({
      ok: true as const,
      files: [
        {
          filePath: "/tmp/staged/1-whats-new.png",
          fileName: "whats-new-in-ditto.png",
          mimeType: "image/png" as const,
          sizeBytes: 4096,
          altText: "What's new in Ditto",
          artifactId: "831db2f5-d8a6-4d5f-bd20-71e269b59868",
        },
        {
          filePath: "/tmp/staged/2-slide-2.png",
          fileName: "slide-2.png",
          mimeType: "image/png" as const,
          sizeBytes: 5120,
          altText: "Slide 2",
          artifactId: "99999999-d8a6-4d5f-bd20-71e269b59868",
        },
      ],
    }))
    const adapter = makeAdapter({ stageArtifactMedia })
    const proposal: InstagramWriteProposal = {
      ok: true,
      kind: "instagram_write_proposal",
      status: "awaiting_confirmation",
      executionTarget: "device_local",
      neverAutoPost: true,
      requiresExplicitApproval: true,
      message: "",
      spec: {
        proposalId: "ig-card-auto-stage",
        toolCallId: "tc-ig-auto-stage",
        toolName: "instagram_create_post",
        action: "create_post",
        postKind: "carousel",
        editable: true,
        caption: "What's new in Ditto carousel",
        mediaAttachments: [
          {
            name: "whats-new-in-ditto.png",
            mimeType: "image/png",
            artifactId: "831db2f5-d8a6-4d5f-bd20-71e269b59868",
            agentId: "1797022063782",
            artifactUri:
              "ditto://artifact/1797022063782/831db2f5-d8a6-4d5f-bd20-71e269b59868",
            altText: "What's new in Ditto",
          },
          {
            name: "slide-2.png",
            mimeType: "image/png",
            artifactId: "99999999-d8a6-4d5f-bd20-71e269b59868",
            agentId: "1797022063782",
            altText: "Slide 2",
          },
        ],
      },
    }

    render(() => (
      <InstagramWriteApprovalCard
        proposal={proposal}
        toolCallId="tc-ig-auto-stage"
        executeOptions={{ adapter }}
        apiBaseUrl="https://api.heyditto.ai"
        getAuthToken={async () => "fake-firebase-token"}
        persistence={{
          loadStatus: async () => "pending",
          saveStatus: async () => undefined,
        }}
      />
    ))

    await waitFor(() => {
      expect(stageArtifactMedia).toHaveBeenCalledWith({
        apiBaseUrl: "https://api.heyditto.ai",
        bearerToken: "fake-firebase-token",
        items: [
          {
            agentId: "1797022063782",
            artifactId: "831db2f5-d8a6-4d5f-bd20-71e269b59868",
            name: "whats-new-in-ditto.png",
            altText: "What's new in Ditto",
          },
          {
            agentId: "1797022063782",
            artifactId: "99999999-d8a6-4d5f-bd20-71e269b59868",
            name: "slide-2.png",
            altText: "Slide 2",
          },
        ],
      })
    })

    await waitFor(() => {
      expect(screen.getByTestId("instagram-slides-list")).toBeTruthy()
    })
    expect(
      screen.getByTestId("instagram-post-kind-badge").textContent
    ).toContain("Carousel (2 images)")

    const approveBtn = screen.getByTestId(
      "instagram-write-approve-btn"
    ) as HTMLButtonElement
    await waitFor(() => {
      expect(approveBtn.disabled).toBe(false)
    })
    fireEvent.click(approveBtn)

    await waitFor(() => {
      expect(adapter.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          proposalId: "ig-card-auto-stage",
          action: "create_post",
          mediaFiles: [
            {
              filePath: "/tmp/staged/1-whats-new.png",
              altText: "What's new in Ditto",
            },
            {
              filePath: "/tmp/staged/2-slide-2.png",
              altText: "Slide 2",
            },
          ],
        })
      )
    })
  })
  function artifactProposal(proposalId: string): InstagramWriteProposal {
    return {
      ok: true,
      kind: "instagram_write_proposal",
      status: "awaiting_confirmation",
      executionTarget: "device_local",
      neverAutoPost: true,
      requiresExplicitApproval: true,
      message: "",
      spec: {
        proposalId,
        toolCallId: `tc-${proposalId}`,
        toolName: "instagram_create_post",
        action: "create_post",
        postKind: "single",
        editable: true,
        caption: "Artifact image",
        mediaAttachments: [
          {
            name: "cover.png",
            mimeType: "image/png",
            artifactUri: "ditto://artifact/agent-a/artifact-1",
          },
        ],
      },
    }
  }

  it("shows an error instead of an unhandled rejection when the Ditto token cannot be read", async () => {
    const stageArtifactMedia = vi.fn(async () => ({
      ok: true as const,
      files: [],
    }))
    const adapter = makeAdapter({ stageArtifactMedia })
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => unhandled.push(reason)
    process.on("unhandledRejection", onUnhandled)
    try {
      render(() => (
        <InstagramWriteApprovalCard
          proposal={artifactProposal("ig-card-token-reject")}
          toolCallId="tc-ig-card-token-reject"
          executeOptions={{ adapter }}
          apiBaseUrl="https://api.heyditto.ai"
          getAuthToken={async () => {
            throw new Error("Token refresh failed")
          }}
          persistence={{
            loadStatus: async () => "pending",
            saveStatus: async () => undefined,
          }}
        />
      ))
      await waitFor(() => {
        expect(
          screen.getByTestId("instagram-write-error").textContent
        ).toContain("Could not load attached Ditto images automatically.")
      })
      expect(
        screen.getByTestId("instagram-write-error").textContent
      ).not.toContain("Token refresh failed")
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(unhandled).toEqual([])
      expect(stageArtifactMedia).not.toHaveBeenCalled()
    } finally {
      process.off("unhandledRejection", onUnhandled)
    }
  })

  it("does not repeat failed artifact staging on every window focus", async () => {
    const stageArtifactMedia = vi.fn(async () => ({
      ok: false as const,
      code: "download_failed",
      message: "Could not download the Ditto image.",
    }))
    const adapter = makeAdapter({
      stageArtifactMedia,
    } as Partial<InstagramWriteBridgeAdapter>)
    render(() => (
      <InstagramWriteApprovalCard
        proposal={artifactProposal("ig-card-stage-fail")}
        toolCallId="tc-ig-card-stage-fail"
        executeOptions={{ adapter }}
        apiBaseUrl="https://api.heyditto.ai"
        getAuthToken={async () => "fake-firebase-token"}
        persistence={{
          loadStatus: async () => "pending",
          saveStatus: async () => undefined,
        }}
      />
    ))
    await waitFor(() => {
      expect(screen.getByTestId("instagram-write-error").textContent).toContain(
        "Could not download the Ditto image."
      )
    })
    for (let i = 0; i < 3; i++) {
      window.dispatchEvent(new Event("focus"))
      await new Promise((resolve) => setTimeout(resolve, 0))
      flush()
    }
    await waitFor(() => {
      expect(adapter.getProposalStatus).toHaveBeenCalledTimes(4)
    })
    expect(stageArtifactMedia).toHaveBeenCalledTimes(1)
  })

  it("persists posted status and URL before reporting approved outcome for instagram_create_post", async () => {
    const events: string[] = []
    const saveStatus = vi.fn(async (_id, decision) => {
      events.push(`save:${decision.status}:${decision.outcome ?? ""}`)
    })
    outcomeMock.mockImplementation((decision: string) => {
      events.push(`outcome:${decision}`)
    })
    const adapter = makeAdapter({
      execute: vi.fn(async () => ({
        ok: true as const,
        value: {
          action: "create_post" as const,
          postId: "C9live1",
          postUrl: "https://www.instagram.com/p/C9live1/",
          profileUrl: "https://www.instagram.com/studio.ditto/",
          mediaCount: 1,
          isCarousel: false,
        },
      })),
    })

    render(() => (
      <InstagramWriteApprovalCard
        proposal={{
          ok: true,
          kind: "instagram_write_proposal",
          status: "awaiting_confirmation",
          executionTarget: "device_local",
          neverAutoPost: true,
          requiresExplicitApproval: true,
          message: "",
          spec: {
            proposalId: "ig-post-ok",
            toolCallId: "tc-ig-post-ok",
            idempotencyKey: "ig:0123456789abcdef0123456789abcdef",
            toolName: "instagram_create_post",
            action: "create_post",
            postKind: "single",
            editable: true,
            caption: "Shipped today",
          },
        }}
        toolCallId="tc-ig-post-ok"
        executeOptions={{ adapter }}
        initialMediaSlides={[
          {
            filePath: "/tmp/one.jpg",
            fileName: "one.jpg",
            mimeType: "image/jpeg",
            sizeBytes: 1024,
          },
        ]}
        persistence={{ loadStatus: async () => "pending", saveStatus }}
      />
    ))

    const approveBtn = screen.getByTestId(
      "instagram-write-approve-btn"
    ) as HTMLButtonElement
    await waitFor(() => expect(approveBtn.disabled).toBe(false))
    fireEvent.click(approveBtn)

    await waitFor(() => expect(outcomeMock).toHaveBeenCalledTimes(1))
    expect(saveStatus).toHaveBeenCalledWith(
      "tc-ig-post-ok",
      expect.objectContaining({
        status: "applied",
        outcome: "posted",
        postId: "C9live1",
        postUrl: "https://www.instagram.com/p/C9live1/",
        profileUrl: "https://www.instagram.com/studio.ditto/",
        idempotencyKey: "ig:0123456789abcdef0123456789abcdef",
      })
    )
    expect(outcomeMock).toHaveBeenCalledWith("approved", "Post to Instagram")
    expect(events).toEqual([
      "save:applying:executing",
      "save:applied:posted",
      "outcome:approved",
    ])
  })

  it("persists exact error text and reports failed outcome when instagram_create_post fails", async () => {
    const saveStatus = vi.fn(async () => undefined)
    const exactError = "Instagram reported an error while sharing the post."
    const adapter = makeAdapter({
      execute: vi.fn(async () => ({
        ok: false as const,
        code: "upload_failed",
        message: exactError,
      })),
    })

    render(() => (
      <InstagramWriteApprovalCard
        proposal={{
          ok: true,
          kind: "instagram_write_proposal",
          status: "awaiting_confirmation",
          executionTarget: "device_local",
          neverAutoPost: true,
          requiresExplicitApproval: true,
          message: "",
          spec: {
            proposalId: "ig-post-fail",
            toolCallId: "tc-ig-post-fail",
            idempotencyKey: "ig:fedcba9876543210fedcba9876543210",
            toolName: "instagram_create_post",
            action: "create_post",
            postKind: "single",
            editable: true,
            caption: "Failing post",
          },
        }}
        toolCallId="tc-ig-post-fail"
        executeOptions={{ adapter }}
        initialMediaSlides={[
          {
            filePath: "/tmp/one.jpg",
            fileName: "one.jpg",
            mimeType: "image/jpeg",
            sizeBytes: 1024,
          },
        ]}
        persistence={{ loadStatus: async () => "pending", saveStatus }}
      />
    ))

    const approveBtn = screen.getByTestId(
      "instagram-write-approve-btn"
    ) as HTMLButtonElement
    await waitFor(() => expect(approveBtn.disabled).toBe(false))
    fireEvent.click(approveBtn)

    await waitFor(() => expect(outcomeMock).toHaveBeenCalledTimes(1))
    expect(saveStatus).toHaveBeenCalledWith(
      "tc-ig-post-fail",
      expect.objectContaining({
        status: "failed",
        outcome: "failed",
        error: exactError,
        errorCode: "upload_failed",
      })
    )
    expect(outcomeMock).toHaveBeenCalledWith("failed", "Post to Instagram")
    expect(screen.getByTestId("instagram-write-error").textContent).toContain(
      exactError
    )
  })

  it("persists unknown outcome with no retry when instagram_create_post times out", async () => {
    const saveStatus = vi.fn(async () => undefined)
    const timeoutMsg =
      "Instagram did not confirm sharing before timing out. Check Instagram before retrying."
    const executeSpy = vi.fn(async () => ({
      ok: false as const,
      code: "outcome_uncertain",
      message: timeoutMsg,
    }))
    const adapter = makeAdapter({ execute: executeSpy })

    render(() => (
      <InstagramWriteApprovalCard
        proposal={{
          ok: true,
          kind: "instagram_write_proposal",
          status: "awaiting_confirmation",
          executionTarget: "device_local",
          neverAutoPost: true,
          requiresExplicitApproval: true,
          message: "",
          spec: {
            proposalId: "ig-post-timeout",
            toolCallId: "tc-ig-post-timeout",
            idempotencyKey: "ig:11112222333344445555666677778888",
            toolName: "instagram_create_post",
            action: "create_post",
            postKind: "single",
            editable: true,
            caption: "Timeout post",
          },
        }}
        toolCallId="tc-ig-post-timeout"
        executeOptions={{ adapter }}
        initialMediaSlides={[
          {
            filePath: "/tmp/one.jpg",
            fileName: "one.jpg",
            mimeType: "image/jpeg",
            sizeBytes: 1024,
          },
        ]}
        persistence={{ loadStatus: async () => "pending", saveStatus }}
      />
    ))

    const approveBtn = screen.getByTestId(
      "instagram-write-approve-btn"
    ) as HTMLButtonElement
    await waitFor(() => expect(approveBtn.disabled).toBe(false))
    fireEvent.click(approveBtn)

    await waitFor(() =>
      expect(
        screen.getByTestId("instagram-write-uncertain-outcome")
      ).toBeTruthy()
    )
    expect(executeSpy).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId("instagram-write-approve-btn")).toBeNull()
    expect(saveStatus).toHaveBeenCalledWith(
      "tc-ig-post-timeout",
      expect.objectContaining({
        status: "failed",
        outcome: "unknown",
        error: timeoutMsg,
        errorCode: "outcome_uncertain",
      })
    )
    expect(outcomeMock).toHaveBeenCalledWith("unknown", "Post to Instagram")
  })

  it("blocks duplicate execution when another card for the same Instagram post is already executing", async () => {
    const executeSpy = vi.fn()
    const saveStatus = vi.fn(async () => ({
      conflict: true,
      status: "applying",
      conflictCardId: "tc-ig-first",
    }))
    const adapter = makeAdapter({ execute: executeSpy })

    render(() => (
      <InstagramWriteApprovalCard
        proposal={{
          ok: true,
          kind: "instagram_write_proposal",
          status: "awaiting_confirmation",
          executionTarget: "device_local",
          neverAutoPost: true,
          requiresExplicitApproval: true,
          message: "",
          spec: {
            proposalId: "ig-post-dup-2",
            toolCallId: "tc-ig-dup-2",
            idempotencyKey: "ig:aaaa1111bbbb2222cccc3333dddd4444",
            toolName: "instagram_create_post",
            action: "create_post",
            postKind: "single",
            editable: true,
            caption: "Duplicate post",
          },
        }}
        toolCallId="tc-ig-dup-2"
        executeOptions={{ adapter }}
        initialMediaSlides={[
          {
            filePath: "/tmp/one.jpg",
            fileName: "one.jpg",
            mimeType: "image/jpeg",
            sizeBytes: 1024,
          },
        ]}
        persistence={{ loadStatus: async () => "pending", saveStatus }}
      />
    ))

    const approveBtn = screen.getByTestId(
      "instagram-write-approve-btn"
    ) as HTMLButtonElement
    await waitFor(() => expect(approveBtn.disabled).toBe(false))
    fireEvent.click(approveBtn)

    await waitFor(() =>
      expect(screen.getByTestId("instagram-write-error").textContent).toContain(
        "already executing"
      )
    )
    expect(executeSpy).not.toHaveBeenCalled()
    expect(outcomeMock).not.toHaveBeenCalled()
  })

  it("retries persisting a successful execution when the first applied write returns claimError", async () => {
    let appliedAttempts = 0
    const saveStatus = vi.fn(async (_id, decision: { status: string }) => {
      if (decision.status === "applying") {
        return { status: "applying", claimToken: "tok-1" }
      }
      if (decision.status === "applied") {
        appliedAttempts += 1
        if (appliedAttempts === 1) {
          return { claimError: true }
        }
        return { status: "applied", outcome: "posted", postId: "C9retry1" }
      }
      return {}
    })
    const adapter = makeAdapter({
      execute: vi.fn(async () => ({
        ok: true as const,
        value: {
          action: "create_post" as const,
          postId: "C9retry1",
          postUrl: "https://www.instagram.com/p/C9retry1/",
        },
      })),
    })

    render(() => (
      <InstagramWriteApprovalCard
        proposal={{
          ok: true,
          kind: "instagram_write_proposal",
          status: "awaiting_confirmation",
          executionTarget: "device_local",
          neverAutoPost: true,
          requiresExplicitApproval: true,
          message: "",
          spec: {
            proposalId: "ig-post-sync-retry",
            toolCallId: "tc-ig-sync-retry",
            idempotencyKey: "ig:12121212121212121212121212121212",
            toolName: "instagram_create_post",
            action: "create_post",
            postKind: "single",
            editable: true,
            caption: "Sync retry post",
          },
        }}
        toolCallId="tc-ig-sync-retry"
        executeOptions={{ adapter }}
        pollIntervalMs={20}
        initialMediaSlides={[
          {
            filePath: "/tmp/one.jpg",
            fileName: "one.jpg",
            mimeType: "image/jpeg",
            sizeBytes: 1024,
          },
        ]}
        persistence={{ loadStatus: async () => "pending", saveStatus }}
      />
    ))

    const approveBtn = screen.getByTestId(
      "instagram-write-approve-btn"
    ) as HTMLButtonElement
    await waitFor(() => expect(approveBtn.disabled).toBe(false))
    fireEvent.click(approveBtn)

    await waitFor(() => expect(appliedAttempts).toBe(2))
    await waitFor(() =>
      expect(outcomeMock).toHaveBeenCalledWith("approved", "Post to Instagram")
    )
    expect(screen.queryByTestId("instagram-write-approve-btn")).toBeNull()
  })

  it("records repeated cancellation as applied/cancelled when Desktop reports Scheduled post is already cancelled.", async () => {
    const saveStatus = vi.fn(async (_id, decision: { status: string }) =>
      decision.status === "applying"
        ? { status: "applying", claimToken: "tok-cancel" }
        : { status: decision.status }
    )
    const adapter = makeAdapter({
      execute: vi.fn(async () => ({
        ok: false as const,
        code: "already_executed",
        message: "Scheduled post is already cancelled.",
      })),
    })

    render(() => (
      <InstagramWriteApprovalCard
        proposal={{
          ok: true,
          kind: "instagram_write_proposal",
          status: "awaiting_confirmation",
          executionTarget: "device_local",
          neverAutoPost: true,
          requiresExplicitApproval: true,
          message: "",
          spec: {
            proposalId: "ig-cancel-repeat",
            toolCallId: "tc-ig-cancel-repeat",
            toolName: "instagram_cancel_scheduled_post",
            action: "cancel_scheduled_post",
            scheduledPostId: "sched-1",
            editable: false,
          },
        }}
        toolCallId="tc-ig-cancel-repeat"
        executeOptions={{ adapter }}
        persistence={{ loadStatus: async () => "pending", saveStatus }}
      />
    ))

    const approveBtn = screen.getByTestId(
      "instagram-write-approve-btn"
    ) as HTMLButtonElement
    await waitFor(() => expect(approveBtn.disabled).toBe(false))
    fireEvent.click(approveBtn)

    await waitFor(() =>
      expect(
        screen.getByText(/Scheduled Instagram post cancelled/i)
      ).toBeTruthy()
    )
    expect(screen.queryByTestId("instagram-write-approve-btn")).toBeNull()
    expect(saveStatus).toHaveBeenCalledWith(
      "tc-ig-cancel-repeat",
      expect.objectContaining({
        status: "applied",
        outcome: "cancelled",
      })
    )
    expect(outcomeMock).toHaveBeenCalledWith(
      "approved",
      "Cancel scheduled Instagram post"
    )
  })

  it("keeps the applying reservation when ledger recheck is unavailable past the stale window", async () => {
    let loads = 0
    const saveStatus = vi.fn(async () => ({ status: "pending" }))
    const adapter = makeAdapter({
      getProposalStatus: async () => ({
        ok: false as const,
        code: "not_connected",
        message: "desktop offline",
      }),
    })

    render(() => (
      <InstagramWriteApprovalCard
        proposal={{
          ok: true,
          kind: "instagram_write_proposal",
          status: "awaiting_confirmation",
          executionTarget: "device_local",
          neverAutoPost: true,
          requiresExplicitApproval: true,
          message: "",
          spec: {
            proposalId: "ig-stale-no-ledger",
            toolCallId: "tc-ig-stale-no-ledger",
            toolName: "instagram_create_post",
            action: "create_post",
            postKind: "single",
            editable: true,
            caption: "Stale without ledger",
          },
        }}
        toolCallId="tc-ig-stale-no-ledger"
        executeOptions={{ adapter }}
        staleApplyingRecoveryMs={10}
        pollIntervalMs={15}
        initialMediaSlides={[
          {
            filePath: "/tmp/one.jpg",
            fileName: "one.jpg",
            mimeType: "image/jpeg",
            sizeBytes: 1024,
          },
        ]}
        persistence={{
          loadStatus: async () => {
            loads += 1
            return "applying"
          },
          saveStatus,
        }}
      />
    ))

    await waitFor(() => expect(loads).toBeGreaterThanOrEqual(3))
    expect(saveStatus).not.toHaveBeenCalled()
    const approveBtn = screen.getByTestId(
      "instagram-write-approve-btn"
    ) as HTMLButtonElement
    expect(approveBtn.disabled).toBe(true)
  })

  it("stops automatic settlement retries after bounded backoff and flushes on window focus", async () => {
    let appliedCalls = 0
    let allowSuccess = false
    const saveStatus = vi.fn(async (_id, decision: { status: string }) => {
      if (decision.status === "applying") {
        return { status: "applying", claimToken: "tok-backoff" }
      }
      if (decision.status === "applied") {
        appliedCalls += 1
        if (!allowSuccess) {
          return { claimError: true }
        }
        return { status: "applied", outcome: "posted", postId: "C9focus1" }
      }
      return {}
    })
    const adapter = makeAdapter({
      execute: vi.fn(async () => ({
        ok: true as const,
        value: {
          action: "create_post" as const,
          postId: "C9focus1",
          postUrl: "https://www.instagram.com/p/C9focus1/",
        },
      })),
    })

    render(() => (
      <InstagramWriteApprovalCard
        proposal={{
          ok: true,
          kind: "instagram_write_proposal",
          status: "awaiting_confirmation",
          executionTarget: "device_local",
          neverAutoPost: true,
          requiresExplicitApproval: true,
          message: "",
          spec: {
            proposalId: "ig-sync-backoff",
            toolCallId: "tc-ig-sync-backoff",
            toolName: "instagram_create_post",
            action: "create_post",
            postKind: "single",
            editable: true,
            caption: "Backoff post",
          },
        }}
        toolCallId="tc-ig-sync-backoff"
        executeOptions={{ adapter }}
        pollIntervalMs={1}
        initialMediaSlides={[
          {
            filePath: "/tmp/one.jpg",
            fileName: "one.jpg",
            mimeType: "image/jpeg",
            sizeBytes: 1024,
          },
        ]}
        persistence={{ loadStatus: async () => "pending", saveStatus }}
      />
    ))

    const approveBtn = screen.getByTestId(
      "instagram-write-approve-btn"
    ) as HTMLButtonElement
    await waitFor(() => expect(approveBtn.disabled).toBe(false))
    fireEvent.click(approveBtn)

    // Initial write + 8 automatic backoff retries = 9 calls, then stops.
    await waitFor(() => expect(appliedCalls).toBe(9), { timeout: 3000 })
    expect(outcomeMock).not.toHaveBeenCalled()

    // Window focus still flushes the pending settlement once the server recovers.
    allowSuccess = true
    window.dispatchEvent(new Event("focus"))
    await waitFor(() => expect(appliedCalls).toBe(10))
    await waitFor(() =>
      expect(outcomeMock).toHaveBeenCalledWith("approved", "Post to Instagram")
    )
  })
})

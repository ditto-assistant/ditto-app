import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { fromFirstClassFileContext, X_MEDIA_LIMITS } from "@/lib/xMediaLimits"
import { XMediaApprovalCard } from "./XMediaApprovalCard"

afterEach(() => {
  cleanup()
})

describe("XMediaApprovalCard", () => {
  it("shows file name, type, size, Video Studio SRT caption track, and target post before approval", () => {
    const onApprove = vi.fn()
    const onDiscard = vi.fn()

    const videoItem = fromFirstClassFileContext(
      {
        id: "vs:launch-demo:mp4",
        name: "launch-demo.mp4",
        mimeType: "video/mp4",
        sizeBytes: 12 * 1024 * 1024,
        source: "video_studio",
        videoSlug: "launch-demo",
        durationSec: 45,
        captionTrack: {
          fileId: "vs:launch-demo:srt",
          fileName: "launch-demo.srt",
          mimeType: "text/srt",
          sizeBytes: 2048,
          languageCode: "en-US",
          displayName: "English",
          source: "video_studio",
        },
      },
      "post"
    )

    render(() => (
      <XMediaApprovalCard
        featureEnabled={true}
        localXConnected={true}
        status="pending"
        targetPost={{
          action: "post",
          text: "Shipping Ditto Video Studio captions!",
          accountHandle: "@ditto_demo",
        }}
        media={[videoItem]}
        onApprove={onApprove}
        onDiscard={onDiscard}
      />
    ))

    expect(screen.getByTestId("x-media-action-label").textContent).toBe(
      "Post on X"
    )
    expect(screen.getByTestId("x-media-account-handle").textContent).toContain(
      "@ditto_demo"
    )
    expect(screen.getByTestId("x-media-target-post-text").textContent).toBe(
      "Shipping Ditto Video Studio captions!"
    )
    expect(screen.getByTestId("x-media-file-name").textContent).toBe(
      "launch-demo.mp4"
    )
    expect(screen.getByTestId("x-media-file-type").textContent).toBe(
      "Video (video/mp4)"
    )
    expect(screen.getByTestId("x-media-file-size").textContent).toBe("12.0 MB")
    expect(screen.getByTestId("x-media-caption-track").textContent).toContain(
      "launch-demo.srt"
    )
    expect(screen.getByTestId("x-media-caption-track").textContent).toContain(
      "Ditto Video Studio"
    )
    expect(screen.getByTestId("x-media-device-badge").textContent).toContain(
      "Uploads from this device"
    )

    // Must NEVER auto-post on render.
    expect(onApprove).not.toHaveBeenCalled()

    fireEvent.click(screen.getByTestId("x-media-approve-button"))
    expect(onApprove).toHaveBeenCalledTimes(1)
  })

  it("blocks approval when feature flag is OFF by default or X is disconnected", () => {
    const onApprove = vi.fn()
    render(() => (
      <XMediaApprovalCard
        featureEnabled={false}
        localXConnected={true}
        status="pending"
        targetPost={{ action: "post", text: "Test" }}
        media={[
          {
            fileName: "shot.png",
            mimeType: "image/png",
            sizeBytes: 51200,
            altText: "Demo screenshot",
          },
        ]}
        onApprove={onApprove}
        onDiscard={vi.fn()}
      />
    ))

    expect(screen.getByTestId("x-media-flag-off")).toBeTruthy()
    const btn = screen.getByTestId(
      "x-media-approve-button"
    ) as HTMLButtonElement
    expect(btn.disabled).toBe(true)
    fireEvent.click(btn)
    expect(onApprove).not.toHaveBeenCalled()
  })

  it("displays validation errors and disables approval when verified X limits are exceeded", () => {
    render(() => (
      <XMediaApprovalCard
        featureEnabled={true}
        localXConnected={true}
        status="pending"
        targetPost={{ action: "reply", text: "Replying", targetPostId: "999" }}
        media={[
          {
            fileName: "huge.png",
            mimeType: "image/png",
            sizeBytes: X_MEDIA_LIMITS.maxImageBytes + 1024,
          },
        ]}
        onApprove={vi.fn()}
        onDiscard={vi.fn()}
      />
    ))

    expect(
      screen.getByTestId("x-media-validation-errors").textContent
    ).toContain("5 MB image limit")
    const btn = screen.getByTestId(
      "x-media-approve-button"
    ) as HTMLButtonElement
    expect(btn.disabled).toBe(true)
  })
})

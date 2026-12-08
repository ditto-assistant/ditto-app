import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  fromFirstClassFileContext,
  validateXMediaAttachments,
  X_MEDIA_LIMITS,
} from "@/lib/xMediaLimits"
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
        origin: "video_studio",
        videoSlug: "launch-demo",
        durationSec: 45,
        captionTrack: {
          fileId: "vs:launch-demo:srt",
          fileName: "launch-demo.srt",
          mimeType: "text/srt",
          sizeBytes: 2048,
          languageCode: "en-US",
          displayName: "English",
          origin: "video_studio",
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

  it("renders failure status and a Discard button when status is failed", () => {
    const onDiscard = vi.fn()
    render(() => (
      <XMediaApprovalCard
        featureEnabled={true}
        localXConnected={true}
        status="failed"
        errorMessage="X rejected the upload."
        targetPost={{ action: "post", text: "Retry later" }}
        media={[
          {
            fileName: "shot.png",
            mimeType: "image/png",
            sizeBytes: 1024,
          },
        ]}
        onApprove={vi.fn()}
        onDiscard={onDiscard}
      />
    ))

    expect(screen.getByTestId("x-media-failed-status").textContent).toContain(
      "Upload failed"
    )
    fireEvent.click(screen.getByTestId("x-media-discard-button"))
    expect(onDiscard).toHaveBeenCalledTimes(1)
  })
})

describe("xMediaLimits", () => {
  it("classifies image/gif with omitted animated as GIF (15 MB limit) and animated: false as image (5 MB)", () => {
    const gifDefault = fromFirstClassFileContext(
      {
        id: "f1",
        name: "clip.gif",
        mimeType: "image/gif",
        sizeBytes: 10 * 1024 * 1024,
      },
      "post"
    )
    expect(gifDefault.mediaCategory).toBe("tweet_gif")
    expect(validateXMediaAttachments([gifDefault], "post").valid).toBe(true)

    const staticGif = fromFirstClassFileContext(
      {
        id: "f2",
        name: "still.gif",
        mimeType: "image/gif",
        animated: false,
        sizeBytes: 10 * 1024 * 1024,
      },
      "post"
    )
    expect(staticGif.mediaCategory).toBe("tweet_image")
    expect(validateXMediaAttachments([staticGif], "post").valid).toBe(false)
  })

  it("rejects category/action mismatches (tweet_video on DM, dm_image on Post)", () => {
    const res1 = validateXMediaAttachments(
      [
        {
          fileName: "v.mp4",
          mimeType: "video/mp4",
          sizeBytes: 1024,
          mediaCategory: "tweet_video",
        },
      ],
      "dm"
    )
    expect(res1.valid).toBe(false)
    expect(res1.errors[0]).toContain("cannot be used for an X DM")

    const res2 = validateXMediaAttachments(
      [
        {
          fileName: "a.png",
          mimeType: "image/png",
          sizeBytes: 1024,
          mediaCategory: "dm_image",
        },
      ],
      "post"
    )
    expect(res2.valid).toBe(false)
    expect(res2.errors[0]).toContain("cannot be used for an X Post")
  })

  it("reports mixed media once across alternating kinds and emits GIF resolution/frame warnings", () => {
    const mixed = validateXMediaAttachments(
      [
        { fileName: "v1.mp4", mimeType: "video/mp4", sizeBytes: 1024 },
        { fileName: "i1.png", mimeType: "image/png", sizeBytes: 1024 },
        { fileName: "v2.mp4", mimeType: "video/mp4", sizeBytes: 1024 },
      ],
      "post"
    )
    expect(
      mixed.errors.filter((e) => e.includes("cannot mix photos"))
    ).toHaveLength(1)

    const gifAdv = validateXMediaAttachments(
      [
        {
          fileName: "big.gif",
          mimeType: "image/gif",
          animated: true,
          sizeBytes: 2 * 1024 * 1024,
          width: 1920,
          height: 1080,
          frames: 400,
        },
      ],
      "post"
    )
    expect(gifAdv.valid).toBe(true)
    expect(gifAdv.warnings).toHaveLength(3)
  })

  it("enforces category-first classification, rejects category/MIME mismatches, and rejects negative/NaN durations", () => {
    const dmVideoWithPng = validateXMediaAttachments(
      [
        {
          fileName: "misclassified.png",
          mimeType: "image/png",
          sizeBytes: 1024,
          mediaCategory: "dm_video",
        },
      ],
      "dm"
    )
    expect(dmVideoWithPng.valid).toBe(false)
    expect(dmVideoWithPng.errors[0]).toContain("unsupported video MIME type")

    const tweetVideoWithPng = validateXMediaAttachments(
      [
        {
          fileName: "fake-video.png",
          mimeType: "image/png",
          sizeBytes: 1024,
          mediaCategory: "tweet_video",
        },
      ],
      "post"
    )
    expect(tweetVideoWithPng.valid).toBe(false)
    expect(tweetVideoWithPng.errors[0]).toContain("unsupported video MIME type")

    const tweetGifWithPng = validateXMediaAttachments(
      [
        {
          fileName: "not-a-gif.png",
          mimeType: "image/png",
          sizeBytes: 1024,
          mediaCategory: "tweet_gif",
        },
      ],
      "post"
    )
    expect(tweetGifWithPng.valid).toBe(false)
    expect(tweetGifWithPng.errors[0]).toContain("requires image/gif")

    const subtitlesAsMain = validateXMediaAttachments(
      [
        {
          fileName: "captions.srt",
          mimeType: "text/srt",
          sizeBytes: 128,
          mediaCategory: "subtitles",
        },
      ],
      "post"
    )
    expect(subtitlesAsMain.valid).toBe(false)

    const negDuration = validateXMediaAttachments(
      [
        {
          fileName: "neg.mp4",
          mimeType: "video/mp4",
          sizeBytes: 1024,
          durationSec: -5,
        },
      ],
      "post"
    )
    expect(negDuration.valid).toBe(false)
    expect(negDuration.errors[0]).toContain("non-negative")

    const nanDuration = validateXMediaAttachments(
      [
        {
          fileName: "nan.mp4",
          mimeType: "video/mp4",
          sizeBytes: 1024,
          durationSec: Number.NaN,
        },
      ],
      "post"
    )
    expect(nanDuration.valid).toBe(false)

    const zeroDuration = validateXMediaAttachments(
      [
        {
          fileName: "zero.mp4",
          mimeType: "video/mp4",
          sizeBytes: 1024,
          durationSec: 0,
        },
      ],
      "post"
    )
    expect(zeroDuration.valid).toBe(false)
    expect(zeroDuration.errors[0]).toContain("0.5s minimum")

    const nullDuration = validateXMediaAttachments(
      [
        {
          fileName: "unknown.mp4",
          mimeType: "video/mp4",
          sizeBytes: 1024,
          durationSec: null as unknown as number | undefined,
        },
      ],
      "post"
    )
    expect(nullDuration.valid).toBe(true)
  })
})

import { describe, expect, it } from "vitest"
import { SendPresentationSchema } from "@/api/sendPresentation"
import {
  containsSensitiveToken,
  countXWeightedChars,
  deriveTweetCardStatus,
  formatMediaSize,
  normalizeXHandle,
  parseTweetDraftCardProposal,
  sanitizeMediaPreviewUrl,
  tweetSendConfirmed,
  validateTweetDraft,
} from "./tweetCardState"

describe("tweetCardState", () => {
  it("counts X weighted characters with 23-char URLs and 2-weight emoji/CJK", () => {
    expect(countXWeightedChars("hello")).toBe(5)
    expect(
      countXWeightedChars(
        "Check https://example.com/a/very/long/path/that/should/count/as/23"
      )
    ).toBe(6 + 23)
    expect(countXWeightedChars("🚀")).toBe(2)
    expect(countXWeightedChars("你好")).toBe(4)
    expect(countXWeightedChars("   ")).toBe(0)
  })

  it("derives explicit Tweet Card statuses from ToolApproval lifecycle", () => {
    expect(deriveTweetCardStatus("pending", false)).toBe("pending_approval")
    expect(deriveTweetCardStatus("approving", false)).toBe("sending")
    expect(deriveTweetCardStatus("rejecting", false)).toBe("discarding")
    expect(deriveTweetCardStatus("applied", true)).toBe("sent")
    expect(deriveTweetCardStatus("applied", false)).toBe("failed")
    expect(deriveTweetCardStatus("rejected", false)).toBe("discarded")
    expect(deriveTweetCardStatus("failed", false)).toBe("failed")
    expect(deriveTweetCardStatus("expired", false)).toBe("expired")

    // Rejecting/discarding must never be sendable.
    expect(
      validateTweetDraft({
        status: "discarding",
        action: "post",
        text: "Hello X",
        maxLength: 280,
        mediaCount: 0,
        account: "@heyditto",
      }).canSend
    ).toBe(false)
  })

  it("validates draft text, media-only tweets, account, and device-local revocation", () => {
    const valid = validateTweetDraft({
      status: "pending_approval",
      action: "post",
      text: "Hello X",
      maxLength: 280,
      mediaCount: 0,
      account: "@heyditto",
      localSessionConnected: true,
    })
    expect(valid.canSend).toBe(true)

    // Media-only post without text is valid
    const mediaOnly = validateTweetDraft({
      status: "pending_approval",
      action: "post",
      text: "   ",
      maxLength: 280,
      mediaCount: 1,
      account: "@heyditto",
    })
    expect(mediaOnly.isEmpty).toBe(false)
    expect(mediaOnly.canSend).toBe(true)

    // Disconnected / revoked device-local X session blocks send immediately
    const disconnected = validateTweetDraft({
      status: "pending_approval",
      action: "post",
      text: "Hello X",
      maxLength: 280,
      mediaCount: 0,
      account: "@heyditto",
      localSessionConnected: false,
    })
    expect(disconnected.disconnected).toBe(true)
    expect(disconnected.canSend).toBe(false)

    // Missing account blocks send
    const noAccount = validateTweetDraft({
      status: "pending_approval",
      action: "post",
      text: "Hello X",
      maxLength: 280,
      mediaCount: 0,
      account: "",
    })
    expect(noAccount.missingAccount).toBe(true)
    expect(noAccount.canSend).toBe(false)

    // Over 280 weighted chars blocks send
    const tooLong = validateTweetDraft({
      status: "pending_approval",
      action: "post",
      text: "a".repeat(281),
      maxLength: 280,
      mediaCount: 0,
      account: "@heyditto",
    })
    expect(tooLong.isTooLong).toBe(true)
    expect(tooLong.canSend).toBe(false)
  })

  it("sanitizes media previews and rejects token-bearing or unsafe URLs", () => {
    expect(
      sanitizeMediaPreviewUrl("blob:https://app.heyditto.ai/abc-123")
    ).toBe("blob:https://app.heyditto.ai/abc-123")
    expect(sanitizeMediaPreviewUrl("data:image/png;base64,iVBORw0KGgo=")).toBe(
      "data:image/png;base64,iVBORw0KGgo="
    )
    for (const bad of [
      "javascript:alert(1)",
      "data:image/svg+xml;base64,PHN2Zz4=",
      "file:///etc/passwd",
      "https://api.x.com/media?access_token=secret123",
      "blob:https://app.heyditto.ai/x?token=abc",
    ]) {
      expect(sanitizeMediaPreviewUrl(bad)).toBeUndefined()
    }
  })

  it("normalizes X handles, formats sizes, confirms receipts, and detects token leaks", () => {
    expect(normalizeXHandle("heyditto")).toBe("@heyditto")
    expect(normalizeXHandle(" @HeyDitto_1 ")).toBe("@HeyDitto_1")
    expect(normalizeXHandle("Bearer abcdefgh123456")).toBe("")

    expect(formatMediaSize(512)).toBe("512 B")
    expect(formatMediaSize(2048)).toBe("2.0 KB")
    expect(formatMediaSize(3 * 1024 * 1024)).toBe("3.0 MB")

    expect(tweetSendConfirmed({ data: { id: "1900123456789" } }, "post")).toBe(
      true
    )
    expect(tweetSendConfirmed({ dm_event_id: "dm_1" }, "dm")).toBe(true)
    expect(tweetSendConfirmed({ ok: false }, "post")).toBe(false)
    // Error results fail closed even if a nested ID or success status is present.
    expect(
      tweetSendConfirmed(
        { data: { id: "12345" }, error: "rate_limited" },
        "post"
      )
    ).toBe(false)
    expect(
      tweetSendConfirmed({ status: "sent", error: "upstream_failed" }, "post")
    ).toBe(false)
    expect(
      tweetSendConfirmed({ data: { id: "12345", error: "duplicate" } }, "post")
    ).toBe(false)
    // Proposal-only envelopes never count as a confirmed send.
    expect(
      tweetSendConfirmed(
        { kind: "x_write_proposal", status: "awaiting_confirmation" },
        "post"
      )
    ).toBe(false)

    expect(containsSensitiveToken({ edits: { text: "Hello X" } })).toBe(false)
    expect(
      containsSensitiveToken({
        headers: { Authorization: "Bearer secret12345" },
      })
    ).toBe(true)
    expect(containsSensitiveToken({ refresh_token: "rt_123" })).toBe(true)

    const parsed = parseTweetDraftCardProposal({
      kind: "tweet_draft_card",
      draftId: "draft-1",
      action: "post",
      text: "Hello world",
      account: "@heyditto",
      media: [
        { fileName: "clip.mp4", kind: "video", captionFileName: "clip.srt" },
      ],
    })
    expect(parsed?.draftId).toBe("draft-1")
    expect(parsed?.status).toBe("draft")

    // Malformed media item is dropped individually without hiding valid siblings.
    const pres = SendPresentationSchema.parse({
      kind: "tweet_send",
      provider: "x",
      editable: true,
      media: [
        { fileName: "valid.png", mediaType: "image", sizeBytes: 1024 },
        { fileName: "broken.png", mediaType: "image", sizeBytes: -5 },
      ],
    })
    expect(pres.media).toHaveLength(1)
    expect(pres.media?.[0]?.fileName).toBe("valid.png")
  })
})

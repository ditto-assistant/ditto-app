import { describe, expect, it } from "vitest"
import {
  formatMessageReplyPreview,
  INVALID_REPLY_TARGET_CODE,
  isInvalidReplyTargetError,
  isReplyablePairId,
  MAX_MESSAGE_REPLY_PREVIEW_CHARS,
  parseReplyMetadata,
  replyDraftFromDraftMeta,
  replyDraftKey,
  replyDraftToDraftMeta,
  replyDraftToRef,
} from "./messageReply"

describe("messageReply", () => {
  it("formats compact single-line previews bounded to 160 chars", () => {
    expect(formatMessageReplyPreview("  hello \n\t  world  ")).toBe(
      "hello world"
    )
    const longText = "a".repeat(MAX_MESSAGE_REPLY_PREVIEW_CHARS + 40)
    const preview = formatMessageReplyPreview(longText)
    expect(Array.from(preview).length).toBeLessThanOrEqual(
      MAX_MESSAGE_REPLY_PREVIEW_CHARS
    )
    expect(preview.endsWith("…")).toBe(true)
  })

  it.each([
    [
      "heading and table",
      "## Five Planets\n\n| Planet | Moons |\n|---|---|\n| Mars | 2 |\n\nDone.",
      "Five Planets Planet, Moons; Mars, 2 Done.",
    ],
    [
      "inline marks stay",
      "# A **bold** `code` [link](https://x.y)",
      "A **bold** `code` [link](https://x.y)",
    ],
    [
      "lists",
      "- one\n  - two\n\n1. three\n\n* **four**\n* [x] five",
      "one two three **four** five",
    ],
    ["nested quote", "> > - quoted\n>\n> more", "quoted more"],
    [
      "code keeps its content",
      "Run:\n```sh\n# list\nls | wc -l\n```\nEnd",
      "Run: # list ls | wc -l End",
    ],
    [
      "heading underlines and dividers",
      "Title\n===\nPart\n---\nBody\n\n***\n\nEnd",
      "Title Part Body End",
    ],
    ["marks inside a line", "issue #4 - a | b > c", "issue #4 - a | b > c"],
    ["only a divider", "---", "---"],
    ["empty", " \n ", ""],
  ])("puts Markdown blocks on one line: %s", (_name, text, expected) => {
    expect(formatMessageReplyPreview(text)).toBe(expected)
  })

  it("persists only canonical reply pointer in draft metadata and parses hydrated server reply", () => {
    const draft = {
      pairID: "pair-123",
      role: "assistant" as const,
      preview: "MARIGOLD-73",
      author: "Ditto",
    }
    const meta = replyDraftToDraftMeta(draft)
    expect(meta).toEqual({
      messageId: "pair-123",
      role: "assistant",
      preview: "",
    })
    expect(replyDraftFromDraftMeta({ replyTo: meta })).toEqual({
      pairID: "pair-123",
      role: "assistant",
      preview: "",
    })
    expect(
      replyDraftFromDraftMeta({
        replyTo: {
          messageId: "pair-123",
          role: "assistant",
          available: true,
          preview: "MARIGOLD-73",
        },
      })
    ).toEqual({
      pairID: "pair-123",
      role: "assistant",
      available: true,
      preview: "MARIGOLD-73",
    })
    expect(
      replyDraftFromDraftMeta({
        replyTo: {
          messageId: "pair-123",
          role: "user",
          available: false,
          preview: "should-be-dropped",
        },
      })
    ).toEqual({
      pairID: "pair-123",
      role: "user",
      available: false,
      preview: "",
    })
    expect(
      replyDraftFromDraftMeta({
        replyTo: { messageId: "connector-msg-1", preview: "no role" },
      })
    ).toBeNull()
  })

  it("parses hydrated replyTo metadata and withholds preview when unavailable", () => {
    expect(
      parseReplyMetadata({
        replyTo: {
          pairID: "pair-1",
          role: "assistant",
          available: true,
          preview: "MARIGOLD-73",
        },
      })
    ).toEqual({
      pairID: "pair-1",
      role: "assistant",
      available: true,
      preview: "MARIGOLD-73",
    })

    expect(
      parseReplyMetadata({
        replyTo: {
          pairID: "pair-1",
          role: "user",
          available: false,
          preview: "should-be-dropped",
          authorUID: "uid-1",
        },
      })
    ).toEqual({
      pairID: "pair-1",
      role: "user",
      available: false,
    })

    expect(
      parseReplyMetadata({
        replyTo: { pairID: "pair-1", role: "system", available: true },
      })
    ).toBeNull()
  })

  it("identifies replyable pair ids, keys, refs, and invalid_reply_target errors", () => {
    expect(isReplyablePairId("pair-abc")).toBe(true)
    expect(isReplyablePairId("pending-123")).toBe(false)
    expect(isReplyablePairId("remote-123")).toBe(false)
    expect(isReplyablePairId("sending-123")).toBe(false)
    expect(isReplyablePairId("temp-123")).toBe(false)
    expect(isReplyablePairId("")).toBe(false)

    expect(replyDraftKey({ pairID: "p1", role: "user" })).toBe("p1:user")
    expect(replyDraftKey(null)).toBe("")
    expect(
      replyDraftToRef({ pairID: " p1 ", role: "assistant", preview: "x" })
    ).toEqual({ pairID: "p1", role: "assistant" })

    expect(isInvalidReplyTargetError({ code: INVALID_REPLY_TARGET_CODE })).toBe(
      true
    )
    expect(
      isInvalidReplyTargetError({
        payload: { code: INVALID_REPLY_TARGET_CODE },
      })
    ).toBe(true)
    expect(isInvalidReplyTargetError(new Error("other"))).toBe(false)
  })
})

import { describe, expect, it, vi } from "vitest"
import { ConversationResponseSchema } from "./useConversationHistory"

describe("ConversationResponseSchema", () => {
  it("keeps valid items and drops malformed ones", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {})

    const parsed = ConversationResponseSchema.parse({
      items: [
        {
          id: "mem-1",
          timestamp: "2026-03-06T19:00:00.000Z",
          input: [{ type: "text", content: "hello" }],
          output: [{ type: "text", content: "world" }],
        },
        {
          // missing id + invalid timestamp, should be dropped
          timestamp: "not-a-date",
        },
      ],
      nextCursor: "cursor-1",
    })

    expect(parsed.items).toHaveLength(1)
    expect(parsed.items[0]?.id).toBe("mem-1")
    expect(parsed.nextCursor).toBe("cursor-1")
    expect(warnSpy).toHaveBeenCalledTimes(1)

    warnSpy.mockRestore()
  })

  it("supports legacy memories response shape", () => {
    const parsed = ConversationResponseSchema.parse({
      memories: [
        {
          id: "legacy-1",
          timestamp: "2026-03-06T18:00:00.000Z",
          input: [{ type: "text", content: "legacy in" }],
          output: [{ type: "text", content: "legacy out" }],
        },
      ],
    })

    expect(parsed.items).toHaveLength(1)
    expect(parsed.items[0]?.id).toBe("legacy-1")
    expect(parsed.nextCursor).toBe("")
  })

  it("handles items with only required fields (id + timestamp)", () => {
    const parsed = ConversationResponseSchema.parse({
      items: [
        {
          id: "minimal",
          timestamp: "2026-03-06T12:00:00Z",
        },
      ],
    })

    expect(parsed.items).toHaveLength(1)
    expect(parsed.items[0]?.id).toBe("minimal")
    expect(parsed.items[0]?.timestamp).toBeInstanceOf(Date)
  })

  it("strips unknown fields from backend response (sessionID, prompt, etc.)", () => {
    const parsed = ConversationResponseSchema.parse({
      items: [
        {
          id: "with-extras",
          timestamp: "2026-03-06T12:00:00Z",
          sessionID: "session-abc",
          prompt: "old prompt text",
          response: "old response text",
          timezoneOffset: 300,
          input: [{ type: "text", content: "hello" }],
          output: [{ type: "text", content: "world" }],
        },
      ],
    })

    expect(parsed.items).toHaveLength(1)
    expect(parsed.items[0]?.id).toBe("with-extras")
  })

  it("returns empty items for empty response", () => {
    const parsed = ConversationResponseSchema.parse({
      items: [],
    })

    expect(parsed.items).toHaveLength(0)
    expect(parsed.nextCursor).toBe("")
  })

  it("handles Go nanosecond timestamps", () => {
    const parsed = ConversationResponseSchema.parse({
      items: [
        {
          id: "nano-ts",
          timestamp: "2026-03-06T19:00:00.123456789Z",
        },
      ],
    })

    expect(parsed.items).toHaveLength(1)
    expect(parsed.items[0]?.timestamp).toBeInstanceOf(Date)
  })

  it("logs error when all items fail validation", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {})
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})

    const parsed = ConversationResponseSchema.parse({
      items: [{ bad: "no id or timestamp" }, { timestamp: "not-a-date" }],
    })

    expect(parsed.items).toHaveLength(0)
    expect(warnSpy).toHaveBeenCalledTimes(2)
    expect(errorSpy).toHaveBeenCalledTimes(1)
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining("All 2 conversation items failed validation")
    )

    warnSpy.mockRestore()
    errorSpy.mockRestore()
  })

  it("handles items with complex tool call content", () => {
    const parsed = ConversationResponseSchema.parse({
      items: [
        {
          id: "toolcall-mem",
          timestamp: "2026-03-06T19:00:00Z",
          input: [{ type: "text", content: "generate an image" }],
          output: [
            { type: "text", content: "Here is the image" },
            {
              type: "tool_call",
              content: "",
              toolCall: {
                id: "tc1",
                name: "create_image",
                args: { prompt: "test" },
              },
            },
            {
              type: "tool_result_image",
              content: "https://example.com/image.png",
              toolCallResponse: {
                id: "tc1",
                output: '{"title":"test"}',
              },
            },
          ],
          seedMemories: [
            {
              pairID: "seed-1",
              cosineSim: 0.95,
              compositeScore: 0.85,
            },
          ],
          retrievalMetadata: {
            w1Similarity: 0.5,
            w2Recency: 0.3,
            w3Frequency: 0.2,
            predictedIntent: "image_generation",
          },
        },
      ],
      nextCursor: "next-page",
    })

    expect(parsed.items).toHaveLength(1)
    expect(parsed.items[0]?.id).toBe("toolcall-mem")
    expect(parsed.nextCursor).toBe("next-page")
  })
})

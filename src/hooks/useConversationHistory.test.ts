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
})

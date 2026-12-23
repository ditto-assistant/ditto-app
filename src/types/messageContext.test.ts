import { describe, expect, it } from "vitest"

import { MemorySchema } from "@/api/memories"
import { ChatSocketEventSchema } from "@/api/chatSocket"
import { peerMessageFixture } from "@/simulator/peerMessageFixture"

describe("structured peer message provenance", () => {
  it("preserves typed peer context in queue and stream frames", () => {
    for (const type of ["message", "stream.start"]) {
      const parsed = ChatSocketEventSchema.parse({
        type,
        messageOrigin: "mcp",
        messageContext: peerMessageFixture,
        content: "Only the body",
      })
      expect(parsed.messageContext).toEqual(peerMessageFixture)
      expect(parsed.content).toBe("Only the body")
    }
  })

  it("preserves typed peer context in saved history", () => {
    const parsed = MemorySchema.parse({
      id: "peer",
      input: [{ type: "text", content: "Only the body" }],
      timestamp: "2026-11-03T12:00:00Z",
      messageOrigin: "mcp",
      messageContext: peerMessageFixture,
    })
    expect(parsed.messageContext).toEqual(peerMessageFixture)
    expect(parsed.input?.[0].content).toBe("Only the body")
  })

  it("keeps usable frames when a future context is unknown", () => {
    const parsed = ChatSocketEventSchema.parse({
      type: "stream.start",
      messageOrigin: "mcp",
      content: "Keep this",
      messageContext: { future: true },
    })
    expect(parsed.messageContext).toBeUndefined()
    expect(parsed.content).toBe("Keep this")
  })
})

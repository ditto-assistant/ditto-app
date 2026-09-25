import { describe, expect, it } from "vitest"
import { appendTurnCompaction, parseTurnCompaction } from "./turnCompaction"
import type { ContentV2 } from "@/types/memory"

const snapshot = {
  id: "pass-1",
  createdAt: "2026-09-17T20:00:00Z",
  stage: "fold",
  turn: 4,
  foldedMessages: 6,
  charsBefore: 1000,
  charsAfter: 100,
  summary: "first",
}

describe("mid-turn compaction parts", () => {
  it("retains superseded passes in order and deduplicates replay without rewriting history", () => {
    const output: ContentV2[] = []
    appendTurnCompaction(output, snapshot)
    output.push({ type: "text", content: "continuing" })
    appendTurnCompaction(output, {
      ...snapshot,
      id: "pass-2",
      summary: "second",
    })
    appendTurnCompaction(output, { ...snapshot, summary: "must not overwrite" })
    expect(output.map((p) => p.type)).toEqual([
      "compaction",
      "text",
      "compaction",
    ])
    const restored: ContentV2[] = JSON.parse(JSON.stringify(output))
    expect(parseTurnCompaction(restored[0].content)?.summary).toBe("first")
    expect(parseTurnCompaction(restored[2].content)?.summary).toBe("second")
  })
  it("rejects malformed frames and partial JSON", () => {
    const output: ContentV2[] = []
    for (const value of [
      null,
      "{",
      {},
      { ...snapshot, id: "" },
      { ...snapshot, stage: "unknown" },
    ])
      appendTurnCompaction(output, value)
    expect(output).toEqual([])
  })
})

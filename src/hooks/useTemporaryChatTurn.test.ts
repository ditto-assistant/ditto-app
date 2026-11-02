import { describe, expect, it } from "vitest"
import { temporaryChatTranscriptContext } from "./useTemporaryChatTurn"
import type { TemporaryChatMessage } from "@/lib/temporaryChats"

const turn = (
  asked: string,
  answered: string,
  status: TemporaryChatMessage["status"] = "done"
): TemporaryChatMessage => ({
  id: asked,
  timestamp: 0,
  input: [{ type: "text", content: asked }],
  output: [
    { type: "tool_call", content: "" },
    { type: "text", content: answered },
  ],
  status,
})

describe("temporaryChatTranscriptContext", () => {
  it("is empty for a fresh chat", () => {
    expect(temporaryChatTranscriptContext([])).toBeNull()
  })

  // Temporary turns are sessionless — the backend keeps no short-term window
  // for them — so the chat's own history has to travel with each message.
  it("carries prior exchanges, oldest first, and skips the running turn", () => {
    const context = temporaryChatTranscriptContext([
      turn("first?", "one"),
      turn("second?", "two"),
      turn("third?", "", "streaming"),
    ])
    expect(context).toContain("Conversation so far in this temporary chat")
    expect(context).toContain("User: first?\nDitto: one")
    expect(context).toContain("User: second?\nDitto: two")
    expect(context).not.toContain("third?")
    expect(context!.indexOf("first?")).toBeLessThan(context!.indexOf("second?"))
  })

  it("keeps only the most recent turns and caps each side", () => {
    const many = Array.from({ length: 12 }, (_, index) =>
      turn(`q${index}`, "a".repeat(5000))
    )
    const context = temporaryChatTranscriptContext(many)!
    expect(context).not.toContain("User: q3\n")
    expect(context).toContain("User: q4\n")
    expect(context).toContain("User: q11\n")
    // 8 turns x (2000-char answer + short question) stays well under 20k.
    expect(context.length).toBeLessThan(8 * 2100 + 200)
  })
})

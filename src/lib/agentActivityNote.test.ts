import { describe, expect, it } from "vitest"
import type { Memory } from "@/api/getMemories"
import {
  agentActivityNoteKind,
  agentActivityPreview,
  hasUnansweredToolCall,
} from "./agentActivityNote"

const pair = (patch: Partial<Memory>): Memory =>
  ({
    id: "pair-1",
    input: [{ type: "text", content: "hello" }],
    output: [{ type: "text", content: "hi" }],
    ...patch,
  }) as Memory

const saved = { pending: false }

describe("agentActivityNoteKind", () => {
  it("folds an exchange only on the server-owned mcp origin", () => {
    expect(agentActivityNoteKind(pair({ messageOrigin: "mcp" }), saved)).toBe(
      "exchange"
    )
    expect(agentActivityNoteKind(pair({}), saved)).toBeNull()
    expect(
      agentActivityNoteKind(pair({ messageOrigin: "future-origin" }), saved)
    ).toBeNull()
  })

  it("never infers the origin from text, source or caller metadata", () => {
    expect(
      agentActivityNoteKind(
        pair({
          source: "mcp",
          input: [{ type: "text", content: "[Agent message] via MCP" }],
          metadata: {
            sentFrom: { surface: "mcp", client: "Codex" },
            messageOrigin: "mcp",
          },
        }),
        saved
      )
    ).toBeNull()
  })

  it("is a note while the exchange is still streaming", () => {
    expect(
      agentActivityNoteKind(pair({ messageOrigin: "mcp", output: [] }), {
        pending: true,
        output: [{ type: "text", content: "partial" }],
      })
    ).toBe("exchange")
  })

  it("stays inline when the person may have to act on it", () => {
    expect(
      agentActivityNoteKind(
        pair({ messageOrigin: "mcp", interrupted: true }),
        saved
      )
    ).toBeNull()
    const waiting = [
      {
        type: "tool_call",
        content: "",
        toolCall: { id: "t1", name: "ask_user", args: "{}" },
      },
    ] as Memory["output"]
    expect(
      agentActivityNoteKind(pair({ messageOrigin: "mcp", output: waiting }), {
        pending: true,
        output: waiting,
      })
    ).toBeNull()
  })

  it("folds an agent-saved memory into a saved note", () => {
    expect(
      agentActivityNoteKind(
        pair({ agentSaved: true, source: "claude-code", output: [] }),
        saved
      )
    ).toBe("saved")
    expect(
      agentActivityNoteKind(pair({ agentSaved: false, source: "x" }), saved)
    ).toBeNull()
  })

  it("leaves an ordinary typed turn alone", () => {
    expect(agentActivityNoteKind(pair({}), saved)).toBeNull()
    expect(
      agentActivityNoteKind(pair({ output: [] }), { pending: true })
    ).toBeNull()
  })
})

describe("hasUnansweredToolCall", () => {
  it("is false once every call has its result", () => {
    expect(
      hasUnansweredToolCall([
        {
          type: "tool_call",
          content: "",
          toolCall: { id: "t1", name: "x", args: "{}" },
        },
        {
          type: "tool_result",
          content: "",
          toolCallResponse: { id: "t1", name: "x", output: "ok" },
        },
      ] as Memory["output"])
    ).toBe(false)
    expect(hasUnansweredToolCall(undefined)).toBe(false)
  })
})

describe("agentActivityPreview", () => {
  it("folds whitespace and clips long prompts", () => {
    expect(agentActivityPreview("  a\n\n b  ")).toBe("a b")
    const long = "x".repeat(300)
    const preview = agentActivityPreview(long)
    expect(preview.endsWith("…")).toBe(true)
    expect(preview.length).toBeLessThanOrEqual(121)
  })
})

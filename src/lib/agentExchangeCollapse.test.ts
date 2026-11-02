import { flush } from "solid-js"
import { describe, expect, it } from "vitest"
import type { Memory } from "@/api/getMemories"
import {
  agentExchangeOpened,
  agentExchangePreview,
  closeAgentExchange,
  hasUnansweredToolCall,
  isRestingAgentExchange,
  openAgentExchange,
} from "./agentExchangeCollapse"

const pair = (patch: Partial<Memory>): Memory =>
  ({
    id: "pair-1",
    input: [{ type: "text", content: "hello" }],
    output: [{ type: "text", content: "hi" }],
    ...patch,
  }) as Memory

describe("isRestingAgentExchange", () => {
  it("rests a saved pair only on the server-owned mcp origin", () => {
    expect(isRestingAgentExchange(pair({ messageOrigin: "mcp" }))).toBe(true)
    expect(isRestingAgentExchange(pair({}))).toBe(false)
    expect(
      isRestingAgentExchange(pair({ messageOrigin: "future-origin" }))
    ).toBe(false)
  })

  it("never infers the origin from text, source or sentFrom", () => {
    expect(
      isRestingAgentExchange(
        pair({
          source: "mcp",
          input: [{ type: "text", content: "Agent message via MCP" }],
        })
      )
    ).toBe(false)
  })

  it("stays open when the reply is waiting on the person or was interrupted", () => {
    const waiting = pair({
      messageOrigin: "mcp",
      output: [
        {
          type: "tool_call",
          content: "",
          toolCall: { id: "call-1", name: "ask_user", args: "{}" },
        },
      ],
    })
    expect(isRestingAgentExchange(waiting)).toBe(false)
    expect(
      isRestingAgentExchange(pair({ messageOrigin: "mcp", interrupted: true }))
    ).toBe(false)
  })
})

describe("hasUnansweredToolCall", () => {
  it("is false once every call has its result", () => {
    expect(
      hasUnansweredToolCall([
        {
          type: "tool_call",
          content: "",
          toolCall: { id: "a", name: "t", args: "{}" },
        },
        {
          type: "tool_result",
          content: "",
          toolCallResponse: { id: "a", output: "ok" },
        },
      ])
    ).toBe(false)
  })

  it("is false for no output", () => {
    expect(hasUnansweredToolCall(undefined)).toBe(false)
  })
})

describe("agentExchangePreview", () => {
  it("folds whitespace into one line", () => {
    expect(agentExchangePreview("  one\n\n two\tthree ")).toBe("one two three")
  })

  it("clips long prompts with an ellipsis", () => {
    const preview = agentExchangePreview("word ".repeat(100))
    expect(preview.endsWith("…")).toBe(true)
    expect(preview.length).toBeLessThanOrEqual(161)
  })
})

describe("open state", () => {
  it("tracks a pair id until it is closed", () => {
    expect(agentExchangeOpened["pair-x"]).toBeUndefined()
    openAgentExchange("pair-x")
    flush()
    expect(agentExchangeOpened["pair-x"]).toBe(true)
    closeAgentExchange("pair-x")
    flush()
    expect(agentExchangeOpened["pair-x"]).toBeUndefined()
  })
})

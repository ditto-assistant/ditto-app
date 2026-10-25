import { describe, expect, it } from "vitest"
import { messageTokenUsage, parseMessageTokenUsage } from "./messageTokenUsage"

const usage = {
  inputTokens: 123,
  outputTokens: 12,
  model: "test-model",
  agentTurns: 1,
  costCredits: 0,
  billed: false,
  costAvailable: false,
}

describe("message token usage", () => {
  it.each([
    "",
    "not json",
    "null",
    "{}",
    JSON.stringify({ ...usage, billed: "false" }),
  ])("ignores malformed usage: %s", (content) =>
    expect(parseMessageTokenUsage(content)).toBeUndefined()
  )

  it("preserves the full usage payload", () => {
    const payload = { ...usage, requestedModel: "auto" }
    expect(parseMessageTokenUsage(JSON.stringify(payload))).toEqual(payload)
  })

  it("chooses the last valid usage part once", () => {
    expect(
      messageTokenUsage([
        { type: "token_usage", content: JSON.stringify(usage) },
        { type: "text", content: "Answer" },
        {
          type: "token_usage",
          content: JSON.stringify({ ...usage, outputTokens: 24 }),
        },
        { type: "token_usage", content: "invalid" },
      ])
    ).toEqual({ ...usage, outputTokens: 24 })
    expect(messageTokenUsage(undefined)).toBeUndefined()
    expect(messageTokenUsage([])).toBeUndefined()
  })
})

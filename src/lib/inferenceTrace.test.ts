import { describe, expect, it } from "vitest"
import {
  isStructuredKind,
  parseInferenceContext,
  prettyJSON,
  projectInferenceTurns,
} from "./inferenceTrace"

describe("parseInferenceContext", () => {
  it("parses the gateway document and ignores other sources", () => {
    const ctx = parseInferenceContext(
      '{"v":1,"kind":"title","requestedModel":"claude-haiku-4-5","model":"anthropic/claude-haiku-4.5","provider":"openrouter","api":"anthropic","traceId":"t1","sessionId":"s1"}'
    )
    expect(ctx?.kind).toBe("title")
    expect(ctx?.requestedModel).toBe("claude-haiku-4-5")
    expect(ctx?.traceId).toBe("t1")
    expect(ctx?.omittedAttachments).toBe(0)
    expect(
      parseInferenceContext('{"v":1,"kind":"chat","omittedAttachments":2}')
        ?.omittedAttachments
    ).toBe(2)
    expect(parseInferenceContext("Founder Ops workspace")).toBeNull()
    expect(parseInferenceContext('{"v":2,"kind":"chat"}')).toBeNull()
    expect(parseInferenceContext('{"v":1,"kind":"weird"}')?.kind).toBe("chat")
    expect(parseInferenceContext(undefined)).toBeNull()
  })

  it("pretty-prints JSON payloads only", () => {
    expect(prettyJSON('{"title":"Projects in folder"}')).toBe(
      '{\n  "title": "Projects in folder"\n}'
    )
    expect(prettyJSON("N")).toBeNull()
    expect(isStructuredKind("title")).toBe(true)
    expect(isStructuredKind("auto_review")).toBe(false)
  })
})

describe("projectInferenceTurns", () => {
  const row = (
    id: string,
    kind: string,
    output: unknown[],
    sessionId = "s1",
    input = ["Do the task"]
  ) => ({
    id,
    input,
    output,
    sourceContext: JSON.stringify({ v: 1, kind, sessionId }),
  })
  it("shows a repeated prompt and exact cumulative activity prefix once", () => {
    const projection = projectInferenceTurns([
      row("a", "chat", ["Reading", { call: "read-1" }]),
      row("b", "tool_round", ["Reading", { call: "read-1" }, "Done"]),
    ])
    expect(projection.get("a")).toEqual({ hidePrompt: false, skipOutput: 0 })
    expect(projection.get("b")).toEqual({ hidePrompt: true, skipOutput: 2 })
  })
  it("preserves new human turns, other sessions, and nonidentical activity", () => {
    const projection = projectInferenceTurns([
      row("a", "chat", ["First"]),
      row("b", "chat", ["First"]),
      row("c", "tool_round", ["Changed"]),
      row("d", "tool_round", ["Changed"], "s2"),
      row("e", "tool_round", ["Changed"], "s1", ["A new prompt"]),
    ])
    expect(projection.get("b")).toEqual({ hidePrompt: false, skipOutput: 0 })
    expect(projection.get("c")).toEqual({ hidePrompt: true, skipOutput: 0 })
    expect(projection.get("d")).toEqual({ hidePrompt: false, skipOutput: 0 })
    expect(projection.get("e")).toEqual({ hidePrompt: false, skipOutput: 0 })
  })
})

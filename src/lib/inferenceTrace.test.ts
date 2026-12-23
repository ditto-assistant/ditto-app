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
    expect(projection.get("a")).toEqual({ hidePrompt: false, skipOutput: 2 })
    expect(projection.get("b")).toEqual({ hidePrompt: true, skipOutput: 0 })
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

describe("historical Claude traces", () => {
  const sourceContext = JSON.stringify({
    v: 1,
    kind: "tool_round",
    api: "anthropic",
    sessionId: "s",
  })
  const call = (id: string) => ({
    type: "tool_call",
    toolCall: { id, name: "Read", args: "{}" },
  })
  const result = (output: string) => ({
    type: "tool_result",
    toolCallResponse: { id: "r1", output },
  })
  const text = { type: "text", content: "Read the file in this image" }
  it("keeps the newest results and folds image prompts with changing upload URLs", () => {
    const rows = [
      {
        id: "a",
        sourceContext,
        input: [text, { type: "image", content: "first-upload" }],
        output: [call("r1")],
      },
      {
        id: "b",
        sourceContext,
        input: [text, { type: "image", content: "second-upload" }],
        output: [call("r1"), result("pending"), call("r2")],
      },
      {
        id: "c",
        sourceContext,
        input: [text, { type: "image", content: "third-upload" }],
        output: [call("r1"), result("complete"), call("r2"), call("r3")],
      },
    ]
    const projected = projectInferenceTurns(rows)
    expect(projected.get("a")).toEqual({ hidePrompt: false, skipOutput: 1 })
    expect(projected.get("b")).toEqual({ hidePrompt: true, skipOutput: 3 })
    expect(projected.get("c")).toEqual({ hidePrompt: true, skipOutput: 0 })
  })
  it("requires shared call IDs before treating changed images as the same prompt", () => {
    const projected = projectInferenceTurns([
      {
        id: "a",
        sourceContext,
        input: [text, { type: "image", content: "a" }],
        output: [call("r1")],
      },
      {
        id: "b",
        sourceContext,
        input: [text, { type: "image", content: "b" }],
        output: [call("r2")],
      },
    ])
    expect(projected.get("b")?.hidePrompt).toBe(false)
  })
  it("labels explicit legacy Claude suggestion requests without treating ordinary prose as harness input", () => {
    const context = JSON.stringify({ v: 1, kind: "chat", api: "anthropic" })
    expect(
      parseInferenceContext(context, [
        {
          type: "text",
          content:
            "[SUGGESTION MODE: Suggest what the user might naturally type next into Claude Code.]",
        },
      ])?.kind
    ).toBe("aside")
    expect(
      parseInferenceContext(context, [
        {
          type: "text",
          content:
            "Describe your most recent action in 3-5 words using present tense (-ing). Name the file or function, not the branch. Do not use tools.",
        },
      ])?.kind
    ).toBe("aside")
    expect(
      parseInferenceContext(context, [
        {
          type: "text",
          content: "Please describe your most recent action in the report",
        },
      ])?.kind
    ).toBe("chat")
  })
})

it("does not let legacy tool-round recap rows break a human activity group", () => {
  const sourceContext = JSON.stringify({
    v: 1,
    kind: "tool_round",
    api: "anthropic",
    sessionId: "s",
  })
  const input = [{ type: "text", content: "Fix the bug" }]
  const call = { type: "tool_call", toolCall: { id: "one", name: "Read" } }
  const recap = [
    {
      type: "text",
      content:
        "Describe your most recent action in 3-5 words using present tense (-ing). Name the file or function, not the branch. Do not use tools.",
    },
  ]
  const projection = projectInferenceTurns([
    { id: "a", sourceContext, input, output: [call] },
    { id: "recap", sourceContext, input: recap, output: ["Reading file"] },
    { id: "b", sourceContext, input, output: [call, "Done"] },
  ])
  expect(parseInferenceContext(sourceContext, recap)?.kind).toBe("aside")
  expect(projection.get("b")?.hidePrompt).toBe(true)
  expect(projection.get("a")?.skipOutput).toBe(1)
})

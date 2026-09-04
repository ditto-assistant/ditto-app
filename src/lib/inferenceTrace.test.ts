import { describe, expect, it } from "vitest"
import {
  isStructuredKind,
  parseInferenceContext,
  prettyJSON,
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

import { describe, expect, it } from "vitest"
import type { ContentV2 } from "@/api/getMemories"
import { assistantResponsePresentation } from "./assistantResponsePresentation"

const metadata: ContentV2[] = [
  { type: "seed_memories", content: '{"memories":[{"pairID":"m-1"}]}' },
  { type: "token_usage", content: '{"inputTokens":100}' },
]

describe("assistant response presentation evidence", () => {
  it("does not turn completed activity into an answer or a terminal failure", () => {
    const result = assistantResponsePresentation({ parts: metadata })
    expect(result).toEqual({
      kind: "unknown",
      copyableText: "",
      hasVisibleOutput: false,
      hasUnsupportedPart: false,
    })
  })

  it("tells a saved reply it cannot show apart from no reply", () => {
    const result = assistantResponsePresentation({
      parts: [{ type: "hologram/v9" as ContentV2["type"], content: "x" }],
    })
    expect(result).toMatchObject({
      kind: "unknown",
      hasVisibleOutput: false,
      hasUnsupportedPart: true,
    })
  })

  it("counts a system notification's card as drawn, beside its text (DITTO-2777)", () => {
    const result = assistantResponsePresentation({
      parts: [
        { type: "text", content: "No problem. Do you chat on any of these?" },
        {
          type: "ditto_card",
          content: '{"kind":"messaging_apps","data":{"apps":["slack"]}}',
        },
      ],
    })
    expect(result).toMatchObject({
      kind: "output",
      hasVisibleOutput: true,
      hasUnsupportedPart: false,
    })
  })

  it("treats a reply hidden by a setting as saved, not missing", () => {
    const genUI: ContentV2 = {
      type: "tool_call",
      content: "",
      toolCall: { name: "gen_ui", args: {} },
    } as ContentV2
    const result = assistantResponsePresentation({
      parts: [genUI],
      isHiddenPart: (part) => part === genUI,
    })
    expect(result).toMatchObject({
      kind: "unknown",
      hasVisibleOutput: false,
      hasUnsupportedPart: true,
    })
  })

  it("keeps active metadata-only output in streaming state", () => {
    expect(
      assistantResponsePresentation({ parts: metadata, isStreaming: true }).kind
    ).toBe("streaming")
  })

  it.each([
    { type: "image", content: "https://example.test/image.png" },
    { type: "text/markdown", content: "https://example.test/report.md" },
    { type: "tool_result_image", content: "https://example.test/result.png" },
    {
      type: "tool_result",
      content: "",
      toolCallResponse: {
        id: "artifact-1",
        output: '{"artifact_id":"report-1"}',
      },
    },
  ] satisfies ContentV2[])(
    "retains supported textless output: $type",
    (part) => {
      const result = assistantResponsePresentation({
        parts: [...metadata, part],
      })
      expect(result.kind).toBe("output")
      expect(result.hasVisibleOutput).toBe(true)
      expect(result.copyableText).toBe("")
    }
  )

  it("does not invent legacy answer recovery when v2 metadata exists", () => {
    const result = assistantResponsePresentation({
      parts: metadata,
      legacyText: "Text whose migration status is not known",
    })
    expect(result.kind).toBe("unknown")
    expect(result.copyableText).toBe("")
  })

  it("can exclude an unavailable experimental card without treating it as output", () => {
    const result = assistantResponsePresentation({
      parts: [
        {
          type: "tool_result",
          content: "",
          toolCallResponse: { id: "g-1", output: '{"kind":"gen_ui"}' },
        },
      ],
      isHiddenPart: () => true,
    })
    expect(result.kind).toBe("unknown")
  })

  it("copies only response text, not activity or billing", () => {
    expect(
      assistantResponsePresentation({
        parts: [...metadata, { type: "text", content: "Useful **answer**." }],
      }).copyableText
    ).toBe("Useful **answer**.")
  })

  it("counts tool results a bounded feed summarized as saved output", () => {
    expect(
      assistantResponsePresentation({
        parts: metadata,
        feedHiddenToolResults: 5,
      }).kind
    ).toBe("output")
    expect(
      assistantResponsePresentation({
        parts: metadata,
        feedHiddenToolResults: 0,
      }).kind
    ).toBe("unknown")
  })
})

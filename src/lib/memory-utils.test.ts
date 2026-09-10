import { describe, expect, it } from "vitest"
import type { ComprehensivePairDetails } from "@/api/kg"
import type { ContentV2, Memory } from "@/api/getMemories"
import {
  getMemoryText,
  isAgentSavedMemoryPair,
  isClientPlaceholderPairId,
  memoryFromPairDetails,
} from "./memory-utils"

describe("isClientPlaceholderPairId", () => {
  it("flags optimistic local send ids (pending-*)", () => {
    expect(isClientPlaceholderPairId("pending-1784835163000")).toBe(true)
  })

  it("flags remote WS-stream slot ids (remote-*)", () => {
    // The exact shape from the incident: a `remote-` prefix + a UUID.
    expect(
      isClientPlaceholderPairId("remote-dd109cf5-2cba-4092-aec4-3e2fc66a408b")
    ).toBe(true)
    expect(isClientPlaceholderPairId("remote-1784835163000")).toBe(true)
  })

  it("does NOT flag a durable pair UUID", () => {
    expect(
      isClientPlaceholderPairId("c4158c91-cd3d-4524-9149-4c29019dd576")
    ).toBe(false)
  })

  it("does NOT flag empty/nullish ids", () => {
    expect(isClientPlaceholderPairId("")).toBe(false)
    expect(isClientPlaceholderPairId(null)).toBe(false)
    expect(isClientPlaceholderPairId(undefined)).toBe(false)
  })
})

describe("isAgentSavedMemoryPair", () => {
  it("trusts a backend agentSaved: true", () => {
    expect(isAgentSavedMemoryPair({ agentSaved: true })).toBe(true)
  })

  it("trusts a backend agentSaved: false even when the heuristic would match", () => {
    expect(
      isAgentSavedMemoryPair({ agentSaved: false, source: "claude-code" })
    ).toBe(false)
  })

  it("falls back to the heuristic when the flag is absent: sourced one-sided pair matches", () => {
    expect(
      isAgentSavedMemoryPair({
        source: "claude-code",
        input: [{ type: "text", content: "a durable fact" }] as ContentV2[],
      })
    ).toBe(true)
  })

  it("falls back to the heuristic: typed message without source does not match", () => {
    expect(isAgentSavedMemoryPair({})).toBe(false)
  })

  it("falls back to the heuristic: sourced pair with output does not match", () => {
    expect(
      isAgentSavedMemoryPair({
        source: "artifact_edit",
        input: [{ type: "text", content: "edit this" }] as ContentV2[],
      })
    ).toBe(false)
  })

  it("falls back to the heuristic: sourced pair with seed memories does not match", () => {
    expect(
      isAgentSavedMemoryPair({
        source: "realtime",
        input: [{ type: "text", content: "transcript" }] as ContentV2[],
      })
    ).toBe(false)
  })

  it("does not decorate malformed source-only rows without memory content", () => {
    expect(isAgentSavedMemoryPair({ source: "claude-code" })).toBe(false)
  })
})

describe("getMemoryText", () => {
  describe("with text content", () => {
    it("should extract single text input and output", () => {
      const memory: Memory = {
        id: "mem-1",
        timestamp: new Date(),
        input: [
          { type: "text", content: "Hello, how are you?" },
        ] as ContentV2[],
        output: [
          { type: "text", content: "I'm doing well, thank you!" },
        ] as ContentV2[],
      }

      const result = getMemoryText(memory)

      expect(result.prompt).toBe("Hello, how are you?")
      expect(result.response).toBe("I'm doing well, thank you!")
    })

    it("should extract multiple text inputs and join with newlines", () => {
      const memory: Memory = {
        id: "mem-2",
        timestamp: new Date(),
        input: [
          { type: "text", content: "First message" },
          { type: "text", content: "Second message" },
          { type: "text", content: "Third message" },
        ] as ContentV2[],
        output: [
          { type: "text", content: "Response line 1" },
          { type: "text", content: "Response line 2" },
        ] as ContentV2[],
      }

      const result = getMemoryText(memory)

      expect(result.prompt).toBe("First message\nSecond message\nThird message")
      expect(result.response).toBe("Response line 1\nResponse line 2")
    })

    it("should filter out non-text content types from input", () => {
      const memory: Memory = {
        id: "mem-3",
        timestamp: new Date(),
        input: [
          { type: "text", content: "Text message" },
          { type: "image", content: "base64imagedata..." },
          { type: "tool_use", content: "tool call data" },
          { type: "text", content: "Another text" },
        ] as ContentV2[],
        output: [{ type: "text", content: "Response" }] as ContentV2[],
      }

      const result = getMemoryText(memory)

      expect(result.prompt).toBe("Text message\nAnother text")
      expect(result.response).toBe("Response")
    })

    it("should filter out non-text content types from output", () => {
      const memory: Memory = {
        id: "mem-4",
        timestamp: new Date(),
        input: [{ type: "text", content: "Input text" }] as ContentV2[],
        output: [
          { type: "text", content: "First response" },
          { type: "tool_use", content: "tool data" },
          { type: "tool_result", content: "result data" },
          { type: "text", content: "Second response" },
        ] as ContentV2[],
      }

      const result = getMemoryText(memory)

      expect(result.prompt).toBe("Input text")
      expect(result.response).toBe("First response\nSecond response")
    })
  })

  describe("with missing or empty content", () => {
    it("should return empty strings when input and output are undefined", () => {
      const memory: Memory = {
        id: "mem-5",
        timestamp: new Date(),
      }

      const result = getMemoryText(memory)

      expect(result.prompt).toBe("")
      expect(result.response).toBe("")
    })

    it("should return empty strings when input and output are empty arrays", () => {
      const memory: Memory = {
        id: "mem-6",
        timestamp: new Date(),
        input: [],
        output: [],
      }

      const result = getMemoryText(memory)

      expect(result.prompt).toBe("")
      expect(result.response).toBe("")
    })

    it("should return empty prompt when input contains only non-text content", () => {
      const memory: Memory = {
        id: "mem-7",
        timestamp: new Date(),
        input: [
          { type: "image", content: "image data" },
          { type: "tool_use", content: "tool data" },
        ] as ContentV2[],
        output: [{ type: "text", content: "Response" }] as ContentV2[],
      }

      const result = getMemoryText(memory)

      expect(result.prompt).toBe("")
      expect(result.response).toBe("Response")
    })

    it("should return empty response when output contains only non-text content", () => {
      const memory: Memory = {
        id: "mem-8",
        timestamp: new Date(),
        input: [{ type: "text", content: "Input" }] as ContentV2[],
        output: [
          { type: "image", content: "image data" },
          { type: "tool_result", content: "tool result" },
        ] as ContentV2[],
      }

      const result = getMemoryText(memory)

      expect(result.prompt).toBe("Input")
      expect(result.response).toBe("")
    })
  })

  describe("edge cases", () => {
    it("should handle text content with empty strings", () => {
      const memory: Memory = {
        id: "mem-9",
        timestamp: new Date(),
        input: [
          { type: "text", content: "" },
          { type: "text", content: "Non-empty" },
          { type: "text", content: "" },
        ] as ContentV2[],
        output: [{ type: "text", content: "" }] as ContentV2[],
      }

      const result = getMemoryText(memory)

      // Empty strings should still be joined with newlines
      expect(result.prompt).toBe("\nNon-empty\n")
      expect(result.response).toBe("")
    })

    it("should handle text content with whitespace", () => {
      const memory: Memory = {
        id: "mem-10",
        timestamp: new Date(),
        input: [
          { type: "text", content: "  Leading whitespace" },
          { type: "text", content: "Trailing whitespace  " },
          { type: "text", content: "  Both  " },
        ] as ContentV2[],
        output: [{ type: "text", content: "\nNewlines\n" }] as ContentV2[],
      }

      const result = getMemoryText(memory)

      // Should preserve whitespace as-is
      expect(result.prompt).toBe(
        "  Leading whitespace\nTrailing whitespace  \n  Both  "
      )
      expect(result.response).toBe("\nNewlines\n")
    })

    it("should handle text content with special characters", () => {
      const memory: Memory = {
        id: "mem-11",
        timestamp: new Date(),
        input: [
          { type: "text", content: "Line 1\nLine 2" },
          { type: "text", content: "Tab\tseparated" },
          { type: "text", content: "Unicode: 你好 🎉" },
        ] as ContentV2[],
        output: [
          { type: "text", content: "Response with\nnewlines" },
        ] as ContentV2[],
      }

      const result = getMemoryText(memory)

      expect(result.prompt).toBe(
        "Line 1\nLine 2\nTab\tseparated\nUnicode: 你好 🎉"
      )
      expect(result.response).toBe("Response with\nnewlines")
    })

    it("should handle single item arrays", () => {
      const memory: Memory = {
        id: "mem-12",
        timestamp: new Date(),
        input: [{ type: "text", content: "Single input" }] as ContentV2[],
        output: [{ type: "text", content: "Single output" }] as ContentV2[],
      }

      const result = getMemoryText(memory)

      expect(result.prompt).toBe("Single input")
      expect(result.response).toBe("Single output")
    })

    it("should handle large arrays efficiently", () => {
      const largeInput: ContentV2[] = Array.from({ length: 100 }, (_, i) => ({
        type: "text",
        content: `Message ${i}`,
      }))

      const memory: Memory = {
        id: "mem-13",
        timestamp: new Date(),
        input: largeInput,
        output: [{ type: "text", content: "Response" }] as ContentV2[],
      }

      const result = getMemoryText(memory)

      // Should join all 100 messages
      expect(result.prompt.split("\n")).toHaveLength(100)
      expect(result.prompt).toContain("Message 0")
      expect(result.prompt).toContain("Message 99")
      expect(result.response).toBe("Response")
    })
  })

  describe("content type filtering", () => {
    it("should only extract text type and ignore all other types", () => {
      const memory: Memory = {
        id: "mem-14",
        timestamp: new Date(),
        input: [
          { type: "text", content: "Text 1" },
          { type: "image", content: "image" },
          { type: "tool_use", content: "tool_use" },
          { type: "tool_result", content: "tool_result" },
          { type: "extended_thinking", content: "thinking" },
          { type: "reasoning", content: "reasoning" },
          { type: "text", content: "Text 2" },
        ] as ContentV2[],
        output: [
          { type: "text", content: "Output text" },
          { type: "image", content: "output image" },
        ] as ContentV2[],
      }

      const result = getMemoryText(memory)

      expect(result.prompt).toBe("Text 1\nText 2")
      expect(result.response).toBe("Output text")
    })
  })

  describe("real-world scenarios", () => {
    it("should handle typical chat conversation", () => {
      const memory: Memory = {
        id: "mem-15",
        timestamp: new Date(),
        input: [
          { type: "text", content: "What is the weather today?" },
        ] as ContentV2[],
        output: [
          { type: "text", content: "Let me check the weather for you." },
          { type: "tool_use", content: '{"name": "get_weather"}' },
          {
            type: "text",
            content: "The weather is sunny with a high of 75°F.",
          },
        ] as ContentV2[],
      }

      const result = getMemoryText(memory)

      expect(result.prompt).toBe("What is the weather today?")
      expect(result.response).toBe(
        "Let me check the weather for you.\nThe weather is sunny with a high of 75°F."
      )
    })

    it("should handle code conversation", () => {
      const memory: Memory = {
        id: "mem-16",
        timestamp: new Date(),
        input: [
          { type: "text", content: "Write a function to reverse a string" },
        ] as ContentV2[],
        output: [
          {
            type: "text",
            content:
              "Here's a function to reverse a string:\n\n```typescript\nfunction reverse(str: string): string {\n  return str.split('').reverse().join('');\n}\n```",
          },
        ] as ContentV2[],
      }

      const result = getMemoryText(memory)

      expect(result.prompt).toBe("Write a function to reverse a string")
      expect(result.response).toContain("function reverse")
      expect(result.response).toContain("```typescript")
    })

    it("should handle multi-turn conversation context", () => {
      const memory: Memory = {
        id: "mem-17",
        timestamp: new Date(),
        input: [
          { type: "text", content: "Previous context: discussing React hooks" },
          { type: "text", content: "User question: How do I use useEffect?" },
        ] as ContentV2[],
        output: [
          { type: "text", content: "useEffect is a React hook that..." },
          { type: "text", content: "Here's an example:" },
        ] as ContentV2[],
      }

      const result = getMemoryText(memory)

      expect(result.prompt).toBe(
        "Previous context: discussing React hooks\nUser question: How do I use useEffect?"
      )
      expect(result.response).toBe(
        "useEffect is a React hook that...\nHere's an example:"
      )
    })
  })
})

describe("memoryFromPairDetails", () => {
  it("should prefer real input and output content over title and description", () => {
    const detail = {
      id: "internal-1",
      firestorePairId: "pair-1",
      input: [{ type: "text", content: "Actual user message" }],
      output: [{ type: "text", content: "Actual assistant reply" }],
      title: "Summary title",
      description: "Summary description",
      timestamp: "2025-01-15T10:00:00Z",
      timestampFormatted: "formatted",
      subjects: [],
    } as ComprehensivePairDetails

    const memory = memoryFromPairDetails("pair-1", detail)

    expect(getMemoryText(memory)).toEqual({
      prompt: "Actual user message",
      response: "Actual assistant reply",
    })
  })

  it("should only fall back to title and description when content arrays are missing", () => {
    const detail = {
      id: "internal-2",
      firestorePairId: "pair-2",
      title: "Summary title",
      description: "Summary description",
      timestamp: null,
      timestampFormatted: "",
      subjects: [],
    } as ComprehensivePairDetails

    const memory = memoryFromPairDetails("pair-2", detail)

    expect(getMemoryText(memory)).toEqual({
      prompt: "Summary title",
      response: "Summary description",
    })
  })
})

import { describe, expect, it } from "vitest"
import type { ContentV2, Memory } from "@/api/getMemories"
import { getMemoryText } from "./memory-utils"

describe("getMemoryText", () => {
  describe("basic functionality", () => {
    it("should extract text from input and output arrays", () => {
      const memory: Memory = {
        id: "test-1",
        timestamp: new Date(),
        input: [{ type: "text", content: "Hello, how are you?" }],
        output: [{ type: "text", content: "I'm doing well, thank you!" }],
      }

      const result = getMemoryText(memory)

      expect(result).toEqual({
        prompt: "Hello, how are you?",
        response: "I'm doing well, thank you!",
      })
    })

    it("should join multiple text items with newlines", () => {
      const memory: Memory = {
        id: "test-2",
        timestamp: new Date(),
        input: [
          { type: "text", content: "First line" },
          { type: "text", content: "Second line" },
          { type: "text", content: "Third line" },
        ],
        output: [
          { type: "text", content: "Response line 1" },
          { type: "text", content: "Response line 2" },
        ],
      }

      const result = getMemoryText(memory)

      expect(result).toEqual({
        prompt: "First line\nSecond line\nThird line",
        response: "Response line 1\nResponse line 2",
      })
    })
  })

  describe("filtering content types", () => {
    it("should filter out non-text content types", () => {
      const memory: Memory = {
        id: "test-3",
        timestamp: new Date(),
        input: [
          { type: "text", content: "Hello" },
          { type: "image", content: "base64encodedimage..." },
          { type: "text", content: "World" },
        ],
        output: [
          { type: "text", content: "Response 1" },
          { type: "tool_use", content: "tool data" },
          { type: "text", content: "Response 2" },
        ],
      }

      const result = getMemoryText(memory)

      expect(result).toEqual({
        prompt: "Hello\nWorld",
        response: "Response 1\nResponse 2",
      })
    })

    it("should return empty strings when no text content exists", () => {
      const memory: Memory = {
        id: "test-4",
        timestamp: new Date(),
        input: [
          { type: "image", content: "image data" },
          { type: "tool_use", content: "tool data" },
        ],
        output: [{ type: "image", content: "another image" }],
      }

      const result = getMemoryText(memory)

      expect(result).toEqual({
        prompt: "",
        response: "",
      })
    })
  })

  describe("edge cases - missing or empty arrays", () => {
    it("should handle undefined input array", () => {
      const memory: Memory = {
        id: "test-5",
        timestamp: new Date(),
        output: [{ type: "text", content: "Response only" }],
      }

      const result = getMemoryText(memory)

      expect(result).toEqual({
        prompt: "",
        response: "Response only",
      })
    })

    it("should handle undefined output array", () => {
      const memory: Memory = {
        id: "test-6",
        timestamp: new Date(),
        input: [{ type: "text", content: "Prompt only" }],
      }

      const result = getMemoryText(memory)

      expect(result).toEqual({
        prompt: "Prompt only",
        response: "",
      })
    })

    it("should handle both input and output undefined", () => {
      const memory: Memory = {
        id: "test-7",
        timestamp: new Date(),
      }

      const result = getMemoryText(memory)

      expect(result).toEqual({
        prompt: "",
        response: "",
      })
    })

    it("should handle empty input and output arrays", () => {
      const memory: Memory = {
        id: "test-8",
        timestamp: new Date(),
        input: [],
        output: [],
      }

      const result = getMemoryText(memory)

      expect(result).toEqual({
        prompt: "",
        response: "",
      })
    })
  })

  describe("edge cases - empty content strings", () => {
    it("should handle empty content strings", () => {
      const memory: Memory = {
        id: "test-9",
        timestamp: new Date(),
        input: [
          { type: "text", content: "" },
          { type: "text", content: "Non-empty" },
        ],
        output: [{ type: "text", content: "" }],
      }

      const result = getMemoryText(memory)

      expect(result).toEqual({
        prompt: "\nNon-empty",
        response: "",
      })
    })

    it("should handle all empty content strings", () => {
      const memory: Memory = {
        id: "test-10",
        timestamp: new Date(),
        input: [
          { type: "text", content: "" },
          { type: "text", content: "" },
        ],
        output: [{ type: "text", content: "" }],
      }

      const result = getMemoryText(memory)

      expect(result).toEqual({
        prompt: "\n",
        response: "",
      })
    })
  })

  describe("complex real-world scenarios", () => {
    it("should handle mixed content with tool calls and images", () => {
      const memory: Memory = {
        id: "test-11",
        timestamp: new Date(),
        input: [{ type: "text", content: "Can you create an image?" }],
        output: [
          { type: "text", content: "Sure, I'll create that for you." },
          {
            type: "tool_use",
            content: "create_image",
            toolCall: {
              id: "tool_1",
              name: "create_image",
              args: { prompt: "sunset" },
            },
          },
          {
            type: "tool_result",
            content: '{"url": "https://..."}',
            toolCallResponse: {
              id: "tool_1",
              output: '{"url": "https://..."}',
            },
          },
          { type: "text", content: "Here's your image!" },
          { type: "image", content: "base64data", alt: "sunset" },
        ],
      }

      const result = getMemoryText(memory)

      expect(result).toEqual({
        prompt: "Can you create an image?",
        response: "Sure, I'll create that for you.\nHere's your image!",
      })
    })

    it("should preserve whitespace and special characters in content", () => {
      const memory: Memory = {
        id: "test-12",
        timestamp: new Date(),
        input: [
          { type: "text", content: "  Leading and trailing spaces  " },
          { type: "text", content: "Special chars: !@#$%^&*()" },
          { type: "text", content: "Unicode: 你好 🌟" },
        ],
        output: [{ type: "text", content: "Tabs\tand\nnewlines" }],
      }

      const result = getMemoryText(memory)

      expect(result).toEqual({
        prompt:
          "  Leading and trailing spaces  \nSpecial chars: !@#$%^&*()\nUnicode: 你好 🌟",
        response: "Tabs\tand\nnewlines",
      })
    })

    it("should handle memory with only optional fields populated", () => {
      const memory: Memory = {
        id: "test-13",
        timestamp: new Date(),
        input: [
          {
            type: "text",
            content: "Test content",
            id: "content-123",
            annotations: { source: "user" },
          },
        ],
        output: [
          {
            type: "text",
            content: "Response content",
            isStreaming: false,
          },
        ],
      }

      const result = getMemoryText(memory)

      expect(result).toEqual({
        prompt: "Test content",
        response: "Response content",
      })
    })

    it("should handle very long content arrays", () => {
      const longInput: ContentV2[] = Array.from({ length: 100 }, (_, i) => ({
        type: "text",
        content: `Line ${i + 1}`,
      }))

      const memory: Memory = {
        id: "test-14",
        timestamp: new Date(),
        input: longInput,
        output: [{ type: "text", content: "Summary of 100 lines" }],
      }

      const result = getMemoryText(memory)

      expect(result.prompt.split("\n")).toHaveLength(100)
      expect(result.prompt).toContain("Line 1")
      expect(result.prompt).toContain("Line 100")
      expect(result.response).toBe("Summary of 100 lines")
    })
  })

  describe("type safety and contract", () => {
    it("should always return an object with prompt and response keys", () => {
      const memory: Memory = {
        id: "test-15",
        timestamp: new Date(),
      }

      const result = getMemoryText(memory)

      expect(result).toHaveProperty("prompt")
      expect(result).toHaveProperty("response")
      expect(typeof result.prompt).toBe("string")
      expect(typeof result.response).toBe("string")
    })

    it("should never return null or undefined for prompt/response", () => {
      const memory: Memory = {
        id: "test-16",
        timestamp: new Date(),
        input: undefined,
        output: undefined,
      }

      const result = getMemoryText(memory)

      expect(result.prompt).not.toBeNull()
      expect(result.prompt).not.toBeUndefined()
      expect(result.response).not.toBeNull()
      expect(result.response).not.toBeUndefined()
    })
  })
})

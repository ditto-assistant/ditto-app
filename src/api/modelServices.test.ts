import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"
import { LLMModelSchema } from "@/api/schemas/model"
import { getLLMModel } from "./modelServices"
import type { Model } from "@/types/llm"

// ============================================================================
// Mock Setup
// ============================================================================

const mockFetchDittoAPIOrThrow = vi.fn()
const mockFetchDittoAPI = vi.fn()
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (...args: unknown[]) =>
    mockFetchDittoAPIOrThrow(...args),
  fetchDittoAPI: (...args: unknown[]) => mockFetchDittoAPI(...args),
}))

// ============================================================================
// Test Fixtures
// ============================================================================

function makeLLMModel(
  overrides: Partial<z.infer<typeof LLMModelSchema>> = {}
): z.infer<typeof LLMModelSchema> {
  return {
    name: "gpt-4o" as z.infer<typeof LLMModelSchema>["name"],
    displayName: "GPT-4o",
    description: "A powerful language model",
    version: "2024-01",
    provider: "openai",
    modelFamily: "gpt-4",
    modelFamilyDisplayName: "GPT-4",
    modelFlavor: "standard",
    speedLevel: 8,
    intelligenceLevel: 9,
    creativityLevel: 7,
    staminaLevel: 8,
    characterClass: "wizard",
    personality: "analytical",
    specialAbility: "reasoning",
    strengths: "complex tasks",
    weaknesses: "speed",
    avatarStyle: "default",
    minimumTier: 0,
    supportsTools: true,
    isDateTagged: false,
    attachableImageCount: 5,
    costPerMillionInputTokens: 2.5,
    costPerMillionOutputTokens: 10,
    maxReasoningLevel: 0,
    ...overrides,
  }
}

// ============================================================================
// API Function Tests
// ============================================================================

describe("getLLMModel", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("returns the model from fetchDittoAPIOrThrow", async () => {
    const model = makeLLMModel()
    mockFetchDittoAPIOrThrow.mockResolvedValue(model)

    const result = await getLLMModel("gpt-4o" as Model)
    expect(result).toEqual(model)
  })

  it("calls fetchDittoAPIOrThrow with correct URL", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeLLMModel())

    await getLLMModel("gpt-4o" as Model)

    expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledOnce()
    const [url] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(url).toBe("/api/v5/models/prompt?modelId=gpt-4o")
  })

  it.each(["ditto/auto", "ditto/auto-balanced", "ditto/auto-thorough"])(
    "loads Haiku capabilities for %s",
    async (autoId) => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(
        makeLLMModel({
          name: "anthropic/claude-haiku-5.5" as Model,
          displayName: "Claude Haiku 5.5",
          attachableImageCount: 5,
          contextLength: 1_000_000,
          reasoningEfforts: ["low", "medium", "high"],
          zeroDataRetentionSupported: true,
        })
      )

      const result = await getLLMModel(autoId as Model)

      expect(mockFetchDittoAPIOrThrow.mock.calls[0][0]).toBe(
        "/api/v5/models/prompt?modelId=anthropic%2Fclaude-haiku-5.5"
      )
      expect(result.name).toBe(autoId)
      expect(result.attachableImageCount).toBe(5)
      expect(result.contextLength).toBe(1_000_000)
      expect(result.reasoningEfforts).toEqual([])
      // Auto can answer with models that keep prompts.
      expect(result.zeroDataRetentionSupported).toBe(false)
    }
  )

  it("URL-encodes model IDs with special characters", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeLLMModel())

    await getLLMModel("claude/3.5-sonnet" as Model)

    const [url] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(url).toBe("/api/v5/models/prompt?modelId=claude%2F3.5-sonnet")
  })

  it("URL-encodes model IDs with spaces", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeLLMModel())

    await getLLMModel("model with spaces" as Model)

    const [url] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(url).toBe("/api/v5/models/prompt?modelId=model%20with%20spaces")
  })

  it("passes LLMModelSchema as validation schema", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeLLMModel())

    await getLLMModel("gpt-4o" as Model)

    const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(schema).toBe(LLMModelSchema)
  })

  it("does not pass options (uses GET default)", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeLLMModel())

    await getLLMModel("gpt-4o" as Model)

    const args = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(args.length).toBe(2)
  })

  it("uses a string URL, not a function URL builder", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeLLMModel())

    await getLLMModel("gpt-4o" as Model)

    const [url] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(typeof url).toBe("string")
  })

  it("handles different model IDs", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeLLMModel())

    await getLLMModel("claude-3-opus-20240229" as Model)

    const [url] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(url).toBe("/api/v5/models/prompt?modelId=claude-3-opus-20240229")
  })

  it("falls back to the v4 catalog when the v5 detail endpoint is unavailable", async () => {
    const model = makeLLMModel()
    mockFetchDittoAPIOrThrow.mockRejectedValueOnce(new Error("Not found"))
    mockFetchDittoAPI.mockResolvedValueOnce({ ok: { models: [model] } })

    const result = await getLLMModel("gpt-4o" as Model)

    expect(result).toEqual(model)
    expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledTimes(1)
    expect(mockFetchDittoAPI).toHaveBeenCalledTimes(1)
    const [fallbackUrl] = mockFetchDittoAPI.mock.calls[0]
    expect(fallbackUrl).toBe("/api/v5/models/prompt-catalog")
  })

  it("falls back to the GM catalog when the detail endpoint misses a GM model", async () => {
    mockFetchDittoAPIOrThrow
      .mockRejectedValueOnce(new Error("Not found"))
      .mockResolvedValueOnce({
        models: [
          {
            id: "gm/zai-org/GLM-5.2-TEE",
            name: "GLM 5.2 TEE",
            pricing: { prompt: "0.000001", completion: "0.000004" },
            free: false,
            recommended: false,
            supportedParameters: ["tools"],
            inputModalities: ["text"],
            zeroDataRetentionSupported: true,
          },
        ],
        recommendedModelIds: [],
      })
    mockFetchDittoAPI.mockResolvedValueOnce({ ok: { models: [] } })

    const result = await getLLMModel("gm/zai-org/GLM-5.2-TEE" as Model)

    expect(result.name).toBe("gm/zai-org/GLM-5.2-TEE")
    expect(result.catalogProvider).toBe("gm")
    expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledWith(
      "/api/v5/models/gm?q=gm%2Fzai-org%2FGLM-5.2-TEE&pageSize=20&includeLegacy=true",
      expect.anything()
    )
  })

  it("falls back to a native provider catalog when the detail endpoint misses", async () => {
    mockFetchDittoAPIOrThrow
      .mockRejectedValueOnce(new Error("Not found"))
      .mockResolvedValueOnce({
        models: [
          {
            id: "anthropic/claude-sonnet-4.6",
            name: "Claude Sonnet 4.6",
            pricing: { prompt: "0.000003", completion: "0.000015" },
            free: false,
            recommended: false,
            supportedParameters: ["tools"],
            inputModalities: ["text"],
          },
        ],
        recommendedModelIds: [],
      })
    mockFetchDittoAPI.mockResolvedValueOnce({ ok: { models: [] } })

    const result = await getLLMModel("anthropic/claude-sonnet-4.6" as Model)

    expect(result.name).toBe("anthropic/claude-sonnet-4.6")
    expect(result.catalogProvider).toBe("anthropic")
    expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledWith(
      "/api/v5/models/anthropic?q=anthropic%2Fclaude-sonnet-4.6&pageSize=20&includeLegacy=true",
      expect.anything()
    )
  })

  it("falls back to the Google AI Studio catalog when the detail endpoint misses", async () => {
    mockFetchDittoAPIOrThrow
      .mockRejectedValueOnce(new Error("Not found"))
      .mockResolvedValueOnce({
        models: [
          {
            id: "google-ai/gemini-2.5-flash",
            name: "Gemini 2.5 Flash",
            pricing: {},
            free: false,
            recommended: false,
            supportedParameters: ["tools", "reasoning_effort"],
            inputModalities: ["text", "image", "file"],
          },
        ],
        recommendedModelIds: [],
      })
    mockFetchDittoAPI.mockResolvedValueOnce({ ok: { models: [] } })

    const result = await getLLMModel("google-ai/gemini-2.5-flash" as Model)

    expect(result.name).toBe("google-ai/gemini-2.5-flash")
    expect(result.catalogProvider).toBe("google-ai")
    expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledWith(
      "/api/v5/models/google-ai?q=google-ai%2Fgemini-2.5-flash&pageSize=20&includeLegacy=true",
      expect.anything()
    )
  })

  it("throws when fetchDittoAPIOrThrow throws", async () => {
    mockFetchDittoAPIOrThrow.mockRejectedValue(new Error("Network error"))

    await expect(getLLMModel("gpt-4o" as Model)).rejects.toThrow(
      "Network error"
    )
  })

  it("throws on 401 error", async () => {
    mockFetchDittoAPIOrThrow.mockRejectedValue(new Error("User not logged in"))

    await expect(getLLMModel("gpt-4o" as Model)).rejects.toThrow(
      "User not logged in"
    )
  })
})

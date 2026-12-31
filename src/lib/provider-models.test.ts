import { describe, expect, it } from "vitest"
import { providerModelToLLMModel } from "@/lib/provider-models"

describe("provider model helpers", () => {
  it("maps native provider catalog models to Ditto or BYOK routes", () => {
    const model = providerModelToLLMModel(
      {
        id: "anthropic/claude-sonnet-4.6",
        canonicalSlug: "claude-sonnet-4.6",
        name: "Claude Sonnet 4.6",
        inputModalities: ["text", "image", "file"],
        supportedParameters: ["tools", "reasoning"],
        reasoning: {
          supportedEfforts: ["low", "medium", "high", "max"],
        },
        pricing: {},
        free: false,
        recommended: false,
      },
      "anthropic"
    )

    expect(model.name).toBe("anthropic/claude-sonnet-4.6")
    expect(model.openrouterName).toBeUndefined()
    expect(model.provider).toBe("anthropic")
    expect(model.displayName).toBe("Claude Sonnet 4.6")
    expect(model.modelFamilyDisplayName).toBe("Claude Sonnet 4.6")
    expect(model.modelFlavor).toBe("Anthropic")
    expect(model.characterClass).toBe("anthropic")
    expect(model.supportsTools).toBe(true)
    expect(model.attachableImageCount).toBe(5)
    expect(model.attachableFileCount).toBe(5)
    expect(model.maxReasoningLevel).toBe(4)
    expect(model.reasoningEfforts).toEqual(["low", "medium", "high", "xhigh"])
    expect(model.hasCatalogPricing).toBe(false)
    expect(model.description).toBe(
      "Anthropic model available through Ditto billing or your own Anthropic API key."
    )
  })

  it("strips provider prefixes from native provider model names", () => {
    const model = providerModelToLLMModel(
      {
        id: "openai/gpt-5.5",
        canonicalSlug: "gpt-5.5",
        name: "OpenAI: GPT-5.5",
        inputModalities: ["text"],
        supportedParameters: ["tools"],
        pricing: {},
        free: false,
        recommended: false,
      },
      "openai"
    )

    expect(model.displayName).toBe("GPT-5.5")
    expect(model.modelFamilyDisplayName).toBe("GPT-5.5")
  })

  it("marks direct provider pricing as present when the catalog supplies prices", () => {
    const model = providerModelToLLMModel(
      {
        id: "openai/gpt-5.4",
        canonicalSlug: "gpt-5.4",
        name: "GPT 5.4",
        inputModalities: ["text"],
        supportedParameters: ["tools"],
        pricing: {
          prompt: "0.0000025",
          completion: "0.000015",
        },
        free: false,
        recommended: false,
      },
      "openai"
    )

    expect(model.hasCatalogPricing).toBe(true)
    expect(model.costPerMillionInputTokens).toBe(2.5)
    expect(model.costPerMillionOutputTokens).toBe(15)
  })

  it("maps Chutes provider catalog models", () => {
    const model = providerModelToLLMModel(
      {
        id: "chutes/Qwen/Qwen3-32B-TEE",
        canonicalSlug: "Qwen/Qwen3-32B-TEE",
        name: "Qwen3 32B TEE",
        inputModalities: ["text"],
        supportedParameters: ["tools"],
        pricing: {},
        free: false,
        recommended: false,
      },
      "chutes"
    )

    expect(model.characterClass).toBe("chutes")
    expect(model.displayName).toBe("Qwen3 32B TEE")
    expect(model.modelFamilyDisplayName).toBe("Qwen3 32B TEE")
  })

  it("maps Engy provider catalog models", () => {
    const model = providerModelToLLMModel(
      {
        id: "engy/glm-5.2",
        canonicalSlug: "glm-5.2",
        name: "GLM 5.2",
        inputModalities: ["text"],
        supportedParameters: ["tools", "reasoning_effort"],
        contextLength: 208192,
        pricing: { prompt: "0.00000068", completion: "0.0000015" },
        free: false,
        recommended: false,
        zeroDataRetentionSupported: true,
      },
      "engy"
    )

    expect(model.name).toBe("engy/glm-5.2")
    expect(model.provider).toBe("engy")
    expect(model.catalogProvider).toBe("engy")
    expect(model.displayName).toBe("GLM 5.2")
    expect(model.modelFlavor).toBe("Engy")
    expect(model.characterClass).toBe("engy")
    expect(model.zeroDataRetentionSupported).toBe(true)
    expect(model.contextLength).toBe(208192)
    expect(model.costPerMillionInputTokens).toBeCloseTo(0.68)
    expect(model.costPerMillionOutputTokens).toBeCloseTo(1.5)
  })

  it.each([
    "openai",
    "anthropic",
    "chutes",
    "engy",
    "instant",
    "google-ai",
  ] as const)(
    "shows the backend's data policy for %s models, whatever it is",
    (provider) => {
      for (const answer of [true, false, undefined]) {
        const model = providerModelToLLMModel(
          {
            id: `${provider}/some-model`,
            canonicalSlug: "some-model",
            name: "Some model",
            inputModalities: ["text"],
            supportedParameters: ["tools"],
            pricing: {},
            free: false,
            recommended: false,
            zeroDataRetentionSupported: answer,
          },
          provider
        )
        expect(model.zeroDataRetentionSupported).toBe(answer)
      }
    }
  )

  it("maps Google AI Studio provider catalog models", () => {
    const model = providerModelToLLMModel(
      {
        id: "google-ai/gemini-2.5-flash",
        canonicalSlug: "gemini-2.5-flash",
        name: "Gemini 2.5 Flash",
        inputModalities: ["text", "image", "file"],
        supportedParameters: ["tools", "reasoning_effort"],
        pricing: {},
        free: false,
        recommended: false,
      },
      "google-ai"
    )

    expect(model.name).toBe("google-ai/gemini-2.5-flash")
    expect(model.provider).toBe("google-ai")
    expect(model.catalogProvider).toBe("google-ai")
    expect(model.displayName).toBe("Gemini 2.5 Flash")
    expect(model.modelFlavor).toBe("Google AI Studio")
    expect(model.characterClass).toBe("google-ai")
    expect(model.supportsTools).toBe(true)
    expect(model.maxReasoningLevel).toBe(3)
  })
})

import { describe, expect, it } from "vitest"
import type { LLMModel } from "@/api/services"
import { LLMModelSchema } from "@/api/schemas/model"
import { gmModelToLLMModel } from "@/lib/gm-models"
import { providerModelToLLMModel } from "@/lib/provider-models"
import {
  isOpenRouterRoutedModel,
  openRouterModelToLLMModel,
  requiresOpenRouterAPIKey,
} from "@/lib/openrouter-models"

const baseModel: LLMModel = {
  name: "custom-model",
  displayName: "Custom Model",
  description: "",
  version: "1",
  provider: "custom",
  modelFamily: "custom",
  modelFamilyDisplayName: "Custom",
  modelFlavor: "Default",
  speedLevel: 1,
  intelligenceLevel: 1,
  creativityLevel: 1,
  staminaLevel: 1,
  characterClass: "default",
  personality: "",
  specialAbility: "",
  strengths: "",
  weaknesses: "",
  avatarStyle: "default",
  minimumTier: 3,
  supportsTools: true,
  isDateTagged: false,
  attachableImageCount: 0,
  attachableAudioFiles: 0,
  costPerMillionInputTokens: 1,
  costPerMillionOutputTokens: 1,
  maxReasoningLevel: 0,
}

describe("OpenRouter model helpers", () => {
  it.each([
    ["OpenRouter", openRouterModelToLLMModel],
    ["GM", gmModelToLLMModel],
    [
      "direct provider",
      (model: Parameters<typeof openRouterModelToLLMModel>[0]) =>
        providerModelToLLMModel(model, "google-ai"),
    ],
  ] as const)(
    "preserves explicit input modalities through the %s catalog and schema",
    (_name, convert) => {
      const catalogModel = {
        id: "google/gemini-test",
        name: "Gemini test",
        pricing: {},
        free: false,
        recommended: false,
      }
      expect(
        LLMModelSchema.parse(
          convert({
            ...catalogModel,
            inputModalities: ["text", "image", "video"],
          })
        ).inputModalities
      ).toEqual(["text", "image", "video"])
      expect(
        LLMModelSchema.parse(convert(catalogModel)).inputModalities
      ).toBeUndefined()
    }
  )

  it("does not require BYOK for OpenRouter catalog models", () => {
    const model = openRouterModelToLLMModel({
      id: "qwen/qwen3.6-flash",
      name: "Qwen3.6 Flash",
      pricing: { prompt: "0.0000001", completion: "0.0000002" },
      free: false,
      recommended: false,
      zeroDataRetentionSupported: false,
      inputModalities: ["text", "file"],
    })

    expect(model.minimumTier).toBe(0)
    expect(model.attachableFileCount).toBe(5)
    expect(requiresOpenRouterAPIKey(model)).toBe(false)
    expect(isOpenRouterRoutedModel(model)).toBe(true)
    expect(model.hasCatalogPricing).toBe(true)
  })

  it("converts current Luna prices without model-specific handling", () => {
    const model = openRouterModelToLLMModel({
      id: "openai/gpt-5.6-luna",
      canonicalSlug: "openai/gpt-5.6-luna-20260709",
      name: "OpenAI: GPT-5.6 Luna",
      pricing: {
        prompt: "0.0000001",
        completion: "0.0000006",
      },
      free: false,
      recommended: true,
      zeroDataRetentionSupported: true,
    })

    expect(model.costPerMillionInputTokens).toBeCloseTo(0.1)
    expect(model.costPerMillionOutputTokens).toBeCloseTo(0.6)
  })

  it("strips provider prefixes from OpenRouter display names", () => {
    const model = openRouterModelToLLMModel({
      id: "google/gemini-3-pro-image",
      name: "Google: Nano Banana Pro (Gemini 3 Pro Image)",
      pricing: { prompt: "0.0000001", completion: "0.0000002" },
      free: false,
      recommended: false,
      zeroDataRetentionSupported: false,
    })

    expect(model.displayName).toBe("Nano Banana Pro (Gemini 3 Pro Image)")
    expect(model.modelFamilyDisplayName).toBe(
      "Nano Banana Pro (Gemini 3 Pro Image)"
    )
  })

  it("marks OpenRouter free models as priced by catalog even at zero cost", () => {
    const model = openRouterModelToLLMModel({
      id: "meta-llama/llama-free",
      name: "Llama Free",
      pricing: {},
      free: true,
      recommended: false,
      zeroDataRetentionSupported: false,
    })

    expect(model.modelFlavor).toBe("Free")
    expect(model.hasCatalogPricing).toBe(true)
  })

  it("uses OpenRouter's per-model supported reasoning efforts", () => {
    const model = openRouterModelToLLMModel({
      id: "anthropic/claude-opus-4.8",
      name: "Claude Opus 4.8",
      pricing: {},
      supportedParameters: ["tools", "reasoning"],
      reasoning: {
        supportedEfforts: ["max", "xhigh", "high", "medium", "low"],
      },
      free: false,
      recommended: false,
      zeroDataRetentionSupported: false,
    })

    expect(model.reasoningEfforts).toEqual(["low", "medium", "high", "xhigh"])
    expect(model.maxReasoningLevel).toBe(4)
  })

  it("treats DB models with OpenRouter names as OpenRouter-routed", () => {
    expect(
      isOpenRouterRoutedModel({
        ...baseModel,
        name: "openai/gpt-5.4",
        openrouterName: "openai/gpt-5.4",
      })
    ).toBe(true)
  })
})

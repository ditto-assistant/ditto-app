import { describe, expect, it } from "vitest"
import type { LLMModel } from "@/api/services"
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
  it("does not require BYOK for OpenRouter catalog models", () => {
    const model = openRouterModelToLLMModel({
      id: "qwen/qwen3.6-flash",
      name: "Qwen3.6 Flash",
      pricing: { prompt: "0.0000001", completion: "0.0000002" },
      free: false,
      recommended: false,
      zeroDataRetentionSupported: false,
    })

    expect(model.minimumTier).toBe(0)
    expect(requiresOpenRouterAPIKey(model)).toBe(false)
    expect(isOpenRouterRoutedModel(model)).toBe(true)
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

import { describe, expect, it } from "vitest"
import {
  normalizeLLMModelDisplay,
  normalizeModelDisplayName,
  stripProviderNamePrefix,
} from "@/lib/model-display-names"
import type { LLMModel } from "@/api/services"

describe("model display names", () => {
  it("strips known provider prefixes followed by a colon", () => {
    expect(stripProviderNamePrefix("OpenAI: GPT-5.6 Luna")).toBe("GPT-5.6 Luna")
    expect(stripProviderNamePrefix("Anthropic: Claude Sonnet 4")).toBe("Claude Sonnet 4")
    expect(stripProviderNamePrefix("Google: Gemini 3 Flash")).toBe("Gemini 3 Flash")
    expect(stripProviderNamePrefix("xAI: Grok 3")).toBe("Grok 3")
  })

  it("does not strip text if prefix is not a known provider", () => {
    expect(stripProviderNamePrefix("Custom: Model X")).toBe("Custom: Model X")
    expect(stripProviderNamePrefix("Plain Model Name")).toBe("Plain Model Name")
  })

  it("normalizes model display names using normalizeModelDisplayName", () => {
    expect(
      normalizeModelDisplayName({
        displayName: "OpenAI: GPT-5.6 Luna",
        name: "openai/gpt-5.6-luna",
      })
    ).toBe("GPT-5.6 Luna")
  })

  it("normalizes LLMModel display properties using normalizeLLMModelDisplay", () => {
    const rawModel: LLMModel = {
      name: "openai/gpt-5.6-luna",
      displayName: "OpenAI: GPT-5.6 Luna",
      description: "Test model",
      version: "1.0",
      provider: "openai",
      modelFamily: "gpt",
      modelFamilyDisplayName: "OpenAI",
      modelFlavor: "Standard",
      speedLevel: 3,
      intelligenceLevel: 3,
      creativityLevel: 3,
      staminaLevel: 3,
      characterClass: "openai",
      personality: "Direct",
      specialAbility: "None",
      strengths: "None",
      weaknesses: "None",
      avatarStyle: "default",
      minimumTier: 0,
      supportsTools: true,
      isDateTagged: false,
      isDisabled: false,
      attachableImageCount: 0,
      attachableFileCount: 0,
      attachableAudioFiles: 0,
      costPerMillionInputTokens: 0,
      costPerMillionOutputTokens: 0,
      hasCatalogPricing: false,
      maxReasoningLevel: 0,
    }

    const normalized = normalizeLLMModelDisplay(rawModel)
    expect(normalized.displayName).toBe("GPT-5.6 Luna")
    expect(normalized.modelFamilyDisplayName).toBe("GPT-5.6 Luna")
  })
})

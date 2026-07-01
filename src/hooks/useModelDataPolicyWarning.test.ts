import { describe, expect, it } from "vitest"
import { LLMModel } from "@/api/services"
import { shouldWarnForModelDataPolicy } from "./useModelDataPolicyWarning"

const baseModel: LLMModel = {
  name: "openai/gpt-oss-120b" as LLMModel["name"],
  openrouterName: "openai/gpt-oss-120b",
  displayName: "OpenAI: gpt-oss-120b",
  description: "open-weight model",
  version: "OpenRouter",
  provider: "openai",
  modelFamily: "openai",
  modelFamilyDisplayName: "OpenAI",
  modelFlavor: "OpenRouter",
  speedLevel: 3,
  intelligenceLevel: 3,
  creativityLevel: 3,
  staminaLevel: 3,
  characterClass: "openrouter",
  personality: "Flexible",
  specialAbility: "Uses your OpenRouter key",
  strengths: "Routes through OpenRouter with tool support",
  weaknesses: "Availability and limits depend on OpenRouter",
  avatarStyle: "default",
  supportsTools: true,
  isDateTagged: false,
  attachableImageCount: 0,
  minimumTier: 0,
  maxReasoningLevel: 0,
  costPerMillionInputTokens: 0.039,
  costPerMillionOutputTokens: 0.18,
}

describe("shouldWarnForModelDataPolicy", () => {
  it("warns for OpenRouter models that are not marked ZDR", () => {
    expect(
      shouldWarnForModelDataPolicy({
        ...baseModel,
        zeroDataRetentionSupported: false,
      })
    ).toBe(true)
  })

  it("does not warn for OpenRouter models with unavailable data-policy metadata", () => {
    expect(shouldWarnForModelDataPolicy(baseModel)).toBe(false)
  })

  it("does not warn for OpenRouter models marked ZDR", () => {
    expect(
      shouldWarnForModelDataPolicy({
        ...baseModel,
        zeroDataRetentionSupported: true,
      })
    ).toBe(false)
  })

  it("does not warn for first-party models without OpenRouter routing", () => {
    expect(
      shouldWarnForModelDataPolicy({
        ...baseModel,
        openrouterName: "",
        characterClass: "genius",
      })
    ).toBe(false)
  })

  it("does not warn for direct provider models without ZDR metadata", () => {
    expect(
      shouldWarnForModelDataPolicy({
        ...baseModel,
        openrouterName: undefined,
        characterClass: "anthropic",
        catalogProvider: "anthropic",
        zeroDataRetentionSupported: undefined,
      })
    ).toBe(false)
  })
})

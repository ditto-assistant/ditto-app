import { describe, expect, it } from "vitest"
import type { LLMModel } from "@/api/services"
import {
  normalizeReasoningEffortForModel,
  reasoningLevelsForModel,
} from "@/lib/model-reasoning"

function model(
  overrides: Partial<LLMModel> & Pick<LLMModel, "name" | "displayName">
): LLMModel {
  return {
    description: "Test model",
    version: "Test",
    provider: "openai",
    modelFamily: "test",
    modelFamilyDisplayName: "Test",
    modelFlavor: "Test",
    speedLevel: 3,
    intelligenceLevel: 3,
    creativityLevel: 3,
    staminaLevel: 3,
    characterClass: "default",
    personality: "Test",
    specialAbility: "Test",
    strengths: "Test",
    weaknesses: "Test",
    avatarStyle: "default",
    minimumTier: 0,
    supportsTools: true,
    isDateTagged: false,
    attachableImageCount: 0,
    costPerMillionInputTokens: 1,
    costPerMillionOutputTokens: 1,
    maxReasoningLevel: 0,
    ...overrides,
  }
}

function values(item: LLMModel) {
  return reasoningLevelsForModel(item).map((level) => level.value)
}

describe("provider-aware model reasoning", () => {
  it("offers OpenRouter's complete normalized effort scale", () => {
    expect(
      values(
        model({
          name: "openai/gpt-5.6-luna",
          displayName: "GPT-5.6 Luna",
          catalogProvider: "openrouter",
          characterClass: "openrouter",
          maxReasoningLevel: 3,
        })
      )
    ).toEqual(["minimal", "low", "medium", "high", "xhigh"])
  })

  it("uses the native Google thinking levels for each Gemini family", () => {
    const googleModel = (name: string) =>
      model({
        name: `google-ai/${name}`,
        displayName: name,
        catalogProvider: "google-ai",
        provider: "google-ai",
        maxReasoningLevel: 3,
      })

    expect(values(googleModel("gemini-3.1-pro-preview"))).toEqual([
      "low",
      "medium",
      "high",
    ])
    expect(values(googleModel("gemini-3-pro-preview"))).toEqual(["low", "high"])
    expect(values(googleModel("gemini-3.5-flash"))).toEqual([
      "minimal",
      "low",
      "medium",
      "high",
    ])
  })

  it("uses Anthropic's frontier effort scale without a duplicate minimal level", () => {
    expect(
      values(
        model({
          name: "anthropic/claude-opus-4-8",
          displayName: "Claude Opus 4.8",
          catalogProvider: "anthropic",
          provider: "anthropic",
        })
      )
    ).toEqual(["low", "medium", "high", "xhigh"])
    expect(
      values(
        model({
          name: "anthropic/claude-sonnet-4-6",
          displayName: "Claude Sonnet 4.6",
          catalogProvider: "anthropic",
          provider: "anthropic",
        })
      )
    ).toEqual(["low", "medium", "high", "xhigh"])
    expect(
      values(
        model({
          name: "anthropic/claude-opus-4-5",
          displayName: "Claude Opus 4.5",
          catalogProvider: "anthropic",
          provider: "anthropic",
        })
      )
    ).toEqual(["low", "medium", "high"])
  })

  it("uses each direct OpenAI model's supported reasoning range", () => {
    expect(
      values(
        model({
          name: "openai/o4-mini",
          displayName: "o4-mini",
          catalogProvider: "openai",
        })
      )
    ).toEqual(["low", "medium", "high"])
    expect(
      values(
        model({
          name: "openai/gpt-5.4",
          displayName: "GPT-5.4",
          catalogProvider: "openai",
        })
      )
    ).toEqual(["minimal", "low", "medium", "high", "xhigh"])
    expect(
      values(
        model({
          name: "openai/gpt-5.1",
          displayName: "GPT-5.1",
          catalogProvider: "openai",
        })
      )
    ).toEqual(["low", "medium", "high"])
    expect(
      values(
        model({
          name: "openai/gpt-5.5-pro",
          displayName: "GPT-5.5 Pro",
          catalogProvider: "openai",
        })
      )
    ).toEqual(["high"])
    expect(
      values(
        model({
          name: "openai/gpt-6-luna",
          displayName: "GPT-6 Luna",
          catalogProvider: "openai",
        })
      )
    ).toEqual(["low", "medium", "high", "xhigh"])
  })

  it("prefers exact catalog effort metadata over provider fallbacks", () => {
    expect(
      values(
        model({
          name: "openai/gpt-5.4",
          displayName: "GPT-5.4",
          catalogProvider: "openai",
          reasoningEfforts: ["low", "high"],
        })
      )
    ).toEqual(["low", "high"])
  })

  it("normalizes a saved effort when switching providers", () => {
    const gemini = model({
      name: "google-ai/gemini-3.1-pro-preview",
      displayName: "Gemini 3.1 Pro Preview",
      catalogProvider: "google-ai",
      provider: "google-ai",
      maxReasoningLevel: 3,
    })
    const claude = model({
      name: "anthropic/claude-opus-4-8",
      displayName: "Claude Opus 4.8",
      catalogProvider: "anthropic",
      provider: "anthropic",
    })
    const nonReasoning = model({
      name: "chutes/qwen",
      displayName: "Qwen",
      catalogProvider: "chutes",
      provider: "chutes",
    })

    expect(normalizeReasoningEffortForModel(gemini, "xhigh")).toBe("high")
    expect(normalizeReasoningEffortForModel(claude, "minimal")).toBe("low")
    expect(normalizeReasoningEffortForModel(nonReasoning, "medium")).toBe("")
  })
})

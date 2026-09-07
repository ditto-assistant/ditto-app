import { describe, expect, it } from "vitest"
import { DEFAULT_MODEL_POLICY } from "@/api/modelPolicy"
import type { LLMModel } from "@/api/services"
import { computeEasyModeChips } from "./easy-mode"
import {
  modelMatchesPolicyModel,
  reasoningSliderModel,
  toggleFusionPanelModel,
} from "./model-picker-utils"

function model(overrides: Partial<LLMModel> & { name: string }): LLMModel {
  const displayName = overrides.displayName ?? overrides.name
  return {
    openrouterName: overrides.name,
    displayName,
    description: "",
    version: "OpenRouter",
    provider: "openai",
    modelFamily: displayName,
    modelFamilyDisplayName: displayName,
    modelFlavor: "OpenRouter",
    speedLevel: 3,
    intelligenceLevel: 3,
    creativityLevel: 3,
    staminaLevel: 3,
    characterClass: "openrouter",
    personality: "",
    specialAbility: "",
    strengths: "",
    weaknesses: "",
    avatarStyle: "default",
    minimumTier: 0,
    catalogProvider: "openrouter",
    supportsTools: true,
    isDateTagged: false,
    attachableImageCount: 0,
    costPerMillionInputTokens: 1,
    costPerMillionOutputTokens: 5,
    maxReasoningLevel: 0,
    releaseTimestamp: 1,
    ...overrides,
  }
}

describe("reasoningSliderModel", () => {
  const gpt = model({ name: "openai/gpt-5.5", maxReasoningLevel: 3 })

  it("exposes the model's stops and the current index", () => {
    const slider = reasoningSliderModel(gpt, "high")
    expect(slider.stops).toEqual(["minimal", "low", "medium", "high", "xhigh"])
    expect(slider.index).toBe(3)
    expect(slider.value).toBe("high")
  })

  it("maps reasoning-off to the lowest stop for display", () => {
    expect(reasoningSliderModel(gpt, "").index).toBe(0)
  })

  it("snaps an unsupported effort to the nearest stop", () => {
    const direct = model({
      name: "gpt-5.5",
      openrouterName: undefined,
      catalogProvider: "openai",
      characterClass: "openai",
      maxReasoningLevel: 3,
      reasoningEfforts: ["low", "medium", "high"],
    })
    const slider = reasoningSliderModel(direct, "xhigh")
    expect(slider.stops).toEqual(["low", "medium", "high"])
    expect(slider.value).toBe("high")
  })

  it("returns no stops for models without reasoning", () => {
    expect(reasoningSliderModel(model({ name: "x" }), "medium").stops).toEqual(
      []
    )
    expect(reasoningSliderModel(undefined, "medium").stops).toEqual([])
  })
})

describe("toggleFusionPanelModel", () => {
  const policy = { ...DEFAULT_MODEL_POLICY, model: "a", fusionModels: ["b"] }

  it("adds, removes and enforces the cap", () => {
    expect(toggleFusionPanelModel(policy, model({ name: "c" }), 5)).toEqual([
      "b",
      "c",
    ])
    expect(toggleFusionPanelModel(policy, model({ name: "b" }), 5)).toEqual([])
    expect(
      toggleFusionPanelModel(
        { ...policy, fusionModels: ["b", "c", "d", "e", "f"] },
        model({ name: "g" }),
        5
      )
    ).toBeNull()
  })
})

describe("modelMatchesPolicyModel", () => {
  it("matches either the backend name or the OpenRouter slug", () => {
    const direct = model({ name: "gpt-5.5", openrouterName: "openai/gpt-5.5" })
    expect(modelMatchesPolicyModel(direct, "gpt-5.5")).toBe(true)
    expect(modelMatchesPolicyModel(direct, "openai/gpt-5.5")).toBe(true)
    expect(modelMatchesPolicyModel(direct, "openai/gpt-5.4")).toBe(false)
    expect(modelMatchesPolicyModel(direct, undefined)).toBe(false)
  })
})

describe("computeEasyModeChips", () => {
  it("derives Ditto default and the newest GPT / Claude / Gemini", () => {
    const chips = computeEasyModeChips([
      model({
        name: "openai/gpt-5.6-luna",
        displayName: "GPT-5.6 Luna",
        releaseTimestamp: 10,
      }),
      model({
        name: "openai/gpt-5.4",
        displayName: "GPT-5.4",
        releaseTimestamp: 20,
      }),
      model({
        name: "openai/gpt-5.5",
        displayName: "GPT-5.5",
        releaseTimestamp: 30,
      }),
      model({ name: "openai/o9", displayName: "o9", releaseTimestamp: 99 }),
      model({
        name: "anthropic/claude-sonnet-5",
        displayName: "Claude Sonnet 5",
        provider: "anthropic",
        releaseTimestamp: 5,
      }),
      model({
        name: "anthropic/claude-opus-5",
        displayName: "Claude Opus 5",
        provider: "anthropic",
        releaseTimestamp: 6,
      }),
      model({
        name: "google/gemini-3.5-pro",
        displayName: "Gemini 3.5 Pro",
        provider: "google",
        releaseTimestamp: 7,
      }),
      model({
        name: "google/gemma-4",
        displayName: "Gemma 4",
        provider: "google",
        releaseTimestamp: 70,
      }),
    ])
    expect(chips.map((chip) => [chip.id, chip.model.name])).toEqual([
      ["ditto-default", "openai/gpt-5.6-luna"],
      ["latest-gpt", "openai/gpt-5.5"],
      ["latest-claude", "anthropic/claude-opus-5"],
      ["latest-gemini", "google/gemini-3.5-pro"],
    ])
  })

  it("omits chips whose vendor is missing from the catalog", () => {
    const chips = computeEasyModeChips([
      model({ name: "openai/gpt-5.5", displayName: "GPT-5.5" }),
    ])
    expect(chips.map((chip) => chip.id)).toEqual(["latest-gpt"])
  })
})

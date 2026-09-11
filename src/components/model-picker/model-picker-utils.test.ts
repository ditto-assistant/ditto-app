import { describe, expect, it } from "vitest"
import { DEFAULT_MODEL_POLICY } from "@/api/modelPolicy"
import type { LLMModel } from "@/api/services"
import { groupIntoFamiliesNewestFirst } from "@/lib/model-families"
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
  const catalog = [
    model({
      name: "openai/gpt-5.6-luna",
      displayName: "GPT-5.6 Luna",
      releaseTimestamp: 10,
    }),
    model({
      name: "openai/gpt-5.5",
      displayName: "GPT-5.5",
      releaseTimestamp: 30,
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
  ]

  it("derives Ditto default and the pinned product lines from the catalog", () => {
    const chips = computeEasyModeChips(
      catalog,
      groupIntoFamiliesNewestFirst(catalog),
      undefined
    )
    expect(chips.map((chip) => chip.id)).toEqual([
      "ditto-default",
      "line:GPT",
      "line:Claude",
      "line:Gemini",
    ])
    const dittoDefault = chips[0]
    expect(dittoDefault.kind === "model" && dittoDefault.model.name).toBe(
      "openai/gpt-5.6-luna"
    )
  })

  it("takes line order and open-weights lines from the backend index", () => {
    const withOpenWeights = [
      ...catalog,
      model({
        name: "moonshotai/kimi-k2.6",
        displayName: "Kimi K2.6",
        provider: "moonshotai",
        releaseTimestamp: 50,
        index: {
          canonicalId: "moonshotai/kimi-k2.6",
          vendor: "moonshotai",
          line: "Kimi",
          familyKey: "moonshotai/kimi-k2.6",
          familyLabel: "Kimi K2.6",
          generation: "k2.6",
          tier: "",
          tierLabel: "",
          tierRank: 3,
          variants: [],
          size: "",
          snapshot: "",
          confidential: false,
          openWeights: true,
          displayName: "Kimi K2.6",
        },
      }),
      model({
        name: "qwen/qwen3.8",
        displayName: "Qwen3.8",
        provider: "qwen",
        releaseTimestamp: 40,
        index: {
          canonicalId: "qwen/qwen3.8",
          vendor: "qwen",
          line: "Qwen",
          familyKey: "qwen/qwen-3.8",
          familyLabel: "Qwen3.8",
          generation: "3.8",
          tier: "",
          tierLabel: "",
          tierRank: 3,
          variants: [],
          size: "",
          snapshot: "",
          confidential: false,
          openWeights: true,
          displayName: "Qwen3.8",
        },
      }),
    ]
    const chips = computeEasyModeChips(
      withOpenWeights,
      groupIntoFamiliesNewestFirst(withOpenWeights),
      {
        lines: [
          {
            line: "GPT",
            vendor: "openai",
            openWeights: false,
            latestRelease: 30,
            families: [],
          },
          {
            line: "Claude",
            vendor: "anthropic",
            openWeights: false,
            latestRelease: 6,
            families: [],
          },
          {
            line: "Gemini",
            vendor: "google",
            openWeights: false,
            latestRelease: 7,
            families: [],
          },
          {
            line: "Kimi",
            vendor: "moonshotai",
            openWeights: true,
            latestRelease: 50,
            families: [],
          },
          {
            line: "Qwen",
            vendor: "qwen",
            openWeights: true,
            latestRelease: 40,
            families: [],
          },
        ],
      }
    )
    // Only lines the catalog carries: the index orders them, and the
    // un-indexed Gemma row falls back to the name heuristics, which cover
    // the three pinned lines only.
    expect(chips.map((chip) => chip.id)).toEqual([
      "ditto-default",
      "line:GPT",
      "line:Claude",
      "line:Gemini",
      "line:Kimi",
      "line:Qwen",
    ])
    const kimi = chips.find((chip) => chip.id === "line:Kimi")!
    expect(kimi.kind === "line" && kimi.openWeights).toBe(true)
  })

  it("drops index lines the loaded catalog cannot offer", () => {
    // The index is built from every catalog the platform can see, so it
    // carries lines with nothing pickable behind them; those must not
    // become dead chips.
    const chips = computeEasyModeChips(
      catalog,
      groupIntoFamiliesNewestFirst(catalog),
      {
        lines: [
          {
            line: "GPT",
            vendor: "openai",
            openWeights: false,
            latestRelease: 30,
            families: [],
          },
          {
            line: "Ornith",
            vendor: "unknown",
            openWeights: false,
            latestRelease: 90,
            families: [],
          },
        ],
      }
    )
    expect(chips.map((chip) => chip.id)).not.toContain("line:Ornith")
    expect(chips.map((chip) => chip.id)).toContain("line:GPT")
  })

  it("omits lines missing from the catalog when no index is loaded", () => {
    const gptOnly = [model({ name: "openai/gpt-5.5", displayName: "GPT-5.5" })]
    const chips = computeEasyModeChips(
      gptOnly,
      groupIntoFamiliesNewestFirst(gptOnly),
      undefined
    )
    expect(chips.map((chip) => chip.id)).toEqual(["line:GPT"])
  })
})

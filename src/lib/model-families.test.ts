import { describe, expect, it } from "vitest"
import type { LLMModel } from "@/api/services"
import {
  expandModelsToFamilies,
  getBestFlavor,
  getModelFamilyProLayout,
  groupIntoFamilies,
  groupIntoFamiliesNewestFirst,
  modelFamilyBaseFlavor,
  modelFamilyFlavorForProMode,
  modelFamilyFlavorLabel,
  modelFamilyFlavorMatches,
} from "@/lib/model-families"

function model(
  displayName: string,
  overrides: Partial<LLMModel> = {}
): LLMModel {
  const name = displayName.toLowerCase().replaceAll(" ", "-")
  return {
    name,
    openrouterName: `openai/${name}`,
    displayName,
    description: "Test model",
    version: "OpenRouter",
    provider: "openai",
    modelFamily: "openai",
    modelFamilyDisplayName: displayName,
    modelFlavor: "OpenRouter",
    speedLevel: 3,
    intelligenceLevel: 3,
    creativityLevel: 3,
    staminaLevel: 3,
    characterClass: "openrouter",
    personality: "Test",
    specialAbility: "Test",
    strengths: "Test",
    weaknesses: "Test",
    avatarStyle: "default",
    minimumTier: 0,
    catalogProvider: "openrouter",
    supportsTools: true,
    isDateTagged: false,
    isDisabled: false,
    attachableImageCount: 0,
    attachableFileCount: 0,
    attachableAudioFiles: 0,
    costPerMillionInputTokens: 1,
    costPerMillionOutputTokens: 6,
    maxReasoningLevel: 3,
    ...overrides,
  }
}

describe("groupIntoFamilies", () => {
  it("uses maker taxonomy and preserves provider aliases for exact selection", () => {
    const index = {
      canonicalId: "openai/gpt-6-luna",
      vendor: "openai",
      line: "GPT",
      familyKey: "openai/gpt-6",
      familyLabel: "GPT-6",
      generation: "6",
      tier: "luna",
      tierLabel: "Luna",
      tierRank: 1,
      variants: [],
      size: "",
      snapshot: "",
      confidential: false,
      openWeights: false,
      displayName: "GPT-6 Luna",
    }
    const direct = model("Direct alias", {
      name: "openai-direct/gpt-6-luna",
      openrouterName: undefined,
      catalogProvider: "openai",
      index,
    })
    const routed = model("Routed alias", {
      name: "openai/gpt-6-luna",
      openrouterName: "openai/gpt-6-luna",
      catalogProvider: "openrouter",
      index,
    })
    const family = groupIntoFamilies([direct, routed])[0]

    expect(family.name).toBe("GPT-6")
    expect(family.provider).toBe("openai")
    expect(family.flavors).toEqual([routed])
    expect(family.aliases?.[routed.name]).toEqual([direct, routed])
    expect(modelFamilyFlavorMatches(family, routed, direct.name)).toBe(true)
  })

  it("groups versioned models with similar names and derives variant labels", () => {
    const families = groupIntoFamilies([
      model("GPT-5.6 Terra", {
        costPerMillionInputTokens: 2,
        costPerMillionOutputTokens: 12,
      }),
      model("GPT-5.6 Luna", {
        costPerMillionInputTokens: 1,
        costPerMillionOutputTokens: 6,
      }),
      model("GPT-5.6 Luna Pro", {
        costPerMillionInputTokens: 1.5,
        costPerMillionOutputTokens: 9,
      }),
    ])

    expect(families).toHaveLength(1)
    expect(families[0].name).toBe("GPT-5.6")
    expect(
      families[0].flavors.map((flavor) =>
        modelFamilyFlavorLabel(families[0], flavor)
      )
    ).toEqual(["Luna", "Luna Pro", "Terra"])
  })

  it("represents repeated Pro flavors as a secondary variant axis", () => {
    const families = groupIntoFamilies([
      model("GPT-5.6 Sol", {
        costPerMillionInputTokens: 3,
        costPerMillionOutputTokens: 18,
      }),
      model("GPT-5.6 Sol Pro", {
        costPerMillionInputTokens: 6,
        costPerMillionOutputTokens: 36,
      }),
      model("GPT-5.6 Terra", {
        costPerMillionInputTokens: 2,
        costPerMillionOutputTokens: 12,
      }),
      model("GPT-5.6 Terra Pro", {
        costPerMillionInputTokens: 4,
        costPerMillionOutputTokens: 24,
      }),
      model("GPT-5.6 Luna", {
        costPerMillionInputTokens: 1,
        costPerMillionOutputTokens: 6,
      }),
      model("GPT-5.6 Luna Pro", {
        costPerMillionInputTokens: 2,
        costPerMillionOutputTokens: 12,
      }),
    ])
    const layout = getModelFamilyProLayout(families[0])

    expect(layout).not.toBeNull()
    expect(
      layout?.baseFlavors.map((flavor) =>
        modelFamilyFlavorLabel(families[0], flavor)
      )
    ).toEqual(["Luna", "Terra", "Sol"])

    const lunaPro = families[0].flavors.find(
      (flavor) => modelFamilyFlavorLabel(families[0], flavor) === "Luna Pro"
    )!
    const luna = modelFamilyBaseFlavor(layout!, lunaPro)
    expect(modelFamilyFlavorLabel(families[0], luna)).toBe("Luna")
    expect(modelFamilyFlavorForProMode(layout!, luna, true)).toBe(lunaPro)
    expect(modelFamilyFlavorForProMode(layout!, lunaPro, false)).toBe(luna)
    expect(getBestFlavor(families[0], 0).displayName).toBe("GPT-5.6 Sol")
  })

  it("sorts inferred variants by price so expensive Pro models come last", () => {
    const gpt54 = groupIntoFamilies([
      model("GPT-5.4 Pro", {
        modelFamilyDisplayName: "GPT-5.4",
        costPerMillionInputTokens: 15,
        costPerMillionOutputTokens: 120,
      }),
      model("GPT-5.4 Standard", {
        modelFamilyDisplayName: "GPT-5.4",
        costPerMillionInputTokens: 3.13,
        costPerMillionOutputTokens: 18.75,
      }),
      model("GPT-5.4 Nano", {
        modelFamilyDisplayName: "GPT-5.4",
        costPerMillionInputTokens: 0.2,
        costPerMillionOutputTokens: 1.25,
      }),
      model("GPT-5.4 Mini", {
        modelFamilyDisplayName: "GPT-5.4",
        costPerMillionInputTokens: 0.75,
        costPerMillionOutputTokens: 4.5,
      }),
    ])[0]
    const gpt52 = groupIntoFamilies([
      model("GPT-5.2-Codex", {
        costPerMillionInputTokens: 1.6,
        costPerMillionOutputTokens: 13,
      }),
      model("GPT-5.2 Pro", {
        modelFamilyDisplayName: "GPT-5.2",
        costPerMillionInputTokens: 21,
        costPerMillionOutputTokens: 168,
      }),
      model("GPT-5.2 Chat", {
        modelFamilyDisplayName: "GPT-5.2",
        costPerMillionInputTokens: 1.75,
        costPerMillionOutputTokens: 14,
      }),
      model("GPT-5.2", {
        modelFamilyDisplayName: "GPT-5.2",
        costPerMillionInputTokens: 1.5,
        costPerMillionOutputTokens: 12,
      }),
    ])[0]

    expect(
      gpt54.flavors.map((flavor) => modelFamilyFlavorLabel(gpt54, flavor))
    ).toEqual(["Nano", "Mini", "Standard", "Pro"])
    expect(
      gpt52.flavors.map((flavor) => modelFamilyFlavorLabel(gpt52, flavor))
    ).toEqual(["Base", "Codex", "Chat", "Pro"])
  })

  it("groups hyphenated OpenAI generations and Codex variants", () => {
    const families = groupIntoFamilies([
      model("GPT-5.1-Codex-Max", {
        costPerMillionInputTokens: 2,
        costPerMillionOutputTokens: 12,
      }),
      model("GPT-5.1", {
        costPerMillionInputTokens: 1.25,
        costPerMillionOutputTokens: 10,
      }),
      model("GPT-5.1-Codex", {
        costPerMillionInputTokens: 1.25,
        costPerMillionOutputTokens: 10,
      }),
      model("GPT-5.1-Codex-Mini", {
        costPerMillionInputTokens: 0.25,
        costPerMillionOutputTokens: 2,
      }),
      model("GPT-4.1", {
        costPerMillionInputTokens: 2,
        costPerMillionOutputTokens: 8,
      }),
      model("GPT-4.1-Mini", {
        costPerMillionInputTokens: 0.4,
        costPerMillionOutputTokens: 1.6,
      }),
      model("GPT-4.1-Nano", {
        costPerMillionInputTokens: 0.1,
        costPerMillionOutputTokens: 0.4,
      }),
      model("o3"),
      model("o3-mini", {
        costPerMillionInputTokens: 0.5,
        costPerMillionOutputTokens: 2,
      }),
      model("o3-pro", {
        costPerMillionInputTokens: 20,
        costPerMillionOutputTokens: 80,
      }),
    ])

    expect(families.map((family) => family.name)).toEqual([
      "GPT-5.1",
      "GPT-4.1",
      "o3",
    ])
    expect(
      families[0].flavors.map((flavor) =>
        modelFamilyFlavorLabel(families[0], flavor)
      )
    ).toEqual(["Codex Mini", "Base", "Codex", "Codex Max"])
    expect(
      families[1].flavors.map((flavor) =>
        modelFamilyFlavorLabel(families[1], flavor)
      )
    ).toEqual(["Nano", "Mini", "Base"])
    expect(
      families[2].flavors.map((flavor) =>
        modelFamilyFlavorLabel(families[2], flavor)
      )
    ).toEqual(["Mini", "Base", "Pro"])
  })

  it("keeps incomplete Pro pairings as ordinary variant pills", () => {
    const incomplete = groupIntoFamilies([
      model("GPT-5.6 Sol"),
      model("GPT-5.6 Sol Pro"),
      model("GPT-5.6 Terra"),
    ])[0]
    const standalone = groupIntoFamilies([
      model("GPT-5.5 Base"),
      model("GPT-5.5 Pro"),
    ])[0]

    expect(getModelFamilyProLayout(incomplete)).toBeNull()
    expect(getModelFamilyProLayout(standalone)).toBeNull()
  })

  it("labels the unsuffixed model as the base variant", () => {
    const families = groupIntoFamilies([
      model("GPT-5.6"),
      model("GPT-5.6 Mini"),
    ])

    expect(families).toHaveLength(1)
    expect(
      families[0].flavors.map((flavor) =>
        modelFamilyFlavorLabel(families[0], flavor)
      )
    ).toEqual(["Base", "Mini"])
  })

  it("does not group different versions or routing sources", () => {
    const families = groupIntoFamilies([
      model("GPT-5.5 Terra"),
      model("GPT-5.6 Terra"),
      model("GPT-5.6 Luna", {
        name: "openai-direct-gpt-5.6-luna",
        openrouterName: undefined,
        catalogProvider: "openai",
        characterClass: "openai",
      }),
    ])

    expect(families.map((family) => family.name)).toEqual([
      "GPT-5.5 Terra",
      "GPT-5.6 Terra",
      "GPT-5.6 Luna",
    ])
  })

  it("preserves explicitly curated families and flavor labels", () => {
    const families = groupIntoFamilies([
      model("Claude Sonnet 4.6", {
        modelFamilyDisplayName: "Claude 4.6",
        modelFlavor: "Sonnet",
      }),
      model("Claude Opus 4.6", {
        name: "claude-opus-4.6",
        openrouterName: "anthropic/claude-opus-4.6",
        provider: "anthropic",
        modelFamilyDisplayName: "Claude 4.6",
        modelFlavor: "Opus",
      }),
    ])

    expect(families).toHaveLength(1)
    expect(families[0].name).toBe("Claude 4.6")
    expect(
      families[0].flavors.map((flavor) =>
        modelFamilyFlavorLabel(families[0], flavor)
      )
    ).toEqual(["Sonnet", "Opus"])
  })

  it("expands a selected variant to its complete family", () => {
    const models = [
      model("GPT-5.6 Terra Pro"),
      model("GPT-5.6 Terra"),
      model("GPT-5.6 Luna"),
    ]
    const families = groupIntoFamilies(models)

    expect(expandModelsToFamilies([models[0]], families)).toEqual(
      families[0].flavors
    )
  })

  it("orders grouped search results by newest release", () => {
    const families = groupIntoFamiliesNewestFirst([
      model("GPT-3.5 Turbo", { releaseTimestamp: 1_672_531_200 }),
      model("GPT-5.6 Luna", { releaseTimestamp: 1_799_712_000 }),
      model("GPT-5.4 Mini", { releaseTimestamp: 1_767_225_600 }),
    ])

    expect(families.map((family) => family.name)).toEqual([
      "GPT-5.6 Luna",
      "GPT-5.4 Mini",
      "GPT-3.5 Turbo",
    ])
  })
})

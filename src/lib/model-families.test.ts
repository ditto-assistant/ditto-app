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

describe("groupIntoFamilies with a backend index", () => {
  const indexed = (
    name: string,
    index: Partial<NonNullable<LLMModel["index"]>> & {
      canonicalId: string
      familyKey: string
      familyLabel: string
    },
    overrides: Partial<LLMModel> = {}
  ) =>
    model(index.displayName ?? name, {
      name,
      openrouterName: name.includes("/") ? name : undefined,
      releaseTimestamp: 1,
      ...overrides,
      index: {
        vendor: index.canonicalId.split("/")[0],
        line: "GPT",
        generation: "",
        tier: "",
        tierLabel: "",
        tierRank: 0,
        variants: [],
        size: "",
        snapshot: "",
        confidential: false,
        openWeights: false,
        displayName: name,
        ...index,
      },
    })
  const gpt56 = { familyKey: "openai/gpt-5.6", familyLabel: "GPT-5.6" }

  it("folds every provider row of a canonical model into one flavor", () => {
    const openrouter = indexed("openai/gpt-5.6-luna", {
      ...gpt56,
      canonicalId: "openai/gpt-5.6-luna",
      tierLabel: "Luna",
      tierRank: 1,
    })
    const gm = indexed(
      "gm/gpt-5.6-luna",
      {
        ...gpt56,
        canonicalId: "openai/gpt-5.6-luna",
        tierLabel: "Luna",
        tierRank: 1,
      },
      { provider: "gm", catalogProvider: "gm", modelFlavor: "Frontier" }
    )
    const terra = indexed("openai/gpt-5.6-terra", {
      ...gpt56,
      canonicalId: "openai/gpt-5.6-terra",
      tierLabel: "Terra",
      tierRank: 2,
    })
    const families = groupIntoFamilies([gm, terra, openrouter])

    expect(families).toHaveLength(1)
    expect(families[0].key).toBe("openai/gpt-5.6")
    expect(families[0].name).toBe("GPT-5.6")
    expect(families[0].provider).toBe("openai")
    expect(families[0].flavors.map((flavor) => flavor.name)).toEqual([
      "openai/gpt-5.6-luna",
      "openai/gpt-5.6-terra",
    ])
    expect(families[0].aliases?.["openai/gpt-5.6-luna"]).toEqual([
      openrouter,
      gm,
    ])
    expect(
      families[0].flavors.map((flavor) =>
        modelFamilyFlavorLabel(families[0], flavor)
      )
    ).toEqual(["Luna", "Terra"])
  })

  it("orders tiers by rank, base before stacked variants, and labels sizes", () => {
    const families = groupIntoFamilies([
      indexed("openai/gpt-6-astra-pro", {
        familyKey: "openai/gpt-6",
        familyLabel: "GPT-6",
        canonicalId: "openai/gpt-6-astra-pro",
        tierLabel: "Astra",
        tierRank: 4,
        variants: ["pro"],
      }),
      indexed("openai/gpt-6-astra", {
        familyKey: "openai/gpt-6",
        familyLabel: "GPT-6",
        canonicalId: "openai/gpt-6-astra",
        tierLabel: "Astra",
        tierRank: 4,
      }),
      indexed("openai/gpt-6-luna", {
        familyKey: "openai/gpt-6",
        familyLabel: "GPT-6",
        canonicalId: "openai/gpt-6-luna",
        tierLabel: "Luna",
        tierRank: 1,
      }),
      indexed("qwen/qwen3.6-35b-a3b", {
        familyKey: "qwen/qwen-3.6",
        familyLabel: "Qwen3.6",
        canonicalId: "qwen/qwen3.6-35b-a3b",
        size: "35b-a3b",
      }),
    ])
    const gpt6 = families.find((family) => family.key === "openai/gpt-6")!
    expect(
      gpt6.flavors.map((flavor) => modelFamilyFlavorLabel(gpt6, flavor))
    ).toEqual(["Luna", "Astra", "Astra Pro"])
    const qwen = families.find((family) => family.key === "qwen/qwen-3.6")!
    expect(modelFamilyFlavorLabel(qwen, qwen.flavors[0])).toBe("35B-A3B")
  })

  it("orders tiers cheapest first, with unpriced rows after the priced ones", () => {
    // Live GPT-5.6 prices ($/M in + out): Luna 0.115/0.69, Sol 1.15/5.75,
    // Terra 1.15/6.9. The pills used to read Terra · Sol · Luna because the
    // ladder came first; cheapest-first is Luna · Sol · Terra.
    const tier = (
      name: string,
      tierLabel: string,
      tierRank: number,
      input: number,
      output: number
    ) =>
      indexed(
        `openai/gpt-5.6-${name}`,
        {
          familyKey: "openai/gpt-5.6",
          familyLabel: "GPT-5.6",
          canonicalId: `openai/gpt-5.6-${name}`,
          tierLabel,
          tierRank,
        },
        {
          costPerMillionInputTokens: input,
          costPerMillionOutputTokens: output,
        }
      )
    const family = groupIntoFamilies([
      tier("terra", "Terra", 2, 1.15, 6.9),
      tier("luna", "Luna", 1, 0.115, 0.69),
      tier("sol", "Sol", 3, 1.15, 5.75),
    ])[0]
    expect(
      family.flavors.map((flavor) => modelFamilyFlavorLabel(family, flavor))
    ).toEqual(["Luna", "Sol", "Terra"])

    // A catalog row with no price on file is unpriced, not free: it must not
    // jump ahead of the model that really is the cheap one.
    const unpriced = groupIntoFamilies([
      tier("terra", "Terra", 2, 0, 0),
      tier("luna", "Luna", 1, 0.115, 0.69),
      tier("sol", "Sol", 3, 0, 0),
    ])[0]
    expect(
      unpriced.flavors.map((flavor) => modelFamilyFlavorLabel(unpriced, flavor))
    ).toEqual(["Luna", "Terra", "Sol"])

    // A catalog that marks a model genuinely free still sorts it first.
    const free = groupIntoFamilies([
      tier("terra", "Terra", 2, 1.15, 6.9),
      indexed(
        "openai/gpt-5.6-luna:free",
        {
          familyKey: "openai/gpt-5.6",
          familyLabel: "GPT-5.6",
          canonicalId: "openai/gpt-5.6-luna",
          tierLabel: "Luna",
          tierRank: 1,
        },
        {
          costPerMillionInputTokens: 0,
          costPerMillionOutputTokens: 0,
          hasCatalogPricing: true,
        }
      ),
    ])[0]
    expect(
      free.flavors.map((flavor) => modelFamilyFlavorLabel(free, flavor))
    ).toEqual(["Luna", "Terra"])
  })

  it("folds dated snapshots into the base model unless the search matches", () => {
    const base = indexed("openai/gpt-5.5-pro", {
      familyKey: "openai/gpt-5.5",
      familyLabel: "GPT-5.5",
      canonicalId: "openai/gpt-5.5-pro",
      tierLabel: "Pro",
    })
    const snapshot = indexed("openai/gpt-5.5-pro-2026-04-23", {
      familyKey: "openai/gpt-5.5",
      familyLabel: "GPT-5.5",
      canonicalId: "openai/gpt-5.5-pro",
      tierLabel: "Pro",
      snapshot: "2026-04-23",
    })
    const folded = groupIntoFamilies([snapshot, base])
    expect(folded[0].flavors).toEqual([base])
    expect(folded[0].aliases?.[base.name]).toEqual([base, snapshot])

    const matched = groupIntoFamilies([snapshot, base], { search: "2026-04" })
    expect(matched[0].flavors).toEqual([snapshot])
    expect(modelFamilyFlavorLabel(matched[0], snapshot)).toBe(
      "Pro (2026-04-23)"
    )
  })

  it("sorts families newest first and falls back to the generation", () => {
    const families = groupIntoFamiliesNewestFirst([
      indexed("openai/gpt-5.5", {
        familyKey: "openai/gpt-5.5",
        familyLabel: "GPT-5.5",
        canonicalId: "openai/gpt-5.5",
        generation: "5.5",
      }),
      indexed("openai/gpt-6-astra", {
        familyKey: "openai/gpt-6",
        familyLabel: "GPT-6",
        canonicalId: "openai/gpt-6-astra",
        generation: "6",
      }),
      model("Legacy Model", { releaseTimestamp: 50 }),
    ])
    expect(families.map((family) => family.name)).toEqual([
      "Legacy Model",
      "GPT-6",
      "GPT-5.5",
    ])
  })
})

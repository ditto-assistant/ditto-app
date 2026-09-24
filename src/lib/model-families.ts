import { LLMModel } from "@/api/services"

export interface ModelFamily {
  /** Display name, e.g. "GPT 5.4", "Gemini 3.1" */
  name: string
  /** Lowercase provider id, e.g. "openai" */
  provider: string
  /** Flavors sorted lightest→heaviest (by tier then intelligence) */
  flavors: LLMModel[]
  /** Automatically inferred labels for catalog models in this family. */
  inferredFlavorLabels?: Record<string, string>
  /** Provider aliases folded into each canonical flavor. */
  aliases?: Record<string, LLMModel[]>
}

export interface ModelFamilyProLayout {
  /** The primary choices shown as variant pills. */
  baseFlavors: LLMModel[]
  /** The Pro counterpart for each primary choice, keyed by model name. */
  proFlavorByBaseName: ReadonlyMap<string, LLMModel>
  /** The primary choice for each Pro model, keyed by model name. */
  baseFlavorByProName: ReadonlyMap<string, LLMModel>
}

/**
 * Groups models by `modelFamilyDisplayName`, then detects versioned catalog
 * models with a shared name stem (for example, "GPT-5.6 Terra" and
 * "GPT-5.6 Luna"). Explicitly curated families always take precedence.
 */
export function groupIntoFamilies(models: LLMModel[]): ModelFamily[] {
  const explicitGroups = new Map<
    string,
    { firstIndex: number; models: LLMModel[] }
  >()

  models.forEach((model, index) => {
    const key =
      model.index?.familyKey ||
      model.modelFamilyDisplayName ||
      model.displayName
    const group = explicitGroups.get(key)
    if (group) {
      group.models.push(model)
    } else {
      explicitGroups.set(key, { firstIndex: index, models: [model] })
    }
  })

  const families: Array<ModelFamily & { firstIndex: number }> = []
  const inferenceBuckets = new Map<
    string,
    {
      firstIndex: number
      familyName: string
      models: LLMModel[]
      labels: Record<string, string>
    }
  >()

  for (const [name, group] of explicitGroups) {
    if (group.models.some((model) => model.index)) {
      families.push({
        ...createFamily(name, group.models),
        firstIndex: group.firstIndex,
      })
      continue
    }
    if (group.models.length > 1) {
      const openAIFamily = inferOpenAIVersionedFamily(name)
      const canExtendOpenAIFamily =
        openAIFamily?.flavorLabel === "Base" &&
        group.models.every((model) => model.provider.toLowerCase() === "openai")
      if (openAIFamily && canExtendOpenAIFamily) {
        const firstModel = group.models[0]
        const source = firstModel.catalogProvider || firstModel.characterClass
        const bucketKey = [
          source.toLowerCase(),
          firstModel.provider.toLowerCase(),
          normalizeFamilyName(openAIFamily.familyName),
        ].join("\u0000")
        const labels = Object.fromEntries(
          group.models.map((model) => [
            model.name,
            inferOpenAIVersionedFamily(model.displayName)?.flavorLabel ||
              model.modelFlavor ||
              model.displayName,
          ])
        )
        const existingBucket = inferenceBuckets.get(bucketKey)
        if (existingBucket) {
          existingBucket.firstIndex = Math.min(
            existingBucket.firstIndex,
            group.firstIndex
          )
          existingBucket.models.push(...group.models)
          Object.assign(existingBucket.labels, labels)
        } else {
          inferenceBuckets.set(bucketKey, {
            firstIndex: group.firstIndex,
            familyName: openAIFamily.familyName,
            models: [...group.models],
            labels,
          })
        }
        continue
      }

      families.push({
        ...createFamily(name, group.models),
        firstIndex: group.firstIndex,
      })
      continue
    }

    const model = group.models[0]
    const inferred = inferVersionedFamily(model.displayName)
    if (!inferred) {
      families.push({
        ...createFamily(name, group.models),
        firstIndex: group.firstIndex,
      })
      continue
    }

    // Routing sources remain separate even when they expose the same model.
    // This keeps the picker from presenting OpenRouter and direct-provider
    // entries as interchangeable flavors.
    const source = model.catalogProvider || model.characterClass
    const bucketKey = [
      source.toLowerCase(),
      model.provider.toLowerCase(),
      normalizeFamilyName(inferred.familyName),
    ].join("\u0000")
    const bucket = inferenceBuckets.get(bucketKey)
    if (bucket) {
      bucket.models.push(model)
      bucket.labels[model.name] = inferred.flavorLabel
    } else {
      inferenceBuckets.set(bucketKey, {
        firstIndex: group.firstIndex,
        familyName: inferred.familyName,
        models: [model],
        labels: { [model.name]: inferred.flavorLabel },
      })
    }
  }

  for (const bucket of inferenceBuckets.values()) {
    const distinctNames = new Set(
      bucket.models.map((model) => normalizeFamilyName(model.displayName))
    )
    if (bucket.models.length > 1 && distinctNames.size > 1) {
      families.push({
        ...createFamily(bucket.familyName, bucket.models, bucket.labels),
        firstIndex: bucket.firstIndex,
      })
      continue
    }

    for (const model of bucket.models) {
      families.push({
        ...createFamily(model.modelFamilyDisplayName || model.displayName, [
          model,
        ]),
        firstIndex: models.indexOf(model),
      })
    }
  }

  return families
    .sort((a, b) => a.firstIndex - b.firstIndex)
    .map(({ firstIndex: _, ...family }) => family)
}

/** Groups models and orders the newest family release first. */
export function groupIntoFamiliesNewestFirst(
  models: LLMModel[]
): ModelFamily[] {
  return groupIntoFamilies(models).sort((a, b) => {
    const aTimestamp = Math.max(
      ...a.flavors.map((flavor) => flavor.releaseTimestamp ?? 0)
    )
    const bTimestamp = Math.max(
      ...b.flavors.map((flavor) => flavor.releaseTimestamp ?? 0)
    )
    return bTimestamp - aTimestamp
  })
}

/**
 * Expands a partial model list to include every sibling in each model's
 * family. This keeps curated sections such as In use and Favorites from
 * splitting one family across multiple rows.
 */
export function expandModelsToFamilies(
  models: LLMModel[],
  families: ModelFamily[]
): LLMModel[] {
  const familyByModelName = new Map<string, ModelFamily>()
  for (const family of families) {
    for (const flavor of family.flavors) {
      familyByModelName.set(flavor.name, family)
    }
  }

  const expanded: LLMModel[] = []
  const includedModelNames = new Set<string>()
  for (const model of models) {
    const familyModels = familyByModelName.get(model.name)?.flavors ?? [model]
    for (const familyModel of familyModels) {
      if (includedModelNames.has(familyModel.name)) continue
      includedModelNames.add(familyModel.name)
      expanded.push(familyModel)
    }
  }
  return expanded
}

/** Returns the concise variant label shown inside a grouped family. */
export function modelFamilyFlavorLabel(
  family: ModelFamily,
  model: LLMModel
): string {
  return (
    family.inferredFlavorLabels?.[model.name] ||
    model.modelFlavor ||
    model.displayName
  )
}

export function modelFamilyFlavorAliases(
  family: ModelFamily,
  flavor: LLMModel
): readonly LLMModel[] {
  return family.aliases?.[flavor.name] ?? [flavor]
}

export function modelFamilyFlavorMatches(
  family: ModelFamily,
  flavor: LLMModel,
  name: string | undefined
): boolean {
  return (
    !!name &&
    modelFamilyFlavorAliases(family, flavor).some(
      (alias) => alias.name === name || alias.openrouterName === name
    )
  )
}

/**
 * Detects families where Pro is a complete secondary axis rather than a
 * standalone variant. For example, Sol/Sol Pro, Terra/Terra Pro, and
 * Luna/Luna Pro become three primary choices plus one Pro toggle.
 *
 * Partial pairings intentionally stay as ordinary pills so the toggle never
 * promises a Pro counterpart that does not exist for the selected variant.
 */
export function getModelFamilyProLayout(
  family: ModelFamily
): ModelFamilyProLayout | null {
  const labeledFlavors = family.flavors.map((flavor) => ({
    flavor,
    label: modelFamilyFlavorLabel(family, flavor).trim(),
  }))
  const baseFlavors = labeledFlavors.filter(
    ({ label }) => !/\s+pro$/i.test(label)
  )

  // A Pro toggle only clarifies the UI when Pro repeats across multiple base
  // choices. Single Base/Pro families remain conventional variant pills.
  if (
    baseFlavors.length < 2 ||
    family.flavors.length !== baseFlavors.length * 2
  ) {
    return null
  }

  const flavorByLabel = new Map(
    labeledFlavors.map(({ flavor, label }) => [
      normalizeFamilyName(label),
      flavor,
    ])
  )
  if (flavorByLabel.size !== family.flavors.length) return null

  const proFlavorByBaseName = new Map<string, LLMModel>()
  const baseFlavorByProName = new Map<string, LLMModel>()
  for (const { flavor: baseFlavor, label } of baseFlavors) {
    const proFlavor = flavorByLabel.get(normalizeFamilyName(`${label} Pro`))
    if (!proFlavor) return null
    proFlavorByBaseName.set(baseFlavor.name, proFlavor)
    baseFlavorByProName.set(proFlavor.name, baseFlavor)
  }

  return {
    baseFlavors: baseFlavors
      .map(({ flavor }) => flavor)
      .sort(compareModelPrice),
    proFlavorByBaseName,
    baseFlavorByProName,
  }
}

/** Models eligible for the default family selection. */
export function modelFamilyDefaultFlavors(family: ModelFamily): LLMModel[] {
  return getModelFamilyProLayout(family)?.baseFlavors || family.flavors
}

/** Returns the primary variant represented by a base or Pro model. */
export function modelFamilyBaseFlavor(
  layout: ModelFamilyProLayout,
  flavor: LLMModel
): LLMModel {
  return layout.baseFlavorByProName.get(flavor.name) || flavor
}

/** Resolves a primary variant to its base or Pro model. */
export function modelFamilyFlavorForProMode(
  layout: ModelFamilyProLayout,
  flavor: LLMModel,
  proEnabled: boolean
): LLMModel {
  const baseFlavor = modelFamilyBaseFlavor(layout, flavor)
  return proEnabled
    ? layout.proFlavorByBaseName.get(baseFlavor.name) || baseFlavor
    : baseFlavor
}

function createFamily(
  name: string,
  flavors: LLMModel[],
  inferredFlavorLabels?: Record<string, string>
): ModelFamily {
  const indexed = flavors.filter((model) => model.index)
  const modelsByCanonical = flavors.reduce((groups, model) => {
    const key = model.index?.canonicalId || model.name
    const group = groups.get(key)
    if (group) group.push(model)
    else groups.set(key, [model])
    return groups
  }, new Map<string, LLMModel[]>())
  const representatives = indexed.length
    ? Array.from(modelsByCanonical.values(), (models) =>
        models.reduce((current, model) =>
          model.catalogProvider === "openrouter" &&
          current.catalogProvider !== "openrouter"
            ? model
            : current
        )
      )
    : flavors
  const indexLabels = indexed.length
    ? Object.fromEntries(
        representatives.map((model) => [
          model.name,
          [
            model.index?.tierLabel,
            model.index?.size?.toUpperCase(),
            ...(model.index?.variants ?? []).map(titleCase),
          ]
            .filter(Boolean)
            .join(" ") || "Base",
        ])
      )
    : undefined
  const labels = indexLabels ?? inferredFlavorLabels
  const sortedFlavors = [...representatives].sort((a, b) => {
    const rankOrder = (a.index?.tierRank ?? 0) - (b.index?.tierRank ?? 0)
    if (rankOrder !== 0) return rankOrder
    if (labels) {
      const priceOrder = compareModelPrice(a, b)
      if (priceOrder !== 0) return priceOrder
      return (labels[a.name] || a.displayName).localeCompare(
        labels[b.name] || b.displayName
      )
    }
    if (a.minimumTier !== b.minimumTier) return a.minimumTier - b.minimumTier
    return a.intelligenceLevel - b.intelligenceLevel
  })
  return {
    name: flavors[0].index?.familyLabel || name,
    provider: (flavors[0].index?.vendor || flavors[0].provider).toLowerCase(),
    flavors: sortedFlavors,
    inferredFlavorLabels: labels,
    aliases: indexed.length
      ? Object.fromEntries(
          representatives.map((model) => [
            model.name,
            modelsByCanonical.get(model.index?.canonicalId || model.name) ?? [
              model,
            ],
          ])
        )
      : undefined,
  }
}

function titleCase(value: string) {
  return value
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ")
}

function inferVersionedFamily(displayName: string) {
  const openAI = inferOpenAIVersionedFamily(displayName)
  if (openAI) return openAI

  const tokens = displayName.trim().split(/\s+/).filter(Boolean)
  let versionIndex = tokens.findIndex((token) => /\d/.test(token))
  if (versionIndex === -1) return null

  // A leading numeric brand (for example, 360Zhinao) is not itself a useful
  // version boundary. Include the next numeric token when one is present.
  if (
    versionIndex === 0 &&
    /^\d/.test(tokens[0]) &&
    tokens[1] &&
    /\d/.test(tokens[1])
  ) {
    versionIndex = 1
  }

  const familyName = tokens.slice(0, versionIndex + 1).join(" ")
  const flavorLabel = tokens.slice(versionIndex + 1).join(" ") || "Base"
  return { familyName, flavorLabel }
}

function inferOpenAIVersionedFamily(displayName: string) {
  const match = displayName
    .trim()
    .match(
      /^((?:chatgpt|gpt)[-\s]?\d+(?:\.\d+)?[a-z]?|o\d+(?:\.\d+)?)(?:[-\s]+(.+))?$/i
    )
  if (!match) return null

  const familyName = match[1].replace(/^((?:chatgpt|gpt))[-\s]?(\d)/i, "$1-$2")
  const rawFlavor = match[2]?.trim()
  const flavorLabel = rawFlavor ? formatOpenAIFlavor(rawFlavor) : "Base"
  return { familyName, flavorLabel }
}

function formatOpenAIFlavor(value: string) {
  if (/^\(?\d{4}-\d{2}-\d{2}\)?$/.test(value)) return value
  return value
    .replaceAll(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .map((word) => word.replace(/^[a-z]/, (letter) => letter.toUpperCase()))
    .join(" ")
}

function normalizeFamilyName(value: string) {
  return value.trim().replace(/\s+/g, " ").toLowerCase()
}

/** Output cost threshold ($/M tokens) above which a flavor is considered expensive */
const EXPENSIVE_OUTPUT_COST_THRESHOLD = 50

/**
 * Picks the most capable flavor the user can access, skipping expensive models.
 * Falls back to the cheapest flavor if nothing is accessible.
 */
export function getBestFlavor(family: ModelFamily, userTier: number): LLMModel {
  const defaultFlavors = modelFamilyDefaultFlavors(family)
  const accessible = defaultFlavors.filter((f) => f.minimumTier <= userTier)
  if (accessible.length === 0) return defaultFlavors[0]

  // Prefer the best non-expensive accessible flavor
  const affordable = accessible.filter(
    (f) => f.costPerMillionOutputTokens < EXPENSIVE_OUTPUT_COST_THRESHOLD
  )
  if (affordable.length > 0) return affordable[affordable.length - 1]

  // All accessible flavors are expensive — return the cheapest accessible
  return accessible[0]
}

function compareModelPrice(a: LLMModel, b: LLMModel) {
  const totalPriceA = a.costPerMillionInputTokens + a.costPerMillionOutputTokens
  const totalPriceB = b.costPerMillionInputTokens + b.costPerMillionOutputTokens
  if (totalPriceA !== totalPriceB) return totalPriceA - totalPriceB
  if (a.costPerMillionOutputTokens !== b.costPerMillionOutputTokens) {
    return a.costPerMillionOutputTokens - b.costPerMillionOutputTokens
  }
  if (a.costPerMillionInputTokens !== b.costPerMillionInputTokens) {
    return a.costPerMillionInputTokens - b.costPerMillionInputTokens
  }
  return 0
}

/**
 * Estimates the cost of a single prompt for a given model,
 * using median token counts from the prompt-stats endpoint.
 */
export function estimateCostPerPrompt(
  model: LLMModel,
  medianInputTokens: number,
  medianOutputTokens: number
): number {
  return (
    (medianInputTokens * model.costPerMillionInputTokens) / 1_000_000 +
    (medianOutputTokens * model.costPerMillionOutputTokens) / 1_000_000
  )
}

/**
 * Formats a cost-per-prompt value as a short, human-readable string.
 */
export function formatCostPerPrompt(cost: number): string {
  if (cost === 0) return "Free"
  if (cost < 0.001) return "<$0.001"
  if (cost < 0.01) return `~$${cost.toFixed(4)}`
  if (cost < 1) return `~$${cost.toFixed(3)}`
  return `~$${cost.toFixed(2)}`
}

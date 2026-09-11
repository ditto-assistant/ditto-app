import type { ModelIndexEntry } from "@/api/schemas/model"
import { LLMModel } from "@/api/services"

export interface ModelFamily {
  /** Display name, e.g. "GPT-5.6", "Gemini 3.1" */
  name: string
  /**
   * Lowercase model maker (`index.vendor`, e.g. "openai") for indexed
   * families; the catalog provider for legacy-grouped ones.
   */
  provider: string
  /**
   * One representative model per canonical id, sorted lightest→heaviest
   * (`tierRank`, then base before variants; legacy: tier then intelligence).
   */
  flavors: LLMModel[]
  /** Variant/tier labels for the flavors, keyed by model name. */
  inferredFlavorLabels?: Record<string, string>
  /** Stable identity: `index.familyKey` when indexed, else `provider:name`. */
  key: string
  /** Product line from the model index ("GPT", "Claude"); undefined for legacy groups. */
  line?: string
  generation?: string
  /**
   * Every catalog row folded into a representative flavor (the same model on
   * other inference providers, dated snapshots), keyed by the representative's
   * `name`. The representative itself is the first entry.
   */
  aliases?: Record<string, LLMModel[]>
  /** Newest `releaseTimestamp` across every row in the family (0 if unknown). */
  latestRelease: number
}

export interface GroupFamiliesOptions {
  /**
   * Lowercased search text. A dated snapshot is normally folded into its base
   * model; when the search text matches the date it becomes the row instead.
   */
  search?: string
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
 * Groups catalog rows into picker families. Rows carrying a backend `index`
 * (CONTRACT R2.1) are folded by `canonicalId` (one flavor per model, merging
 * inference providers and dated snapshots) and grouped by `familyKey`. Rows
 * without an index fall back to the legacy name heuristics below. Families
 * keep their first-appearance order.
 */
export function groupIntoFamilies(
  models: LLMModel[],
  options: GroupFamiliesOptions = {}
): ModelFamily[] {
  const position = new Map<LLMModel, number>()
  models.forEach((model, index) => position.set(model, index))
  const indexed = models.filter((model) => model.index)
  const legacy = models.filter((model) => !model.index)
  const firstIndex = (family: ModelFamily) =>
    Math.min(
      ...family.flavors.flatMap((flavor) =>
        (family.aliases?.[flavor.name] ?? [flavor]).map(
          (row) => position.get(row) ?? Number.MAX_SAFE_INTEGER
        )
      )
    )
  return [
    ...groupIndexedFamilies(indexed, options.search ?? ""),
    ...groupLegacyFamilies(legacy),
  ]
    .map((family) => ({ family, firstIndex: firstIndex(family) }))
    .sort((a, b) => a.firstIndex - b.firstIndex)
    .map(({ family }) => family)
}

/**
 * Composes the pill label for an indexed model: tier, size, then variants.
 * The snapshot date is appended only when the search text matched it (a
 * dated row that is the sole entry for its model reads like the base model).
 */
function indexFlavorLabel(index: ModelIndexEntry, search = ""): string {
  const parts = [index.tierLabel]
  if (index.size) parts.push(index.size.toUpperCase())
  parts.push(...index.variants.map(titleCase))
  if (search && index.snapshot && index.snapshot.includes(search)) {
    parts.push(`(${index.snapshot})`)
  }
  return parts.filter(Boolean).join(" ") || "Base"
}

function titleCase(value: string) {
  return value
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ")
}

/**
 * Total $/M the catalog charges for a model, or null when it has no price on
 * file. A row priced 0 + 0 is *unpriced*, not free: the vendor catalogs merged
 * into the picker's list (OpenAI, Anthropic, Google AI — see
 * `useAllServices`/`provider-models.ts`) publish no prices at all and arrive as
 * `hasCatalogPricing: false` with zeros. Ordering those as $0 is what pushed
 * the unpriced heavyweights ahead of the genuinely cheap tier in the variant
 * pills (GPT-5.6 read Terra · Sol · Luna). `hasCatalogPricing` decides it
 * outright wherever a catalog sets it, which is also how a real $0 free model
 * keeps its place at the front.
 */
export function modelPriceTotal(model: LLMModel): number | null {
  const total =
    model.costPerMillionInputTokens + model.costPerMillionOutputTokens
  if (model.hasCatalogPricing !== undefined) {
    return model.hasCatalogPricing ? total : null
  }
  return total > 0 ? total : null
}

/**
 * Cheapest first, which is the order every list of models inside a family is
 * shown in. Unpriced rows sort after every priced one (we cannot claim they
 * are cheap) and fall back to the vendor's own tier ladder among themselves.
 */
export function compareModelsCheapestFirst(a: LLMModel, b: LLMModel) {
  const priceA = modelPriceTotal(a)
  const priceB = modelPriceTotal(b)
  if (priceA !== null && priceB !== null && priceA !== priceB) {
    return priceA - priceB
  }
  if ((priceA === null) !== (priceB === null)) return priceA === null ? 1 : -1
  const rankA = a.index?.tierRank ?? 0
  const rankB = b.index?.tierRank ?? 0
  if (rankA !== rankB) return rankA - rankB
  if (a.costPerMillionOutputTokens !== b.costPerMillionOutputTokens) {
    return a.costPerMillionOutputTokens - b.costPerMillionOutputTokens
  }
  return 0
}

function compareIndexedFlavors(a: LLMModel, b: LLMModel) {
  const ai = a.index!
  const bi = b.index!
  // Price leads (CONTRACT R2.2: cheapest → most expensive); the ladder only
  // breaks ties, so a family reads the same way whether or not the catalog
  // priced every tier.
  const byPrice = compareModelsCheapestFirst(a, b)
  if (byPrice !== 0) return byPrice
  if (ai.variants.length !== bi.variants.length) {
    return ai.variants.length - bi.variants.length
  }
  if (ai.size !== bi.size) return ai.size.localeCompare(bi.size)
  return indexFlavorLabel(ai).localeCompare(indexFlavorLabel(bi))
}

/**
 * Picks the row that stands for a canonical model: the non-snapshot row with
 * an OpenRouter-style slug when present (what `policy.model` should hold),
 * otherwise the first catalog row. A dated snapshot only wins when the search
 * text matches its date.
 */
function pickRepresentative(rows: LLMModel[], search: string): LLMModel {
  if (search) {
    const dated = rows.find(
      (row) => row.index?.snapshot && row.index.snapshot.includes(search)
    )
    if (dated) return dated
  }
  const base = rows.filter((row) => !row.index?.snapshot)
  const candidates = base.length > 0 ? base : rows
  return (
    candidates.find((row) => row.name === row.index?.canonicalId) ??
    candidates.find((row) => row.catalogProvider === "openrouter") ??
    candidates.find((row) => !!row.openrouterName) ??
    candidates[0]
  )
}

function groupIndexedFamilies(
  models: LLMModel[],
  search: string
): ModelFamily[] {
  const byCanonical = new Map<string, LLMModel[]>()
  for (const model of models) {
    const canonicalId = model.index!.canonicalId
    const rows = byCanonical.get(canonicalId)
    if (rows) rows.push(model)
    else byCanonical.set(canonicalId, [model])
  }

  const byFamily = new Map<
    string,
    { representatives: LLMModel[]; aliases: Record<string, LLMModel[]> }
  >()
  for (const rows of byCanonical.values()) {
    const representative = pickRepresentative(rows, search)
    const familyKey = representative.index!.familyKey
    const family = byFamily.get(familyKey) ?? {
      representatives: [],
      aliases: {},
    }
    byFamily.set(familyKey, family)
    family.representatives.push(representative)
    family.aliases[representative.name] = [
      representative,
      ...rows.filter((row) => row !== representative),
    ]
  }

  return Array.from(byFamily, ([key, { representatives, aliases }]) => {
    const first = representatives[0].index!
    const flavors = [...representatives].sort(compareIndexedFlavors)
    const inferredFlavorLabels = Object.fromEntries(
      flavors.map((flavor) => [
        flavor.name,
        indexFlavorLabel(flavor.index!, search),
      ])
    )
    const latestRelease = Math.max(
      0,
      ...Object.values(aliases)
        .flat()
        .map((row) => row.releaseTimestamp ?? 0)
    )
    return {
      name: first.familyLabel,
      provider: first.vendor.toLowerCase(),
      flavors,
      inferredFlavorLabels,
      key,
      line: first.line,
      generation: first.generation,
      aliases,
      latestRelease,
    }
  })
}

/**
 * Groups models by `modelFamilyDisplayName`, then detects versioned catalog
 * models with a shared name stem (for example, "GPT-5.6 Terra" and
 * "GPT-5.6 Luna"). Explicitly curated families always take precedence.
 */
function groupLegacyFamilies(models: LLMModel[]): ModelFamily[] {
  const explicitGroups = new Map<
    string,
    { firstIndex: number; models: LLMModel[] }
  >()

  models.forEach((model, index) => {
    const key = model.modelFamilyDisplayName || model.displayName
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
  models: LLMModel[],
  options: GroupFamiliesOptions = {}
): ModelFamily[] {
  return groupIntoFamilies(models, options).sort(compareFamiliesNewestFirst)
}

/**
 * Newest release first; families without a known release date fall back to
 * their generation number (GPT-6 before GPT-5.6) so an index-only catalog
 * still reads newest-first.
 */
export function compareFamiliesNewestFirst(a: ModelFamily, b: ModelFamily) {
  if (a.latestRelease !== b.latestRelease) {
    return b.latestRelease - a.latestRelease
  }
  return generationNumber(b.generation) - generationNumber(a.generation)
}

function generationNumber(generation: string | undefined): number {
  if (!generation) return 0
  const match = /\d+(?:\.\d+)?/.exec(generation)
  return match ? Number.parseFloat(match[0]) : 0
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
      for (const row of family.aliases?.[flavor.name] ?? []) {
        familyByModelName.set(row.name, family)
      }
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
      .sort(compareModelsCheapestFirst),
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
  const sortedFlavors = [...flavors].sort((a, b) => {
    const priceOrder = compareModelsCheapestFirst(a, b)
    if (priceOrder !== 0) return priceOrder
    if (inferredFlavorLabels) {
      return (inferredFlavorLabels[a.name] || a.displayName).localeCompare(
        inferredFlavorLabels[b.name] || b.displayName
      )
    }
    if (a.minimumTier !== b.minimumTier) return a.minimumTier - b.minimumTier
    return a.intelligenceLevel - b.intelligenceLevel
  })
  const provider = flavors[0].provider.toLowerCase()
  return {
    name,
    provider,
    flavors: sortedFlavors,
    inferredFlavorLabels,
    key: `${provider}:${name}`,
    latestRelease: Math.max(
      0,
      ...flavors.map((flavor) => flavor.releaseTimestamp ?? 0)
    ),
  }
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

  // Prefer the most capable non-expensive accessible flavor
  const affordable = accessible.filter(
    (f) => f.costPerMillionOutputTokens < EXPENSIVE_OUTPUT_COST_THRESHOLD
  )
  if (affordable.length > 0) return mostCapableFlavor(affordable)

  // All accessible flavors are expensive — return the cheapest accessible
  return accessible[0]
}

/**
 * The heaviest flavor of a set. Lists are ordered cheapest-first, but an
 * unpriced row sorts last there, so "the last one" is not the capable one —
 * rank by the vendor's ladder and use price only to break its ties.
 */
export function mostCapableFlavor(flavors: LLMModel[]): LLMModel {
  return flavors.reduce((best, flavor) => {
    const bestRank = best.index?.tierRank ?? 0
    const rank = flavor.index?.tierRank ?? 0
    if (rank !== bestRank) return rank > bestRank ? flavor : best
    const bestPrice = modelPriceTotal(best)
    const price = modelPriceTotal(flavor)
    if (price === null || bestPrice === null) return best
    return price > bestPrice ? flavor : best
  })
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

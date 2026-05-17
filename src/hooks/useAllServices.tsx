import { Accessor, createMemo, createSignal } from "solid-js"
import type { OpenRouterModelFilterOption } from "@/api/openRouterModels"
import { LLMModel } from "@/api/services"
import { openRouterModelToLLMModel } from "@/lib/openrouter-models"
import { useOpenRouterModelsInfinite } from "./useOpenRouterModels"
import { usePromptModelsInfinite } from "./useModelsV4"

/**
 * Interface for filter values
 */
export interface FilterValues {
  search: string
  speed: string | null
  pricing: string | null
  imageSupport: boolean
  audioSupport: boolean
  zdrOnly: boolean
  minContextLength: string | null
  inputModality: string | null
  releaseSort: "release_desc" | "release_asc"
  vendor: string | null
  modelFamily: string | null
  capability: string | null
}

export interface ModelFilterOption {
  id: string
  label: string
  count: number
}

export interface ModelFilterOptions {
  providers: ModelFilterOption[]
  capabilities: ModelFilterOption[]
  inputModalities: ModelFilterOption[]
}

/**
 * Interface for the return type of useAllServices
 */
interface AllServicesData {
  // Original data (Accessors from createMemo)
  promptModels: Accessor<LLMModel[]>

  // Grouped data by family (Accessors from createMemo)
  groupedPromptModels: Accessor<Record<string, LLMModel[]>>

  // Filtered data (Accessors from createMemo)
  filteredPromptModels: Accessor<LLMModel[]>

  // Filter options derived from backend model metadata and local catalog rows.
  filterOptions: Accessor<ModelFilterOptions>

  // Loading states (Accessors from createMemo)
  isLoadingPromptModels: Accessor<boolean>

  // Error state and manual refetch — surfaced so the UI can recover from
  // transient fetch failures rather than displaying an empty picker.
  isErrorPromptModels: Accessor<boolean>
  refetchPromptModels: () => void
  hasNextPromptModels: Accessor<boolean>
  isFetchingNextPromptModels: Accessor<boolean>
  fetchNextPromptModels: () => void
  legacyModelsVisible: Accessor<boolean>
  showLegacyModels: () => void
  releaseWindowMonths: Accessor<number>

  // Filter handling (Signal accessors and setters)
  promptFilters: Accessor<FilterValues>
  setPromptFilters: (filters: FilterValues) => void
}

/**
 * Sorts newest OpenRouter releases first, then falls back to family version.
 */
function compareModelsByDefaultOrder<
  T extends {
    modelFamilyDisplayName?: string
    provider: string
    releaseTimestamp?: number
  },
>(a: T, b: T): number {
  const releaseA = a.releaseTimestamp ?? 0
  const releaseB = b.releaseTimestamp ?? 0
  if (releaseA !== releaseB) {
    return releaseB - releaseA
  }

  const familyA = a.modelFamilyDisplayName || a.provider
  const familyB = b.modelFamilyDisplayName || b.provider

  const versionA = extractVersionNumber(familyA)
  const versionB = extractVersionNumber(familyB)

  if (versionA === versionB) {
    return familyA.localeCompare(familyB)
  }

  return versionB - versionA
}

function extractVersionNumber(modelName: string): number {
  const matches = modelName.match(/\d+(\.\d+)?/)
  return matches ? parseFloat(matches[0]) : 0
}

/**
 * Hook that fetches loaded model pages and provides pre-processed data with
 * filtering, grouping and other data manipulations.
 */
export function useAllServices(): AllServicesData {
  const [legacyModelsVisible, setLegacyModelsVisible] = createSignal(false)
  const [promptFilters, setPromptFilters] = createSignal<FilterValues>({
    search: "",
    speed: null,
    pricing: null,
    imageSupport: false,
    audioSupport: false,
    zdrOnly: false,
    minContextLength: null,
    inputModality: null,
    releaseSort: "release_desc",
    vendor: null,
    modelFamily: null,
    capability: null,
  })
  const modelsQuery = usePromptModelsInfinite(50, legacyModelsVisible)
  const openRouterModelsQuery = useOpenRouterModelsInfinite(
    50,
    legacyModelsVisible,
    promptFilters
  )
  // Only true while genuinely fetching — `!data` would stay true after a
  // failed fetch and trap the UI in a perpetual spinner.
  const isLoadingPromptModels = createMemo(
    () => modelsQuery.isLoading || openRouterModelsQuery.isLoading
  )

  const isErrorPromptModels = createMemo(
    () => modelsQuery.isError && !modelsQuery.data
  )

  const refetchPromptModels = () => {
    modelsQuery.refetch()
    openRouterModelsQuery.refetch()
  }

  const hasNextPromptModels = createMemo(
    () => !!modelsQuery.hasNextPage || !!openRouterModelsQuery.hasNextPage
  )

  const isFetchingNextPromptModels = createMemo(
    () =>
      modelsQuery.isFetchingNextPage || openRouterModelsQuery.isFetchingNextPage
  )

  const fetchNextPromptModels = () => {
    if (modelsQuery.hasNextPage) void modelsQuery.fetchNextPage()
    if (openRouterModelsQuery.hasNextPage) {
      void openRouterModelsQuery.fetchNextPage()
    }
  }

  const showLegacyModels = () => {
    setLegacyModelsVisible(true)
  }

  const releaseWindowMonths = createMemo(() => {
    const catalogWindow = modelsQuery.data?.pages.find(
      (page) => page.releaseWindowMonths
    )?.releaseWindowMonths
    const openRouterWindow = openRouterModelsQuery.data?.pages.find(
      (page) => page.releaseWindowMonths
    )?.releaseWindowMonths
    return catalogWindow ?? openRouterWindow ?? 12
  })

  // Flatten all families into a flat model list
  const allPromptModels = createMemo(() => {
    const catalogModels =
      modelsQuery.isLoading || !modelsQuery.data
        ? []
        : modelsQuery.data.pages.flatMap((page) => page.items ?? [])
    const openRouterModels =
      openRouterModelsQuery.isLoading || !openRouterModelsQuery.data
        ? []
        : openRouterModelsQuery.data.pages
            .flatMap((page) => page.models)
            .map(openRouterModelToLLMModel)
    return mergePromptModels(catalogModels, openRouterModels)
  })

  // Group prompt models by family — derived from API's pre-grouped response
  const groupedPromptModels = createMemo(() => {
    const models = allPromptModels()
    if (models.length === 0) return {}

    return models.reduce<Record<string, LLMModel[]>>((acc, model) => {
      const key = model.modelFamilyDisplayName || model.provider
      if (!acc[key]) {
        acc[key] = []
      }
      acc[key].push(model)
      return acc
    }, {})
  })

  const filterOptions = createMemo<ModelFilterOptions>(() => {
    const models = allPromptModels()
    const openRouterOptions =
      openRouterModelsQuery.isLoading || !openRouterModelsQuery.data
        ? undefined
        : mergeOpenRouterFilterOptions(
            openRouterModelsQuery.data.pages.map((page) => page.filterOptions)
          )
    return {
      providers: mergeFilterOptions(
        optionsFromModels(models, (model) => ({
          id: model.provider.toLowerCase(),
          label: providerLabel(model.provider),
        })),
        openRouterOptions?.providers ?? []
      ),
      capabilities: mergeFilterOptions(
        capabilityOptionsFromModels(models),
        openRouterOptions?.flags ?? []
      ),
      inputModalities: mergeFilterOptions(
        inputModalityOptionsFromModels(models),
        openRouterOptions?.inputModalities ?? []
      ),
    }
  })

  // Filter prompt models based on active filters
  const filteredPromptModels = createMemo(() => {
    const models = allPromptModels()
    const filters = promptFilters()
    if (models.length === 0) return []

    let filtered = [...models]

    if (filters.search.trim()) {
      const needle = filters.search.trim().toLowerCase()
      filtered = filtered.filter((model) =>
        [
          model.name,
          model.openrouterName || "",
          model.displayName,
          model.description,
          model.provider,
          model.modelFamilyDisplayName,
          model.modelFlavor,
        ]
          .join(" ")
          .toLowerCase()
          .includes(needle)
      )
    }

    if (filters.pricing === "free") {
      filtered = filtered.filter((model) => {
        return (
          (model.costPerMillionInputTokens === 0 &&
            model.costPerMillionOutputTokens === 0) ||
          model.name.toLowerCase().includes("llama-4")
        )
      })
    } else if (filters.pricing === "paid" || filters.pricing === "premium") {
      filtered = filtered.filter((model) => {
        return (
          (model.costPerMillionInputTokens > 0 ||
            model.costPerMillionOutputTokens > 0) &&
          !model.name.toLowerCase().includes("llama-4")
        )
      })
    }

    if (filters.imageSupport) {
      filtered = filtered.filter((model) => model.attachableImageCount > 0)
    }

    if (filters.audioSupport) {
      filtered = filtered.filter(
        (model) => (model.attachableAudioFiles ?? 0) > 0
      )
    }

    if (filters.zdrOnly) {
      filtered = filtered.filter(
        (model) => model.zeroDataRetentionSupported === true
      )
    }

    if (filters.inputModality) {
      filtered = filtered.filter((model) =>
        modelMatchesInputModality(model, filters.inputModality || "")
      )
    }

    if (filters.minContextLength) {
      const minimum = Number.parseInt(filters.minContextLength, 10)
      if (Number.isFinite(minimum) && minimum > 0) {
        filtered = filtered.filter(
          (model) => (model.contextLength ?? 0) >= minimum
        )
      }
    }

    if (filters.capability) {
      filtered = filtered.filter((model) =>
        modelMatchesCapability(model, filters.capability || "")
      )
    }

    if (filters.vendor) {
      filtered = filtered.filter(
        (model) => model.provider.toLowerCase() === filters.vendor
      )
    }

    if (filters.modelFamily) {
      filtered = filtered.filter(
        (model) =>
          (model.modelFamilyDisplayName || model.provider) ===
          filters.modelFamily
      )
    }

    if (filters.speed) {
      const speedMap: Record<string, number[]> = {
        slow: [1, 2],
        medium: [3],
        fast: [4],
        insane: [5, 6, 7, 8, 9, 10],
      }

      filtered = filtered.filter((model) => {
        if (!filters.speed) return true
        return speedMap[filters.speed]?.includes(model.speedLevel) || false
      })
    }

    filtered.sort((a, b) => {
      const sort = filters.releaseSort
      if (sort === "release_asc") {
        const releaseA = a.releaseTimestamp ?? 0
        const releaseB = b.releaseTimestamp ?? 0
        if (releaseA !== releaseB) return releaseA - releaseB
      }
      return compareModelsByDefaultOrder(a, b)
    })

    return filtered
  })

  return {
    promptModels: allPromptModels,
    groupedPromptModels,
    filteredPromptModels,
    filterOptions,
    isLoadingPromptModels,
    isErrorPromptModels,
    refetchPromptModels,
    hasNextPromptModels,
    isFetchingNextPromptModels,
    fetchNextPromptModels,
    legacyModelsVisible,
    showLegacyModels,
    releaseWindowMonths,
    promptFilters,
    setPromptFilters,
  }
}

function mergePromptModels(
  catalogModels: LLMModel[],
  openRouterModels: LLMModel[]
) {
  const openRouterById = new Map<string, LLMModel>()
  for (const model of openRouterModels) {
    openRouterById.set(model.openrouterName || model.name, model)
  }

  const existing = new Set<string>()
  const enrichedCatalogModels = catalogModels.map((model) => {
    const openRouterModel = model.openrouterName
      ? openRouterById.get(model.openrouterName)
      : undefined
    const enrichedModel = openRouterModel
      ? {
          ...model,
          recommended: openRouterModel.recommended,
          releaseTimestamp: openRouterModel.releaseTimestamp,
          contextLength: openRouterModel.contextLength,
          attachableImageCount: openRouterModel.attachableImageCount,
          attachableAudioFiles: openRouterModel.attachableAudioFiles,
          zeroDataRetentionSupported:
            openRouterModel.zeroDataRetentionSupported ??
            model.zeroDataRetentionSupported,
        }
      : model

    existing.add(enrichedModel.name)
    if (enrichedModel.openrouterName) existing.add(enrichedModel.openrouterName)
    return enrichedModel
  })

  const customModels = openRouterModels.filter((model) => {
    const openRouterName = model.openrouterName || model.name
    return !existing.has(model.name) && !existing.has(openRouterName)
  })

  return [...enrichedCatalogModels, ...customModels]
}

function optionsFromModels(
  models: LLMModel[],
  getOption: (model: LLMModel) => { id: string; label: string } | null
): ModelFilterOption[] {
  const counts = new Map<string, ModelFilterOption>()
  for (const model of models) {
    const option = getOption(model)
    if (!option || !option.id) continue
    const existing = counts.get(option.id)
    if (existing) {
      existing.count += 1
      continue
    }
    counts.set(option.id, { ...option, count: 1 })
  }
  return sortFilterOptions([...counts.values()])
}

function capabilityOptionsFromModels(models: LLMModel[]): ModelFilterOption[] {
  const options: ModelFilterOption[] = []
  const push = (
    id: string,
    label: string,
    predicate: (model: LLMModel) => boolean
  ) => {
    const count = models.filter(predicate).length
    if (count > 0) options.push({ id, label, count })
  }

  push("free", "Free", isFreeModel)
  push("recommended", "Ditto picks", (model) => model.recommended === true)
  push("image", "Image input", (model) => model.attachableImageCount > 0)
  push("audio", "Audio input", (model) => (model.attachableAudioFiles ?? 0) > 0)
  push("reasoning", "Reasoning", (model) => (model.maxReasoningLevel ?? 0) > 0)
  push(
    "zero_data_retention",
    "Zero data retention",
    (model) => model.zeroDataRetentionSupported === true
  )

  return options
}

function inputModalityOptionsFromModels(
  models: LLMModel[]
): ModelFilterOption[] {
  const options: ModelFilterOption[] = [
    { id: "text", label: "Text", count: models.length },
  ]
  const imageCount = models.filter(
    (model) => model.attachableImageCount > 0
  ).length
  const audioCount = models.filter(
    (model) => (model.attachableAudioFiles ?? 0) > 0
  ).length
  if (imageCount > 0)
    options.push({ id: "image", label: "Image", count: imageCount })
  if (audioCount > 0)
    options.push({ id: "audio", label: "Audio", count: audioCount })
  return options
}

function mergeFilterOptions(
  localOptions: ModelFilterOption[],
  upstreamOptions: OpenRouterModelFilterOption[]
): ModelFilterOption[] {
  const merged = new Map<string, ModelFilterOption>()
  for (const option of upstreamOptions) {
    merged.set(option.id, { ...option })
  }
  for (const option of localOptions) {
    const existing = merged.get(option.id)
    if (existing) {
      existing.count = Math.max(existing.count, option.count)
      if (!existing.label) existing.label = option.label
      continue
    }
    merged.set(option.id, { ...option })
  }
  return sortFilterOptions([...merged.values()])
}

function mergeOpenRouterFilterOptions(
  pages: {
    providers: OpenRouterModelFilterOption[]
    inputModalities: OpenRouterModelFilterOption[]
    flags: OpenRouterModelFilterOption[]
  }[]
) {
  return {
    providers: mergeUpstreamOnlyFilterOptions(
      pages.flatMap((page) => page.providers)
    ),
    inputModalities: mergeUpstreamOnlyFilterOptions(
      pages.flatMap((page) => page.inputModalities)
    ),
    flags: mergeUpstreamOnlyFilterOptions(pages.flatMap((page) => page.flags)),
  }
}

function mergeUpstreamOnlyFilterOptions(
  options: OpenRouterModelFilterOption[]
): OpenRouterModelFilterOption[] {
  const merged = new Map<string, OpenRouterModelFilterOption>()
  for (const option of options) {
    const existing = merged.get(option.id)
    if (existing) {
      existing.count += option.count
      continue
    }
    merged.set(option.id, { ...option })
  }
  return sortFilterOptions([...merged.values()])
}

function sortFilterOptions(options: ModelFilterOption[]) {
  return options.sort((a, b) => {
    if (a.count !== b.count) return b.count - a.count
    return a.label.localeCompare(b.label)
  })
}

function modelMatchesCapability(model: LLMModel, capability: string) {
  switch (capability) {
    case "free":
      return isFreeModel(model)
    case "recommended":
      return model.recommended === true
    case "image":
      return model.attachableImageCount > 0
    case "audio":
      return (model.attachableAudioFiles ?? 0) > 0
    case "reasoning":
      return (model.maxReasoningLevel ?? 0) > 0
    case "zero_data_retention":
      return model.zeroDataRetentionSupported === true
    default:
      return true
  }
}

function modelMatchesInputModality(model: LLMModel, modality: string) {
  switch (modality) {
    case "image":
      return model.attachableImageCount > 0
    case "audio":
      return (model.attachableAudioFiles ?? 0) > 0
    case "text":
      return true
    default:
      return true
  }
}

function isFreeModel(model: LLMModel) {
  return (
    model.costPerMillionInputTokens === 0 &&
    model.costPerMillionOutputTokens === 0
  )
}

function providerLabel(provider: string) {
  switch (provider.toLowerCase()) {
    case "openai":
      return "OpenAI"
    case "anthropic":
      return "Anthropic"
    case "google":
      return "Google"
    case "xai":
      return "xAI"
    case "mistral":
    case "mistralai":
      return "Mistral"
    case "moonshotai":
      return "Moonshot"
    case "deepseek":
      return "DeepSeek"
    case "qwen":
      return "Qwen"
    case "nvidia":
      return "NVIDIA"
    case "meta":
      return "Meta"
    default:
      return provider
  }
}

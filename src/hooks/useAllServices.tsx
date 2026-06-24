import { Accessor, createMemo, createSignal } from "solid-js"
import type { OpenRouterModelFilterOption } from "@/api/openRouterModels"
import { LLMModel } from "@/api/services"
import { gmModelToLLMModel } from "@/lib/gm-models"
import { openRouterModelToLLMModel } from "@/lib/openrouter-models"
import { useGMModelsInfinite } from "./useGMModels"
import { useOpenRouterModelsInfinite } from "./useOpenRouterModels"
import { usePromptModelsInfinite } from "./useModelsV4"

// Always include legacy/older models in the paginated stream. The previous
// "Show older models" toggle gated the bottom of the list and got in the way
// of autoscroll — once the user reaches the end of "recent" models the
// stream would stop, hide the spinner, and force a click to keep going.
// Pagination is already lazy, so surfacing the full catalog up front costs
// nothing.
const INCLUDE_LEGACY = (): boolean => true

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

  // Filter handling (Signal accessors and setters)
  promptFilters: Accessor<FilterValues>
  setPromptFilters: (filters: FilterValues) => void
}

const INPUT_MODALITY_ORDER = ["text", "image", "video", "audio", "file"]
const CAPABILITY_ORDER = [
  "free",
  "recommended",
  "image",
  "audio",
  "reasoning",
  "zero_data_retention",
]

/**
 * Hook that fetches loaded model pages and provides pre-processed data with
 * filtering, grouping and other data manipulations.
 */
export interface UseAllServicesOptions {
  /**
   * When true, skip the prompt catalog and surface only provider catalog models in
   * `promptModels` / `filteredPromptModels`. Use for surfaces like the
   * Settings → Models browser where the user wants to see the universe of
   * available models sorted by release date — not the curated catalog union.
   *
   * The provider catalog responses are the source of truth for ordering, so the
   * newest model is always at the top.
   */
  openRouterOnly?: boolean
}

export function useAllServices(opts?: UseAllServicesOptions): AllServicesData {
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
  const modelsQuery = usePromptModelsInfinite(50, INCLUDE_LEGACY, promptFilters)
  const openRouterModelsQuery = useOpenRouterModelsInfinite(
    50,
    INCLUDE_LEGACY,
    promptFilters
  )
  const gmModelsQuery = useGMModelsInfinite(50, INCLUDE_LEGACY, promptFilters)
  // In openRouterOnly mode the catalog query is still fetched (other surfaces
  // read it) but its data is invisible here. Without scoping the autoscroll
  // triggers to the visible query, the scroll handler would keep firing
  // invisible catalog fetches and the loader would never settle.
  const onlyOpenRouter = opts?.openRouterOnly === true
  // Only true while genuinely fetching — `!data` would stay true after a
  // failed fetch and trap the UI in a perpetual spinner.
  const isLoadingPromptModels = createMemo(
    () =>
      (modelsQuery.isLoading && !modelsQuery.data) ||
      (openRouterModelsQuery.isLoading && !openRouterModelsQuery.data) ||
      (gmModelsQuery.isLoading && !gmModelsQuery.data)
  )

  const isErrorPromptModels = createMemo(
    () =>
      (modelsQuery.isError && !modelsQuery.data) ||
      (openRouterModelsQuery.isError && !openRouterModelsQuery.data) ||
      (gmModelsQuery.isError && !gmModelsQuery.data)
  )

  const refetchPromptModels = () => {
    modelsQuery.refetch()
    openRouterModelsQuery.refetch()
    gmModelsQuery.refetch()
  }

  const hasNextPromptModels = createMemo(() => {
    if (onlyOpenRouter)
      return !!openRouterModelsQuery.hasNextPage || !!gmModelsQuery.hasNextPage
    return (
      !!modelsQuery.hasNextPage ||
      !!openRouterModelsQuery.hasNextPage ||
      !!gmModelsQuery.hasNextPage
    )
  })

  const isFetchingNextPromptModels = createMemo(() => {
    if (onlyOpenRouter)
      return (
        openRouterModelsQuery.isFetchingNextPage ||
        gmModelsQuery.isFetchingNextPage
      )
    return (
      modelsQuery.isFetchingNextPage ||
      openRouterModelsQuery.isFetchingNextPage ||
      gmModelsQuery.isFetchingNextPage
    )
  })

  const fetchNextPromptModels = () => {
    if (onlyOpenRouter) {
      if (openRouterModelsQuery.hasNextPage) {
        void openRouterModelsQuery.fetchNextPage()
      }
      if (gmModelsQuery.hasNextPage) {
        void gmModelsQuery.fetchNextPage()
      }
      return
    }
    if (modelsQuery.hasNextPage) void modelsQuery.fetchNextPage()
    if (openRouterModelsQuery.hasNextPage) {
      void openRouterModelsQuery.fetchNextPage()
    }
    if (gmModelsQuery.hasNextPage) {
      void gmModelsQuery.fetchNextPage()
    }
  }

  // Flatten all families into a flat model list
  const allPromptModels = createMemo(() => {
    const openRouterModels = !openRouterModelsQuery.data
      ? []
      : openRouterModelsQuery.data.pages
          .flatMap((page) => page.models)
          .map(openRouterModelToLLMModel)
    const gmModels = !gmModelsQuery.data
      ? []
      : gmModelsQuery.data.pages
          .flatMap((page) => page.models)
          .map(gmModelToLLMModel)
    const providerCatalogModels = [...openRouterModels, ...gmModels]
    // Provider-catalog-only mode: surface OpenRouter and GM models verbatim,
    // in the order each backend returned it (already sorted by `releaseSort`).
    // The curated catalog query still runs in the background for other
    // consumers, but we don't merge it here.
    if (opts?.openRouterOnly) return providerCatalogModels
    const catalogModels = !modelsQuery.data
      ? []
      : modelsQuery.data.pages.flatMap((page) => page.items ?? [])
    return mergePromptModels(
      catalogModels,
      providerCatalogModels,
      promptFilters().releaseSort
    )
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
    const openRouterOptions = !openRouterModelsQuery.data
      ? undefined
      : mergeOpenRouterFilterOptions(
          openRouterModelsQuery.data.pages.map((page) => page.filterOptions)
        )
    const gmOptions = !gmModelsQuery.data
      ? undefined
      : mergeOpenRouterFilterOptions(
          gmModelsQuery.data.pages.map((page) => page.filterOptions)
        )
    return {
      providers: mergeFilterOptions(
        optionsFromModels(models, (model) => ({
          id: model.provider.toLowerCase(),
          label: providerLabel(model.provider),
        })),
        [
          ...(openRouterOptions?.providers ?? []),
          ...(gmOptions?.providers ?? []),
        ]
      ),
      capabilities: mergeFilterOptions(
        capabilityOptionsFromModels(models),
        [...(openRouterOptions?.flags ?? []), ...(gmOptions?.flags ?? [])],
        CAPABILITY_ORDER
      ),
      inputModalities: mergeFilterOptions(
        inputModalityOptionsFromModels(models),
        [
          ...(openRouterOptions?.inputModalities ?? []),
          ...(gmOptions?.inputModalities ?? []),
        ],
        INPUT_MODALITY_ORDER
      ),
    }
  })

  // Active filters are applied by the v5 catalog endpoints before pagination.
  const filteredPromptModels = createMemo(() => {
    return allPromptModels()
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
    promptFilters,
    setPromptFilters,
  }
}

function mergePromptModels(
  catalogModels: LLMModel[],
  openRouterModels: LLMModel[],
  releaseSort: "release_desc" | "release_asc" = "release_desc"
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

  // Interleave catalog and OpenRouter-only models by release timestamp so the
  // user's selected "Newest"/"Oldest" sort applies across both sources.
  // Without this, OpenRouter-only customs were always appended after the full
  // catalog and a genuinely newer model (e.g. a same-day release that hasn't
  // been added to our curated catalog yet) would sink below older catalog
  // entries. Stable sort preserves the per-source backend tiebreakers when
  // timestamps tie. Models without a timestamp drop to the bottom.
  const merged = [...enrichedCatalogModels, ...customModels]
  const direction = releaseSort === "release_asc" ? 1 : -1
  merged.sort((a, b) => {
    const aTs = a.releaseTimestamp
    const bTs = b.releaseTimestamp
    if (aTs == null && bTs == null) return 0
    if (aTs == null) return 1
    if (bTs == null) return -1
    if (aTs === bTs) return 0
    return aTs < bTs ? direction : -direction
  })
  return merged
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
  upstreamOptions: OpenRouterModelFilterOption[],
  order: readonly string[] = []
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
  return sortFilterOptions([...merged.values()], order)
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
      pages.flatMap((page) => page.inputModalities),
      INPUT_MODALITY_ORDER
    ),
    flags: mergeUpstreamOnlyFilterOptions(
      pages.flatMap((page) => page.flags),
      CAPABILITY_ORDER
    ),
  }
}

function mergeUpstreamOnlyFilterOptions(
  options: OpenRouterModelFilterOption[],
  order: readonly string[] = []
): OpenRouterModelFilterOption[] {
  const merged = new Map<string, OpenRouterModelFilterOption>()
  for (const option of options) {
    const existing = merged.get(option.id)
    if (existing) {
      existing.count = Math.max(existing.count, option.count)
      continue
    }
    merged.set(option.id, { ...option })
  }
  return sortFilterOptions([...merged.values()], order)
}

function sortFilterOptions(
  options: ModelFilterOption[],
  order: readonly string[] = []
) {
  return options.sort((a, b) => {
    const indexA = order.indexOf(a.id)
    const indexB = order.indexOf(b.id)
    if (indexA !== indexB) {
      if (indexA === -1) return 1
      if (indexB === -1) return -1
      return indexA - indexB
    }
    const labelOrder = a.label.localeCompare(b.label)
    if (labelOrder !== 0) return labelOrder
    return a.id.localeCompare(b.id)
  })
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
    case "gm":
      return "GM"
    case "meta":
      return "Meta"
    default:
      return provider
  }
}

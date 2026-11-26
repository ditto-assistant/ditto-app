import {
  Accessor,
  createEffect,
  createMemo,
  createProjection,
  createSignal,
  untrack,
} from "solid-js"
import { deepData } from "@/lib/queryData"
import { useAuth } from "./useAuth"
import { hasErrorStatus } from "@/types/errors"
import type { OpenRouterModelFilterOption } from "@/api/openRouterModels"
import { LLMModel } from "@/api/services"
import { gmModelToLLMModel } from "@/lib/gm-models"
import { normalizeLLMModelDisplay } from "@/lib/model-display-names"
import { openRouterModelToLLMModel } from "@/lib/openrouter-models"
import {
  providerCatalogEnabled,
  ProviderCatalogID,
} from "@/lib/provider-catalogs"
import { providerModelToLLMModel } from "@/lib/provider-models"
import { isTEECatalogProvider, isTEEModel } from "@/lib/tee"
import { useGMModelsInfinite } from "./useGMModels"
import { useUserKeyStorage } from "./useKeyStorage"
import { useOpenRouterModelsInfinite } from "./useOpenRouterModels"
import { useProviderModelsInfinite } from "./useProviderModels"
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
  catalogProvider: ProviderCatalogID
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
  fetchNextPromptModels: () => Promise<void>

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

interface QueryDataGuard<TData> {
  readonly data: TData | undefined
  readonly isPending: boolean
  readonly isError?: boolean
  readonly isPlaceholderData?: boolean
  readonly dataUpdatedAt?: number
  readonly error?: unknown
}

// Read resources only in effects, which do not subscribe the render Suspense
// boundary. A guard in a render memo still registers that boundary on a warm
// read and allows a later reset to detach the whole Settings surface.
function retainQueryData<TData>(
  query: QueryDataGuard<TData>,
  uid: Accessor<string | undefined>
) {
  const [retained, setRetained] = createSignal<{ uid: string; data: TData }>()
  let currentUID = uid()
  let awaitingNewAccountSettlement = false
  let previousAccountData: string | undefined
  let previousUpdatedAt: number | undefined
  createEffect(
    () => ({
      nextUID: uid(),
      isPending: query?.isPending === true,
      isPlaceholderData: query?.isPlaceholderData === true,
      isError: query?.isError === true,
      dataUpdatedAt: query?.dataUpdatedAt,
      error: query?.error,
      data:
        uid() &&
        query &&
        !query.isPending &&
        !query.isError &&
        !query.isPlaceholderData
          ? deepData(query.data)
          : undefined,
    }),
    ({
      nextUID,
      isPending,
      isPlaceholderData,
      isError,
      dataUpdatedAt,
      error,
      data,
    }) => {
      if (!nextUID || nextUID !== currentUID) {
        currentUID = nextUID
        const shown = untrack(retained)?.data
        previousAccountData =
          shown === undefined ? undefined : JSON.stringify(shown)
        awaitingNewAccountSettlement = !!nextUID
        setRetained(undefined)
      }
      if (!nextUID) return
      if (hasErrorStatus(error, 401) || hasErrorStatus(error, 403)) {
        setRetained(undefined)
        return
      }
      if (isPending || isPlaceholderData || isError || data === undefined) {
        // Once the query enters pending/placeholder/error for the new account,
        // the next settled response belongs to `nextUID` even if its content
        // matches the previous account's payload.
        if (awaitingNewAccountSettlement) {
          previousAccountData = undefined
          awaitingNewAccountSettlement = false
        }
        return
      }
      if (awaitingNewAccountSettlement) {
        // Right on the account-switch tick, a reconciled query can momentarily
        // still expose the previous account's data before switching to pending.
        // Reject only an unchanged-timestamp identical holdover; accept a
        // freshly settled or warm-cached entry with a distinct timestamp.
        const sameTimestamp =
          dataUpdatedAt !== undefined &&
          previousUpdatedAt !== undefined &&
          dataUpdatedAt === previousUpdatedAt
        if (
          previousAccountData !== undefined &&
          (sameTimestamp || dataUpdatedAt === undefined) &&
          JSON.stringify(data) === previousAccountData
        ) {
          return
        }
        previousAccountData = undefined
        awaitingNewAccountSettlement = false
      }
      previousUpdatedAt = dataUpdatedAt
      setRetained({ uid: nextUID, data })
    }
  )
  return () => {
    const entry = retained()
    return entry && entry.uid === uid() ? entry.data : undefined
  }
}

function hasPageItems(
  data: { pages: { items?: readonly unknown[] | null }[] } | undefined
) {
  return (data?.pages ?? []).some((page) => (page.items ?? []).length > 0)
}

function hasPageModels(
  data: { pages: { models?: readonly unknown[] }[] } | undefined
) {
  return (data?.pages ?? []).some((page) => (page.models ?? []).length > 0)
}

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
  /**
   * Settings → Models defaults to the OpenRouter catalog, whose cold path can
   * wait on provider availability probes. When this is enabled, the faster
   * DB-backed prompt catalog can paint the OpenRouter tab while the full
   * provider catalog is still loading.
   */
  fallbackPromptCatalog?: boolean
  /**
   * When true, restrict model fetching and returned models strictly to
   * confidential TEE providers (GM, Chutes) and TEE-hosted models.
   */
  teeOnly?: Accessor<boolean>
  /**
   * Optional readiness gate (e.g. while user model preferences are still
   * loading so non-TEE catalogs are not fetched before teeOnly is known).
   */
  enabled?: Accessor<boolean>
}

export function useAllServices(opts?: UseAllServicesOptions): AllServicesData {
  const onlyOpenRouter = opts?.openRouterOnly === true
  const useFallbackPromptCatalog = opts?.fallbackPromptCatalog === true
  const isTeeOnly = () => opts?.teeOnly?.() === true
  const isServiceEnabled = () => opts?.enabled?.() !== false
  const { user } = useAuth()
  const uid = () => user()?.uid
  const retained = new Map<object, Accessor<unknown>>()
  const settledQueryData = <D,>(query: QueryDataGuard<D>) =>
    retained.get(query)?.() as D | undefined
  const keyStorageQuery = useUserKeyStorage()
  retained.set(keyStorageQuery, retainQueryData(keyStorageQuery, uid))
  const keys = () => settledQueryData(keyStorageQuery)?.keys
  const isCatalogEnabled = (id: ProviderCatalogID) =>
    providerCatalogEnabled(keys(), id) &&
    (!isTeeOnly() || isTEECatalogProvider(id))
  const activeCatalog = () => promptFilters().catalogProvider || "openrouter"
  const shouldLoadCatalog = (id: ProviderCatalogID) =>
    isServiceEnabled() &&
    isCatalogEnabled(id) &&
    (!onlyOpenRouter || activeCatalog() === id)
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
    catalogProvider: "openrouter",
    vendor: null,
    modelFamily: null,
    capability: null,
  })
  const queryFilters = createMemo(() => ({
    ...promptFilters(),
    teeOnly: isTeeOnly(),
  }))
  const modelsQuery = usePromptModelsInfinite(
    50,
    INCLUDE_LEGACY,
    queryFilters,
    () =>
      isServiceEnabled() &&
      !isTeeOnly() &&
      (!onlyOpenRouter || useFallbackPromptCatalog)
  )
  const openRouterModelsQuery = useOpenRouterModelsInfinite(
    50,
    INCLUDE_LEGACY,
    queryFilters,
    () => isServiceEnabled() && !isTeeOnly()
  )
  const gmModelsQuery = useGMModelsInfinite(
    50,
    INCLUDE_LEGACY,
    queryFilters,
    () => shouldLoadCatalog("gm")
  )
  const openAIModelsQuery = useProviderModelsInfinite(
    "openai",
    50,
    INCLUDE_LEGACY,
    queryFilters,
    () => shouldLoadCatalog("openai")
  )
  const anthropicModelsQuery = useProviderModelsInfinite(
    "anthropic",
    50,
    INCLUDE_LEGACY,
    queryFilters,
    () => shouldLoadCatalog("anthropic")
  )
  const chutesModelsQuery = useProviderModelsInfinite(
    "chutes",
    50,
    INCLUDE_LEGACY,
    queryFilters,
    () => shouldLoadCatalog("chutes")
  )
  const engyModelsQuery = useProviderModelsInfinite(
    "engy",
    50,
    INCLUDE_LEGACY,
    queryFilters,
    () => shouldLoadCatalog("engy")
  )
  const instantModelsQuery = useProviderModelsInfinite(
    "instant",
    50,
    INCLUDE_LEGACY,
    queryFilters,
    () => shouldLoadCatalog("instant")
  )
  const googleAIModelsQuery = useProviderModelsInfinite(
    "google-ai",
    50,
    INCLUDE_LEGACY,
    queryFilters,
    () => shouldLoadCatalog("google-ai")
  )
  for (const query of [
    modelsQuery,
    openRouterModelsQuery,
    gmModelsQuery,
    openAIModelsQuery,
    anthropicModelsQuery,
    chutesModelsQuery,
    engyModelsQuery,
    instantModelsQuery,
    googleAIModelsQuery,
  ]) {
    retained.set(query, retainQueryData<unknown>(query, uid))
  }
  const activeCatalogQuery = () => {
    switch (activeCatalog()) {
      case "gm":
        return gmModelsQuery
      case "openai":
        return openAIModelsQuery
      case "anthropic":
        return anthropicModelsQuery
      case "chutes":
        return chutesModelsQuery
      case "engy":
        return engyModelsQuery
      case "instant":
        return instantModelsQuery
      case "google-ai":
        return googleAIModelsQuery
      case "openrouter":
      default:
        return openRouterModelsQuery
    }
  }
  // Declared before isLoadingPromptModels/isErrorPromptModels: createMemo
  // evaluates eagerly at creation, and both memos call
  // fallbackPromptModelsForActiveCatalog() on the cold openRouterOnly path —
  // declaring these below them threw a TDZ ReferenceError on every cold-cache
  // mount of Settings -> Models (caught by the mobile-drawer-cold-settings
  // stability scenario).
  const fallbackPromptModels = createMemo(() => {
    const data = settledQueryData(modelsQuery)
    if (!useFallbackPromptCatalog || !data) return []
    return data.pages
      .flatMap((page) => page.items ?? [])
      .map((model) => ({
        ...model,
        catalogProvider: "openrouter" as const,
        catalogLabel: model.catalogLabel || "OpenRouter",
      }))
  })

  // A settled provider response owns its catalog, including a valid empty
  // result. Cached rows from another provider must not suppress this fallback.
  const canUseFallbackPromptCatalog = createMemo(
    () =>
      onlyOpenRouter &&
      useFallbackPromptCatalog &&
      activeCatalog() === "openrouter" &&
      settledQueryData(openRouterModelsQuery) === undefined
  )
  const fallbackPromptModelsForActiveCatalog = createMemo(() =>
    canUseFallbackPromptCatalog() ? fallbackPromptModels() : []
  )
  const activePageQuery = () =>
    canUseFallbackPromptCatalog() && settledQueryData(modelsQuery) !== undefined
      ? modelsQuery
      : activeCatalogQuery()

  const hasLoadedAnyPromptModels = createMemo(() => {
    if (!isServiceEnabled()) return false
    if (isTeeOnly()) {
      return (
        (shouldLoadCatalog("gm") &&
          hasPageModels(settledQueryData(gmModelsQuery))) ||
        (shouldLoadCatalog("chutes") &&
          hasPageModels(settledQueryData(chutesModelsQuery)))
      )
    }
    if (onlyOpenRouter) {
      return (
        hasPageModels(settledQueryData(activeCatalogQuery())) ||
        fallbackPromptModelsForActiveCatalog().length > 0
      )
    }
    return (
      hasPageItems(settledQueryData(modelsQuery)) ||
      hasPageModels(settledQueryData(openRouterModelsQuery)) ||
      hasPageModels(settledQueryData(gmModelsQuery)) ||
      hasPageModels(settledQueryData(openAIModelsQuery)) ||
      hasPageModels(settledQueryData(anthropicModelsQuery)) ||
      hasPageModels(settledQueryData(chutesModelsQuery)) ||
      hasPageModels(settledQueryData(engyModelsQuery)) ||
      hasPageModels(settledQueryData(instantModelsQuery)) ||
      hasPageModels(settledQueryData(googleAIModelsQuery))
    )
  })

  const keyStorageLoading = () =>
    keyStorageQuery.isLoading && !settledQueryData(keyStorageQuery)

  // Only true while genuinely fetching — `!data` would stay true after a
  // failed fetch and trap the UI in a perpetual spinner.
  const isLoadingPromptModels = createMemo(() => {
    if (!isServiceEnabled()) return true
    if (isTeeOnly() && keyStorageLoading()) return true
    if (hasLoadedAnyPromptModels()) return false
    if (isTeeOnly()) {
      return (
        (shouldLoadCatalog("gm") &&
          gmModelsQuery.isLoading &&
          !settledQueryData(gmModelsQuery)) ||
        (shouldLoadCatalog("chutes") &&
          chutesModelsQuery.isLoading &&
          !settledQueryData(chutesModelsQuery))
      )
    }
    if (onlyOpenRouter) {
      return (
        activeCatalogQuery().isLoading ||
        (canUseFallbackPromptCatalog() && modelsQuery.isLoading)
      )
    }
    return (
      (modelsQuery.isLoading && !settledQueryData(modelsQuery)) ||
      (openRouterModelsQuery.isLoading &&
        !settledQueryData(openRouterModelsQuery))
    )
  })

  const isErrorPromptModels = createMemo(() => {
    if (!isServiceEnabled()) return false
    if (isTeeOnly() && keyStorageLoading()) return false
    // In openRouterOnly mode, the active catalog also gates whether a TEE query loads.
    if (
      isTeeOnly() &&
      !shouldLoadCatalog("gm") &&
      !shouldLoadCatalog("chutes")
    ) {
      return true
    }
    if (hasLoadedAnyPromptModels()) return false
    if (isTeeOnly()) {
      return (
        !isLoadingPromptModels() &&
        ((shouldLoadCatalog("gm") &&
          gmModelsQuery.isError &&
          !settledQueryData(gmModelsQuery)) ||
          (shouldLoadCatalog("chutes") &&
            chutesModelsQuery.isError &&
            !settledQueryData(chutesModelsQuery)))
      )
    }
    if (onlyOpenRouter) {
      return (
        !isLoadingPromptModels() &&
        (activeCatalogQuery().isError ||
          (canUseFallbackPromptCatalog() && modelsQuery.isError))
      )
    }
    return (
      (modelsQuery.isError && !settledQueryData(modelsQuery)) ||
      (openRouterModelsQuery.isError &&
        !settledQueryData(openRouterModelsQuery))
    )
  })

  const refetchPromptModels = () => {
    if (onlyOpenRouter) {
      const retryFallback = canUseFallbackPromptCatalog()
      activeCatalogQuery().refetch()
      if (retryFallback) modelsQuery.refetch()
      return
    }
    if (!isTeeOnly()) {
      modelsQuery.refetch()
      openRouterModelsQuery.refetch()
    }
    if (isCatalogEnabled("gm")) gmModelsQuery.refetch()
    if (isCatalogEnabled("openai")) openAIModelsQuery.refetch()
    if (isCatalogEnabled("anthropic")) anthropicModelsQuery.refetch()
    if (isCatalogEnabled("chutes")) chutesModelsQuery.refetch()
    if (isCatalogEnabled("engy")) engyModelsQuery.refetch()
    if (isCatalogEnabled("instant")) instantModelsQuery.refetch()
    if (isCatalogEnabled("google-ai")) googleAIModelsQuery.refetch()
  }

  const hasNextPromptModels = createMemo(() => {
    if (onlyOpenRouter) return !!activePageQuery().hasNextPage
    return (
      (!isTeeOnly() &&
        (!!modelsQuery.hasNextPage || !!openRouterModelsQuery.hasNextPage)) ||
      (isCatalogEnabled("gm") && !!gmModelsQuery.hasNextPage) ||
      (isCatalogEnabled("openai") && !!openAIModelsQuery.hasNextPage) ||
      (isCatalogEnabled("anthropic") && !!anthropicModelsQuery.hasNextPage) ||
      (isCatalogEnabled("chutes") && !!chutesModelsQuery.hasNextPage) ||
      (isCatalogEnabled("engy") && !!engyModelsQuery.hasNextPage) ||
      (isCatalogEnabled("instant") && !!instantModelsQuery.hasNextPage) ||
      (isCatalogEnabled("google-ai") && !!googleAIModelsQuery.hasNextPage)
    )
  })

  const isFetchingNextPromptModels = createMemo(() => {
    if (!isServiceEnabled()) return false
    if (onlyOpenRouter) return activePageQuery().isFetchingNextPage
    return (
      (!isTeeOnly() &&
        (modelsQuery.isFetchingNextPage ||
          openRouterModelsQuery.isFetchingNextPage)) ||
      (isCatalogEnabled("gm") && gmModelsQuery.isFetchingNextPage) ||
      (isCatalogEnabled("openai") && openAIModelsQuery.isFetchingNextPage) ||
      (isCatalogEnabled("anthropic") &&
        anthropicModelsQuery.isFetchingNextPage) ||
      (isCatalogEnabled("chutes") && chutesModelsQuery.isFetchingNextPage) ||
      (isCatalogEnabled("engy") && engyModelsQuery.isFetchingNextPage) ||
      (isCatalogEnabled("instant") && instantModelsQuery.isFetchingNextPage) ||
      (isCatalogEnabled("google-ai") && googleAIModelsQuery.isFetchingNextPage)
    )
  })

  const fetchNextPromptModels = async () => {
    if (!isServiceEnabled()) return
    if (onlyOpenRouter) {
      const query = activePageQuery()
      if (query.hasNextPage) await query.fetchNextPage()
      return
    }
    const tasks: Promise<unknown>[] = []
    if (!isTeeOnly() && modelsQuery.hasNextPage) {
      tasks.push(modelsQuery.fetchNextPage())
    }
    if (!isTeeOnly() && openRouterModelsQuery.hasNextPage) {
      tasks.push(openRouterModelsQuery.fetchNextPage())
    }
    if (isCatalogEnabled("gm") && gmModelsQuery.hasNextPage) {
      tasks.push(gmModelsQuery.fetchNextPage())
    }
    if (isCatalogEnabled("openai") && openAIModelsQuery.hasNextPage) {
      tasks.push(openAIModelsQuery.fetchNextPage())
    }
    if (isCatalogEnabled("anthropic") && anthropicModelsQuery.hasNextPage) {
      tasks.push(anthropicModelsQuery.fetchNextPage())
    }
    if (isCatalogEnabled("chutes") && chutesModelsQuery.hasNextPage) {
      tasks.push(chutesModelsQuery.fetchNextPage())
    }
    if (isCatalogEnabled("engy") && engyModelsQuery.hasNextPage) {
      tasks.push(engyModelsQuery.fetchNextPage())
    }
    if (isCatalogEnabled("instant") && instantModelsQuery.hasNextPage) {
      tasks.push(instantModelsQuery.fetchNextPage())
    }
    if (isCatalogEnabled("google-ai") && googleAIModelsQuery.hasNextPage) {
      tasks.push(googleAIModelsQuery.fetchNextPage())
    }
    await Promise.allSettled(tasks)
  }

  // Flatten all families into a flat model list
  const rawPromptModels = createMemo(() => {
    if (!isServiceEnabled()) return []
    const teeOnly = isTeeOnly()
    const openRouterData = teeOnly
      ? undefined
      : settledQueryData(openRouterModelsQuery)
    const gmData = isCatalogEnabled("gm")
      ? settledQueryData(gmModelsQuery)
      : undefined
    const openAIData = isCatalogEnabled("openai")
      ? settledQueryData(openAIModelsQuery)
      : undefined
    const anthropicData = isCatalogEnabled("anthropic")
      ? settledQueryData(anthropicModelsQuery)
      : undefined
    const chutesData = isCatalogEnabled("chutes")
      ? settledQueryData(chutesModelsQuery)
      : undefined
    const engyData = isCatalogEnabled("engy")
      ? settledQueryData(engyModelsQuery)
      : undefined
    const instantData = isCatalogEnabled("instant")
      ? settledQueryData(instantModelsQuery)
      : undefined
    const googleAIData = isCatalogEnabled("google-ai")
      ? settledQueryData(googleAIModelsQuery)
      : undefined
    const openRouterModels = !openRouterData
      ? []
      : openRouterData.pages
          .flatMap((page) => page.models)
          .map(openRouterModelToLLMModel)
    const gmModels = !gmData
      ? []
      : gmData.pages.flatMap((page) => page.models).map(gmModelToLLMModel)
    const directProviderModels = [
      ...providerQueryModels(openAIData, "openai"),
      ...providerQueryModels(anthropicData, "anthropic"),
      ...providerQueryModels(chutesData, "chutes"),
      ...providerQueryModels(engyData, "engy"),
      ...providerQueryModels(instantData, "instant"),
      ...providerQueryModels(googleAIData, "google-ai"),
    ]
    const providerCatalogModels = [
      ...openRouterModels,
      ...gmModels,
      ...directProviderModels,
    ]
    const filterByTEE = (models: LLMModel[]) =>
      teeOnly ? models.filter(isTEEModel) : models
    // Keep each provider's returned order and cached rows, but choose the
    // OpenRouter source independently of other loaded catalogs. This also
    // preserves fallback row identity while switching to and from a provider.
    if (onlyOpenRouter) {
      return filterByTEE(
        [
          ...(!teeOnly && openRouterData === undefined
            ? fallbackPromptModels()
            : openRouterModels),
          ...gmModels,
          ...directProviderModels,
        ].map(normalizeLLMModelDisplay)
      )
    }
    const catalogData = teeOnly ? undefined : settledQueryData(modelsQuery)
    const catalogModels = !catalogData
      ? []
      : catalogData.pages.flatMap((page) => page.items ?? [])
    return filterByTEE(
      mergePromptModels(
        catalogModels,
        providerCatalogModels,
        promptFilters().releaseSort
      ).map(normalizeLLMModelDisplay)
    )
  })

  const projectedModels = createProjection<LLMModel[]>(
    () => {
      const nextUID = uid()
      const models = rawPromptModels().map((model) => ({
        ...model,
        catalogKey: JSON.stringify([
          nextUID,
          model.catalogProvider,
          model.name,
        ]),
      }))
      return models
    },
    [],
    { key: "catalogKey" }
  )
  const allPromptModels = () => projectedModels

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
    const models = onlyOpenRouter
      ? allPromptModels().filter(
          (model) => (model.catalogProvider || "openrouter") === activeCatalog()
        )
      : allPromptModels()
    const catalogFilterData = <D,>(
      id: ProviderCatalogID,
      query: QueryDataGuard<D>
    ) =>
      onlyOpenRouter && activeCatalog() !== id
        ? undefined
        : settledQueryData(query)
    const openRouterData = isTeeOnly()
      ? undefined
      : catalogFilterData("openrouter", openRouterModelsQuery)
    const gmData = isCatalogEnabled("gm")
      ? catalogFilterData("gm", gmModelsQuery)
      : undefined
    const openAIData = isCatalogEnabled("openai")
      ? catalogFilterData("openai", openAIModelsQuery)
      : undefined
    const anthropicData = isCatalogEnabled("anthropic")
      ? catalogFilterData("anthropic", anthropicModelsQuery)
      : undefined
    const chutesData = isCatalogEnabled("chutes")
      ? catalogFilterData("chutes", chutesModelsQuery)
      : undefined
    const engyData = isCatalogEnabled("engy")
      ? catalogFilterData("engy", engyModelsQuery)
      : undefined
    const instantData = isCatalogEnabled("instant")
      ? catalogFilterData("instant", instantModelsQuery)
      : undefined
    const googleAIData = isCatalogEnabled("google-ai")
      ? catalogFilterData("google-ai", googleAIModelsQuery)
      : undefined
    const openRouterOptions = !openRouterData
      ? undefined
      : mergeOpenRouterFilterOptions(
          openRouterData.pages.map((page) => page.filterOptions)
        )
    const gmOptions = !gmData
      ? undefined
      : mergeOpenRouterFilterOptions(
          gmData.pages.map((page) => page.filterOptions)
        )
    const providerOptions = [
      openAIData,
      anthropicData,
      chutesData,
      engyData,
      instantData,
      googleAIData,
    ].flatMap(
      (data) =>
        data?.pages.map((page) => page.filterOptions).filter(Boolean) ?? []
    )
    const directOptions =
      providerOptions.length > 0
        ? mergeOpenRouterFilterOptions(providerOptions)
        : undefined
    return {
      providers: mergeFilterOptions(
        optionsFromModels(models, (model) => ({
          id: model.provider.toLowerCase(),
          label: providerLabel(model.provider),
        })),
        [
          ...(openRouterOptions?.providers ?? []),
          ...(gmOptions?.providers ?? []),
          ...(directOptions?.providers ?? []),
        ]
      ),
      capabilities: mergeFilterOptions(
        capabilityOptionsFromModels(models),
        [
          ...(openRouterOptions?.flags ?? []),
          ...(gmOptions?.flags ?? []),
          ...(directOptions?.flags ?? []),
        ],
        CAPABILITY_ORDER
      ),
      inputModalities: mergeFilterOptions(
        inputModalityOptionsFromModels(models),
        [
          ...(openRouterOptions?.inputModalities ?? []),
          ...(gmOptions?.inputModalities ?? []),
          ...(directOptions?.inputModalities ?? []),
        ],
        INPUT_MODALITY_ORDER
      ),
    }
  })

  // Endpoint filters are applied before pagination; catalog tabs are local
  // because OpenRouter rows retain upstream provider IDs.
  const filteredPromptModels = createMemo(() => {
    const activeCatalog = promptFilters().catalogProvider || "openrouter"
    return allPromptModels().filter(
      (model) => (model.catalogProvider || "openrouter") === activeCatalog
    )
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
    if (model.catalogProvider && model.catalogProvider !== "openrouter") {
      return true
    }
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

function providerQueryModels(
  data:
    | {
        pages: {
          models: Parameters<typeof providerModelToLLMModel>[0][]
        }[]
      }
    | undefined,
  provider: "openai" | "anthropic" | "chutes" | "engy" | "instant" | "google-ai"
) {
  if (!data) return []
  return data.pages
    .flatMap((page) => page.models)
    .map((model) => providerModelToLLMModel(model, provider))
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
  return model.modelFlavor === "Free"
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
    case "chutes":
      return "Chutes"
    case "engy":
      return "Engy"
    case "instant":
      return "Instant"
    case "google-ai":
      return "Google AI Studio"
    case "meta":
      return "Meta"
    default:
      return provider
  }
}

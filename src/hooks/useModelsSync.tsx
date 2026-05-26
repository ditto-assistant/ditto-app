import { useQueryClient } from "@tanstack/solid-query"
import { fetchOpenRouterModelsPage } from "@/api/openRouterModelsSync"
import type { LLMModel } from "@/api/services"
import type { FilterValues } from "@/hooks/useAllServices"
import { useAuth } from "@/hooks/useAuth"
import { openRouterModelToLLMModel } from "@/lib/openrouter-models"
import {
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  untrack,
} from "solid-js"
import { createStore, reconcile } from "solid-js/store"

const DEFAULT_FILTERS: FilterValues = {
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
}

const ALL_MODELS_PAGE_SIZE = 100
const REFETCH_INTERVAL_MS = 15 * 60 * 1000 // 15 minutes
const SYNC_GC_TIME_MS = 60 * 60 * 1000 // 1 hour — keep catalog in memory for persist

export const OPENROUTER_MODELS_SYNC_QUERY_KEY = [
  "models",
  "sync",
  "openrouter",
  "catalog",
] as const

export interface ModelsSyncCatalog {
  models: LLMModel[]
  syncedAt: number
}

function catalogQueryKey(userId: string) {
  return [...OPENROUTER_MODELS_SYNC_QUERY_KEY, userId] as const
}

function isCatalogFresh(catalog: ModelsSyncCatalog | undefined) {
  if (!catalog?.models.length) return false
  return Date.now() - catalog.syncedAt < REFETCH_INTERVAL_MS
}

async function fetchAllOpenRouterModels(
  signal: AbortSignal,
  onPage: (pageModels: LLMModel[]) => void
): Promise<ModelsSyncCatalog> {
  const allModels: LLMModel[] = []
  let page = 1
  let hasMore = true

  while (hasMore && !signal.aborted) {
    const response = await fetchOpenRouterModelsPage({
      page,
      pageSize: ALL_MODELS_PAGE_SIZE,
      includeLegacy: true,
    })

    if (response instanceof Error) {
      throw response
    }

    const pageModels = response.models.map(openRouterModelToLLMModel)
    allModels.push(...pageModels)
    onPage(pageModels)

    hasMore = response.nextPage > 0
    if (hasMore) {
      page = response.nextPage
    }

    if (page > 100) break
  }

  if (signal.aborted) {
    throw new DOMException("Sync aborted", "AbortError")
  }

  return {
    models: allModels,
    syncedAt: Date.now(),
  }
}

/**
 * Downloads the full OpenRouter catalog with pagination, stores it in TanStack
 * Query (persisted to IndexedDB via PersistQueryClientProvider), and filters locally.
 *
 * The settings UI stays interactive while pages stream in: filters and search work
 * on whatever has loaded so far; only the first paint blocks when there is no cache.
 */
export function useModelsSync() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const [filters, setFilters] = createSignal<FilterValues>(DEFAULT_FILTERS)
  const [catalog, setCatalog] = createStore<ModelsSyncCatalog>({
    models: [],
    syncedAt: 0,
  })
  const [isSyncing, setIsSyncing] = createSignal(false)
  const [syncError, setSyncError] = createSignal<Error | null>(null)
  const [syncTrigger, setSyncTrigger] = createSignal(0)

  createEffect(() => {
    const userId = user()?.uid
    syncTrigger()

    if (!userId) {
      setCatalog({ models: [], syncedAt: 0 })
      setIsSyncing(false)
      setSyncError(null)
      return
    }

    const queryKey = catalogQueryKey(userId)
    const cached = queryClient.getQueryData<ModelsSyncCatalog>(queryKey)
    const hasCachedModels = (cached?.models.length ?? 0) > 0

    if (hasCachedModels && untrack(() => catalog.models.length === 0)) {
      setCatalog(reconcile(cached!))
    }

    if (isCatalogFresh(cached) && hasCachedModels) {
      setIsSyncing(false)
      setSyncError(null)
      return
    }

    const abort = new AbortController()
    onCleanup(() => abort.abort())

    void (async () => {
      setIsSyncing(true)
      setSyncError(null)

      const showIncrementalUpdates = untrack(() => catalog.models.length === 0)

      try {
        const finalCatalog = await fetchAllOpenRouterModels(
          abort.signal,
          (pageModels) => {
            if (!showIncrementalUpdates) return
            setCatalog("models", (models) => [...models, ...pageModels])
          }
        )

        if (abort.signal.aborted) return

        setCatalog(reconcile(finalCatalog))
        queryClient.setQueryData(queryKey, finalCatalog, {
          updatedAt: Date.now(),
        })
        queryClient.setQueryDefaults(queryKey, {
          gcTime: SYNC_GC_TIME_MS,
        })
      } catch (error) {
        if (abort.signal.aborted) return
        setSyncError(
          error instanceof Error ? error : new Error("Failed to sync models")
        )
      } finally {
        if (!abort.signal.aborted) {
          setIsSyncing(false)
        }
      }
    })()
  })

  const filteredModels = createMemo(() => {
    const allModels = catalog.models
    const activeFilters = filters()

    return allModels.filter((model) => {
      if (activeFilters.search) {
        const searchLower = activeFilters.search.toLowerCase()
        const nameMatch = model.name.toLowerCase().includes(searchLower)
        const providerMatch = model.provider.toLowerCase().includes(searchLower)
        const familyMatch = model.modelFamilyDisplayName
          ?.toLowerCase()
          .includes(searchLower)
        if (!nameMatch && !providerMatch && !familyMatch) return false
      }

      if (activeFilters.pricing === "free") {
        if (
          model.costPerMillionInputTokens !== 0 ||
          model.costPerMillionOutputTokens !== 0
        ) {
          return false
        }
      } else if (activeFilters.pricing === "paid") {
        if (
          model.costPerMillionInputTokens === 0 &&
          model.costPerMillionOutputTokens === 0
        ) {
          return false
        }
      }

      if (activeFilters.zdrOnly && !model.zeroDataRetentionSupported) {
        return false
      }

      if (activeFilters.minContextLength) {
        const minLength = parseInt(activeFilters.minContextLength, 10)
        if (!model.contextLength || model.contextLength < minLength) {
          return false
        }
      }

      if (activeFilters.inputModality) {
        switch (activeFilters.inputModality) {
          case "text":
            break
          case "image":
            if (model.attachableImageCount === 0) return false
            break
          case "audio":
            if ((model.attachableAudioFiles ?? 0) === 0) return false
            break
        }
      }

      if (activeFilters.vendor) {
        if (
          model.provider.toLowerCase() !== activeFilters.vendor.toLowerCase()
        ) {
          return false
        }
      }

      if (activeFilters.capability) {
        switch (activeFilters.capability) {
          case "free":
            if (
              model.costPerMillionInputTokens !== 0 ||
              model.costPerMillionOutputTokens !== 0
            ) {
              return false
            }
            break
          case "recommended":
            if (!model.recommended) return false
            break
          case "image":
            if (model.attachableImageCount === 0) return false
            break
          case "audio":
            if ((model.attachableAudioFiles ?? 0) === 0) return false
            break
          case "reasoning":
            if ((model.maxReasoningLevel ?? 0) === 0) return false
            break
          case "zero_data_retention":
            if (!model.zeroDataRetentionSupported) return false
            break
        }
      }

      return true
    })
  })

  const sortedModels = createMemo(() => {
    const models = filteredModels()
    const sortOrder = filters().releaseSort
    const direction = sortOrder === "release_asc" ? 1 : -1

    return [...models].sort((a, b) => {
      const aTs = a.releaseTimestamp
      const bTs = b.releaseTimestamp
      if (aTs == null && bTs == null) return 0
      if (aTs == null) return 1
      if (bTs == null) return -1
      if (aTs === bTs) return 0
      return aTs < bTs ? -direction : direction
    })
  })

  const hasModels = () => catalog.models.length > 0

  return {
    allModels: () => catalog.models,
    filteredModels: sortedModels,
    syncedAt: () => catalog.syncedAt,

    isLoading: () => !hasModels() && isSyncing(),
    isSyncing,
    isError: () => syncError() !== null && !hasModels(),
    error: syncError,

    refetch: () => setSyncTrigger((value) => value + 1),
    isRefetching: () => isSyncing() && hasModels(),

    filters,
    setFilters,
  }
}

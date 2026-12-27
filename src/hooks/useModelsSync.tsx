import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { fetchOpenRouterModelsPage } from "@/api/openRouterModelsSync"
import type { LLMModel } from "@/api/services"
import type { FilterValues } from "@/hooks/useAllServices"
import { useAuth } from "@/hooks/useAuth"
import { openRouterModelToLLMModel } from "@/lib/openrouter-models"
import { createEffect, createMemo, createSignal } from "solid-js"

import { createStore, reconcile } from "solid-js"
import { hasErrorStatus } from "@/types/errors"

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
  catalogProvider: "openrouter",
  vendor: null,
  modelFamily: null,
  capability: null,
}

const ALL_MODELS_PAGE_SIZE = 100
const CATALOG_STALE_TIME_MS = 15 * 60 * 1000 // 15 minutes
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

async function fetchAllOpenRouterModels(
  signal: AbortSignal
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
 * Uses `useQuery` directly because the multi-page sync fetcher is not compatible
 * with `useDittoQuery`, which is designed for single-endpoint calls. All other
 * patterns (auth-gated query key, Zod validation, gcTime, staleTime, focus refresh)
 * follow the same Ditto query conventions.
 */
export function useModelsSync() {
  const { user } = useAuth()
  const [filters, setFilters] = createSignal<FilterValues>(DEFAULT_FILTERS)

  const query = useQuery(() => {
    const userId = user()?.uid
    return {
      queryKey: catalogQueryKey(userId ?? ""),
      queryFn: async ({ signal }) => {
        if (!userId) {
          throw new Error("User not authenticated")
        }
        return fetchAllOpenRouterModels(signal)
      },
      enabled: !!userId,
      staleTime: CATALOG_STALE_TIME_MS,
      gcTime: SYNC_GC_TIME_MS,
      // A model picker can remain open while someone edits a form. Keep its
      // current rows and refresh a stale catalog when the app regains focus.
      refetchOnWindowFocus: true,
    }
  })

  // A catalog refresh must not detach an open model picker or its containing
  // form. Read the exact account cache outside render ownership and reconcile
  // rows by model name; pending resets retain the last resolved catalog.
  const queryClient = useQueryClient()
  const [models, setModels] = createStore<LLMModel[]>([])
  const [syncedAt, setSyncedAt] = createSignal(0)
  let retainedUID = user()?.uid
  createEffect(
    () => {
      const uid = user()?.uid
      void query.dataUpdatedAt
      return {
        uid,
        error: query.error,
        data: uid
          ? queryClient.getQueryData<ModelsSyncCatalog>(catalogQueryKey(uid))
          : undefined,
      }
    },
    ({ uid, error, data }) => {
      if (
        !uid ||
        uid !== retainedUID ||
        hasErrorStatus(error, 401) ||
        hasErrorStatus(error, 403)
      ) {
        retainedUID = uid
        setModels((draft) => {
          reconcile([], "name")(draft)
        })
        setSyncedAt(0)
      }
      if (!uid || hasErrorStatus(error, 401) || hasErrorStatus(error, 403))
        return
      if (!data) return
      setModels((draft) => {
        reconcile(data.models, "name")(draft)
      })
      setSyncedAt(data.syncedAt)
    }
  )
  const allModels = () => models

  const filteredModels = createMemo(() => {
    const models = allModels()
    const activeFilters = filters()

    return models.filter((model) => {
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

      if (
        activeFilters.catalogProvider &&
        (model.catalogProvider || "openrouter") !==
          activeFilters.catalogProvider
      ) {
        return false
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

  return {
    allModels,
    filteredModels: sortedModels,
    syncedAt,

    isLoading: () => query.isPending,
    isSyncing: () => !!user()?.uid && query.isFetching,
    isError: () => query.isError,
    error: () => query.error,

    refetch: () => query.refetch(),
    isRefetching: () => !query.isPending && query.isFetching,

    filters,
    setFilters,
  }
}

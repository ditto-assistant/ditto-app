import {
  CircleAlert,
  Globe,
  LayoutGrid,
  List,
  RefreshCw,
  Search,
} from "lucide-solid"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
} from "solid-js"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useUserKeyStorage } from "@/hooks/useKeyStorage"
import type { FilterValues } from "@/hooks/useAllServices"
import { useAllServices } from "@/hooks/useAllServices"
import { useRegionStatus } from "@/hooks/useRegionStatus"
import {
  PROVIDER_CATALOG_ORDER,
  ProviderCatalogID,
  providerCatalogLabel,
  userEnabledProviderCatalogs,
} from "@/lib/provider-catalogs"
import { cn } from "@/lib/utils"
import { getModelIcon } from "@/lib/vendor-utils"
import { ModelFilters } from "./ModelFilters"
import { ModelList } from "./ModelList"
import { SelectedModel } from "./SelectedModel"

/** @public - Used by Settings modal Models tab */
export const ModelPreferencesModal: Component = () => {
  const [viewMode, setViewMode] = createSignal<"grid" | "list">("list")
  const region = useRegionStatus()

  const {
    promptModels,
    filteredPromptModels,
    isLoadingPromptModels,
    isErrorPromptModels,
    refetchPromptModels,
    hasNextPromptModels,
    isFetchingNextPromptModels,
    fetchNextPromptModels,
    filterOptions,
    promptFilters,
    setPromptFilters,
  } = useAllServices({ openRouterOnly: true })
  const keyStorageQuery = useUserKeyStorage()

  const allModels = promptModels
  const filteredModels = filteredPromptModels
  const filters = promptFilters
  const setFilters = setPromptFilters

  // Group models by family for the grid view
  const groupedModels = createMemo(() => {
    const models = filteredModels()
    if (models.length === 0) return {}

    return models.reduce<Record<string, (typeof models)[0][]>>((acc, model) => {
      const key = model.modelFamilyDisplayName || model.provider
      if (!acc[key]) {
        acc[key] = []
      }
      acc[key].push(model)
      return acc
    }, {})
  })

  const catalogOptions = createMemo(() => {
    const counts = new Map<ProviderCatalogID, number>()
    for (const model of allModels()) {
      const catalog = (model.catalogProvider || "openrouter") as
        | ProviderCatalogID
        | undefined
      if (!catalog) continue
      counts.set(catalog, (counts.get(catalog) ?? 0) + 1)
    }
    const enabled = new Set(
      userEnabledProviderCatalogs(keyStorageQuery.data?.keys)
        .filter((status) => status.enabled)
        .map((status) => status.id)
    )
    return PROVIDER_CATALOG_ORDER.filter((id) => enabled.has(id)).map((id) => ({
      id,
      label: providerCatalogLabel(id),
      count: counts.get(id),
    }))
  })

  createEffect(() => {
    const active = filters().catalogProvider || "openrouter"
    if (catalogOptions().some((option) => option.id === active)) return
    setFilters({ ...filters(), catalogProvider: "openrouter", vendor: null })
  })

  const selectCatalog = (catalogProvider: ProviderCatalogID) => {
    setFilters({
      ...filters(),
      catalogProvider,
      vendor: null,
    })
  }

  return (
    <div class="bg-background text-foreground w-full h-full flex flex-col overflow-hidden">
      {/* Top Bar (Mobile Only) or Spacer/Search area could go here */}

      <div class="flex-1 flex min-h-0 relative">
        {/* Sidebar (Desktop) */}
        <div
          class={cn(
            "hidden min-h-0 w-64 flex-col border-r bg-muted/10 md:flex"
          )}
        >
          <ModelFilters
            activeFilters={filters()}
            setActiveFilters={setFilters}
            filterType="prompt"
            groupedModels={groupedModels()}
            filterOptions={filterOptions()}
            orientation="vertical"
          />
        </div>

        {/* Main Content Area */}
        <div class="flex-1 flex flex-col min-w-0 bg-background relative">
          <div class="border-b bg-background px-4 py-3 md:px-6">
            <div class="flex flex-col gap-3">
              <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div class="relative w-full max-w-xl">
                  <Search class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={filters().search || ""}
                    onInput={(event) =>
                      setFilters({
                        ...filters(),
                        search: event.currentTarget.value,
                      })
                    }
                    placeholder="Search models"
                    class="pl-9"
                  />
                </div>

                <div
                  class="flex h-9 shrink-0 items-center rounded-md border bg-muted/30 p-0.5"
                  role="group"
                  aria-label="Model view"
                >
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        class={cn(
                          "h-8 w-8 rounded-[6px] text-muted-foreground",
                          viewMode() === "list" &&
                            "bg-background text-foreground shadow-xs"
                        )}
                        aria-label="List view"
                        aria-pressed={viewMode() === "list"}
                        onClick={() => setViewMode("list")}
                      >
                        <List class="h-4 w-4" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>List</TooltipContent>
                  </Tooltip>

                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        class={cn(
                          "h-8 w-8 rounded-[6px] text-muted-foreground",
                          viewMode() === "grid" &&
                            "bg-background text-foreground shadow-xs"
                        )}
                        aria-label="Card view"
                        aria-pressed={viewMode() === "grid"}
                        onClick={() => setViewMode("grid")}
                      >
                        <LayoutGrid class="h-4 w-4" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>Cards</TooltipContent>
                  </Tooltip>
                </div>
              </div>
              <Show when={catalogOptions().length > 0}>
                <div class="flex flex-wrap items-center gap-2">
                  <For each={catalogOptions()}>
                    {(catalog, index) => (
                      <button
                        type="button"
                        onClick={() => selectCatalog(catalog.id)}
                        data-selected={
                          (filters().catalogProvider || "openrouter") ===
                          catalog.id
                            ? ""
                            : undefined
                        }
                        class={cn(
                          "flex h-9 items-center gap-2 rounded-md border px-3 text-sm font-medium transition-colors",
                          "border-border bg-card/70 text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                          "data-[selected]:border-primary/70 data-[selected]:bg-accent data-[selected]:text-foreground"
                        )}
                      >
                        <span class="flex h-5 w-5 items-center justify-center text-current">
                          {getModelIcon(catalog.id, catalog.id)}
                        </span>
                        <span>{catalog.label}</span>
                        <Show when={catalog.count !== undefined}>
                          <span class="text-[11px] opacity-70">
                            {catalog.count}
                          </span>
                        </Show>
                        <Show when={index() === 0}>
                          <span class="rounded-full border border-primary/25 bg-background/80 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-primary">
                            Default
                          </span>
                        </Show>
                      </button>
                    )}
                  </For>
                </div>
              </Show>
            </div>
          </div>

          {/* Region notice (Tier 2: some providers filtered server-side) */}
          <Show when={region.regionNotice}>
            <div class="border-b bg-muted/30 px-4 py-2 md:px-6" role="status">
              <p class="flex items-center gap-2 text-xs text-muted-foreground">
                <Globe class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {region.regionNotice}
              </p>
            </div>
          </Show>

          {/* Mobile Filters (Horizontal Scroll) */}
          <div class="md:hidden border-b bg-background sticky top-0 z-20">
            <ModelFilters
              activeFilters={filters()}
              setActiveFilters={setFilters}
              filterType="prompt"
              groupedModels={groupedModels()}
              filterOptions={filterOptions()}
              orientation="horizontal"
            />
          </div>

          {/* Scrollable Grid — filters stay interactive while catalog pages load */}
          <div class="flex-1 min-h-0 relative">
            <Show
              when={!isErrorPromptModels()}
              fallback={
                <div
                  class="flex flex-col items-center justify-center gap-3 h-full px-6 text-center"
                  role="alert"
                >
                  <CircleAlert class="h-6 w-6 text-muted-foreground" />
                  <p class="text-sm text-muted-foreground">
                    Couldn't load models. Check your connection and try again.
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => refetchPromptModels()}
                  >
                    <RefreshCw class="h-3.5 w-3.5 mr-1.5" />
                    Retry
                  </Button>
                </div>
              }
            >
              <ModelList
                models={filteredModels()}
                activeTab="main"
                groupedModels={groupedModels()}
                viewMode={viewMode()}
                isCatalogLoading={isLoadingPromptModels()}
                hasMore={hasNextPromptModels()}
                isFetchingMore={isFetchingNextPromptModels()}
                onLoadMore={fetchNextPromptModels}
                onResetFilters={() =>
                  setFilters({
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
                  } satisfies FilterValues)
                }
              />
            </Show>
          </div>
        </div>
      </div>

      {/* Persistent Player Bar */}
      <div class="flex-none bg-background z-30">
        <SelectedModel />
      </div>
    </div>
  )
}

/** @public - Used by Settings modal Models tab */
export default ModelPreferencesModal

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
  Show,
} from "solid-js"
import { Button, buttonVariants } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useFusionModels } from "@/hooks/useFusionModels"
import { useUserKeyStorage } from "@/hooks/useKeyStorage"
import type { FilterValues } from "@/hooks/useAllServices"
import { useAllServices } from "@/hooks/useAllServices"
import { useRegionStatus } from "@/hooks/useRegionStatus"
import { msg, T, useT } from "@/i18n"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import type { ProviderCatalogID } from "@/lib/provider-catalogs"
import {
  PROVIDER_CATALOG_ORDER,
  providerCatalogLabel,
  userEnabledProviderCatalogs,
} from "@/lib/provider-catalogs"
import { cn } from "@/lib/utils"
import { FusionModeControl } from "./FusionModeControl"
import { ModelFilters } from "./ModelFilters"
import { ModelList } from "./ModelList"
import { ProviderCatalogTabs } from "./ProviderCatalogTabs"
import { SelectedModel } from "./SelectedModel"

/** @public - Used by Settings modal Models tab */
export const ModelPreferencesModal: Component = () => {
  const t = useT()
  const [viewMode, setViewMode] = createSignal<"grid" | "list">("list")
  const region = useRegionStatus()
  const fusion = useFusionModels()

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
  } = useAllServices({
    openRouterOnly: true,
    fallbackPromptCatalog: true,
  })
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
    const keys = keyStorageQuery.isPending
      ? undefined
      : keyStorageQuery.data?.keys
    const enabled = new Set(
      userEnabledProviderCatalogs(keys)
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

  createEffect(() => {
    if (!fusion.enabled()) return
    if (viewMode() !== "list") setViewMode("list")
    if (filters().catalogProvider === "openrouter") return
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
    <div
      class="flex h-full w-full flex-col overflow-hidden bg-background text-foreground"
      data-model-preferences="true"
    >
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
        <div class="relative flex min-h-0 min-w-0 flex-1 flex-col bg-background">
          <div class="shrink-0 border-b bg-background px-3 py-2 md:px-6 md:py-3">
            <div class="flex flex-col gap-3">
              <div class="flex items-center justify-between gap-2 md:gap-3">
                <div class="relative min-w-0 flex-1 md:max-w-xl">
                  <Search class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={filters().search || ""}
                    onInput={(event) =>
                      setFilters({
                        ...filters(),
                        search: event.currentTarget.value,
                      })
                    }
                    placeholder={t(msg("Search models"))}
                    aria-label={t(msg("Search models"))}
                    class="h-11 pl-9 md:h-9"
                  />
                </div>

                <div
                  class="flex h-11 shrink-0 items-center rounded-md border bg-muted/30 p-0.5 md:h-9"
                  role="group"
                  aria-label={t(msg("Model view"))}
                >
                  <Tooltip>
                    <TooltipTrigger
                      type="button"
                      class={cn(
                        buttonVariants({ variant: "ghost", size: "icon" }),
                        "h-10 w-10 rounded-[6px] text-muted-foreground md:h-8 md:w-8",
                        viewMode() === "list" &&
                          "bg-background text-foreground shadow-xs"
                      )}
                      aria-label={t(msg("List view"))}
                      aria-pressed={viewMode() === "list"}
                      onPointerDown={() => triggerHaptic(HapticPattern.Light)}
                      onClick={() => setViewMode("list")}
                    >
                      <List class="h-4 w-4" />
                    </TooltipTrigger>
                    <TooltipContent>
                      <T>List</T>
                    </TooltipContent>
                  </Tooltip>

                  <Tooltip>
                    <TooltipTrigger
                      type="button"
                      class={cn(
                        buttonVariants({ variant: "ghost", size: "icon" }),
                        "h-10 w-10 rounded-[6px] text-muted-foreground md:h-8 md:w-8",
                        viewMode() === "grid" &&
                          "bg-background text-foreground shadow-xs"
                      )}
                      aria-label={t(msg("Card view"))}
                      aria-pressed={viewMode() === "grid"}
                      disabled={fusion.enabled()}
                      onPointerDown={() => triggerHaptic(HapticPattern.Light)}
                      onClick={() => setViewMode("grid")}
                    >
                      <LayoutGrid class="h-4 w-4" />
                    </TooltipTrigger>
                    <TooltipContent>
                      {fusion.enabled() ? (
                        <T>Cards are unavailable in Fusion</T>
                      ) : (
                        <T>Cards</T>
                      )}
                    </TooltipContent>
                  </Tooltip>
                </div>
              </div>
              <Show when={catalogOptions().length > 0}>
                <ProviderCatalogTabs
                  options={catalogOptions()}
                  activeCatalog={filters().catalogProvider || "openrouter"}
                  onSelect={selectCatalog}
                  defaultCatalog="openrouter"
                  mobileScrollable
                />
              </Show>
              <Show
                when={
                  (filters().catalogProvider || "openrouter") === "openrouter"
                }
              >
                <FusionModeControl
                  enabled={fusion.enabled()}
                  count={fusion.count()}
                  onToggle={() => fusion.setEnabled(!fusion.enabled())}
                />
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
          <div class="sticky top-0 z-20 shrink-0 border-b bg-background md:hidden">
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
                    <T>
                      Couldn't load models. Check your connection and try again.
                    </T>
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => refetchPromptModels()}
                  >
                    <RefreshCw class="h-3.5 w-3.5 mr-1.5" />
                    <T>Retry</T>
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
                fusionEnabled={fusion.enabled()}
                isInFusion={(model) =>
                  fusion.isModelInFusion(model.openrouterName || model.name)
                }
                onToggleFusionModel={(model) =>
                  fusion.toggleModel(model.openrouterName || model.name)
                }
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

import {
  ChevronDown,
  CircleAlert,
  Globe,
  LayoutGrid,
  List,
  RefreshCw,
  SlidersHorizontal,
} from "lucide-solid"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  Show,
} from "solid-js"
import { Dynamic } from "solid-js/web"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { V2Icon } from "@/components/v2/V2Brand"
import { setSettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { V2DirectorySearch } from "@/components/v2/V2DirectorySearch"
import { useFusionModels } from "@/hooks/useFusionModels"
import { useUserKeyStorage } from "@/hooks/useKeyStorage"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import type { FilterValues } from "@/hooks/useAllServices"
import { useAllServices } from "@/hooks/useAllServices"
import { useRegionStatus } from "@/hooks/useRegionStatus"
import { msg, T, useT } from "@/i18n"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import {
  SiAnthropic,
  SiChutes,
  SiEngy,
  SiGM,
  SiGoogleColor,
  SiOpenai,
  SiOpenrouter,
} from "@/lib/brand-icons"
import type { ProviderCatalogID } from "@/lib/provider-catalogs"
import {
  PROVIDER_CATALOG_ORDER,
  providerCatalogLabel,
  userEnabledProviderCatalogs,
} from "@/lib/provider-catalogs"
import { cn } from "@/lib/utils"
import { FusionModeControl } from "./FusionModeControl"
import { ModelFilters } from "./ModelFilters"
import { ModelBillingSource } from "./ModelBillingSource"
import { ModelList } from "./ModelList"
import { SelectedModel } from "./SelectedModel"

const catalogIcons: Record<ProviderCatalogID, typeof SiOpenrouter> = {
  openrouter: SiOpenrouter,
  engy: SiEngy,
  gm: SiGM,
  chutes: SiChutes,
  openai: SiOpenai,
  anthropic: SiAnthropic,
  "google-ai": SiGoogleColor,
}

/** @public - Used by Settings modal Models tab */
export const ModelPreferencesModal: Component = () => {
  const t = useT()
  const [viewMode, setViewMode] = createSignal<"grid" | "list">("list")
  const isDesktop = useMediaQuery("(min-width: 1024px)")
  const [filtersOverride, setFiltersOpen] = createSignal<boolean>()
  const filtersOpen = () => filtersOverride() ?? isDesktop()
  const [setupOpen, setSetupOpen] = createSignal(false)
  const [catalogOpen, setCatalogOpen] = createSignal(false)
  const catalogLabelId = createUniqueId()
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
  // The request identity changes with user filters, never with result objects.
  const paginationKey = createMemo(() => {
    const current = filters()
    return JSON.stringify(
      (Object.keys(current) as (keyof FilterValues)[])
        .sort()
        .map((key) => [key, current[key]])
    )
  })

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

  const activeFilterCount = createMemo(() => {
    const current = filters()
    return [
      current.pricing,
      current.speed,
      current.imageSupport,
      current.audioSupport,
      current.zdrOnly,
      current.minContextLength,
      current.inputModality,
      current.vendor,
      current.modelFamily,
      current.capability,
      current.releaseSort === "release_asc",
    ].filter(Boolean).length
  })
  const resetFilters = () =>
    setFilters({
      search: filters().search,
      speed: null,
      pricing: null,
      imageSupport: false,
      audioSupport: false,
      zdrOnly: false,
      minContextLength: null,
      inputModality: null,
      releaseSort: "release_desc",
      catalogProvider: filters().catalogProvider || "openrouter",
      vendor: null,
      modelFamily: null,
      capability: null,
    } satisfies FilterValues)

  return (
    <div
      class="flex h-full min-h-0 w-full flex-col overflow-hidden bg-background text-foreground"
      data-model-preferences="true"
    >
      <section
        class="shrink-0 border-b px-4 py-2 md:px-6 lg:flex lg:items-center lg:gap-6"
        aria-label={t(msg("Current model setup"))}
      >
        <div class="flex min-w-0 items-center gap-2 lg:flex-1">
          <div class="min-w-0 flex-1">
            <SelectedModel compact />
          </div>
          <Show when={!isDesktop()}>
            <Button
              type="button"
              variant="ghost"
              class="size-11 shrink-0 rounded-full"
              aria-label={t(msg("Model options"))}
              aria-expanded={setupOpen()}
              aria-controls="model-setup-options"
              onClick={() => setSetupOpen(!setupOpen())}
            >
              <SlidersHorizontal class="size-4" aria-hidden="true" />
            </Button>
          </Show>
        </div>
        <div
          id="model-setup-options"
          hidden={!isDesktop() && !setupOpen()}
          inert={!isDesktop() && !setupOpen()}
          style={{ display: !isDesktop() && !setupOpen() ? "none" : undefined }}
          class="flex flex-wrap items-center justify-between gap-2 lg:shrink-0"
        >
          <Show
            when={(filters().catalogProvider || "openrouter") === "openrouter"}
          >
            <FusionModeControl
              compact
              enabled={fusion.enabled()}
              count={fusion.count()}
              onToggle={() => fusion.setEnabled(!fusion.enabled())}
              class="min-w-0 flex-1 lg:w-56"
            />
          </Show>
          <Show when={!isDesktop()}>
            <Button
              type="button"
              variant="ghost"
              class="inline-flex h-11 min-h-11 gap-2 rounded-full"
              onClick={() => setSettingsSurfaceTab("endpoints")}
            >
              <V2Icon name="connections-settings" size={18} />
              <T>Model routing</T>
            </Button>
          </Show>
        </div>
      </section>
      <div class="flex shrink-0 flex-col gap-2 border-b px-4 py-2 md:px-6 lg:flex-row lg:items-center">
        <div class="flex min-w-0 items-center gap-2 lg:flex-1">
          <V2DirectorySearch
            value={filters().search || ""}
            onInput={(search) => setFilters({ ...filters(), search })}
            placeholder={t(msg("Search models"))}
            class="min-w-0 flex-1"
          />
          <Button
            type="button"
            variant="outline"
            class="h-11 shrink-0 gap-2 rounded-lg px-3"
            aria-expanded={filtersOpen()}
            aria-controls="model-filter-panel"
            onClick={() => {
              setFiltersOpen(!filtersOpen())
              if (!isDesktop()) setSetupOpen(false)
            }}
          >
            <SlidersHorizontal class="size-4" aria-hidden="true" />
            <T>Filters</T>
            <Show when={activeFilterCount() > 0}>
              <span class="text-xs tabular-nums">{activeFilterCount()}</span>
            </Show>
          </Button>
        </div>
        <div class="flex min-w-0 flex-wrap items-center justify-between gap-2 lg:shrink-0 lg:flex-nowrap">
          <Show when={catalogOptions().length > 0}>
            <DropdownMenu
              modal={false}
              open={catalogOpen()}
              onOpenChange={setCatalogOpen}
              placement="bottom-start"
              fitViewport
            >
              <DropdownMenuTrigger
                aria-label={t(msg("Model catalog"))}
                aria-describedby={catalogLabelId}
                class="flex h-11 min-w-0 max-w-60 items-center gap-2 rounded-lg border border-border bg-background px-3 text-sm font-medium text-foreground hover:bg-accent data-[expanded]:bg-accent"
                onKeyDown={(event) => {
                  if (event.key !== "Escape" || !catalogOpen()) return
                  event.preventDefault()
                  event.stopPropagation()
                  setCatalogOpen(false)
                }}
              >
                <Dynamic
                  component={
                    catalogIcons[filters().catalogProvider || "openrouter"]
                  }
                  size={20}
                  class="shrink-0 [&>svg]:!size-5"
                  aria-hidden="true"
                />
                <span class="sr-only">
                  <T>Catalog</T>
                </span>
                <span id={catalogLabelId} class="truncate">
                  {providerCatalogLabel(
                    filters().catalogProvider || "openrouter"
                  )}
                </span>
                <ChevronDown
                  class="size-4 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
              </DropdownMenuTrigger>
              <DropdownMenuContent
                aria-label={t(msg("Model catalog"))}
                class="v2-portal-scope w-64 min-w-0 max-w-[calc(100vw-24px)] rounded-2xl p-1.5"
                gapSize={8}
              >
                <DropdownMenuRadioGroup
                  value={filters().catalogProvider || "openrouter"}
                  onChange={(value) => {
                    const catalog = catalogOptions().find(
                      (option) => option.id === value
                    )
                    if (catalog) selectCatalog(catalog.id)
                  }}
                >
                  <For each={catalogOptions().map((catalog) => catalog.id)}>
                    {(id) => (
                      <DropdownMenuRadioItem
                        value={id}
                        aria-label={providerCatalogLabel(id)}
                        aria-describedby={`${catalogLabelId}-${id}-metadata`}
                        textValue={providerCatalogLabel(id)}
                        closeOnSelect
                        class="min-h-11 rounded-xl py-2.5 pr-3 text-sm aria-checked:bg-accent aria-checked:font-medium data-[highlighted]:bg-accent data-[highlighted]:outline-1 data-[highlighted]:outline-border data-[highlighted]:-outline-offset-1"
                      >
                        <Dynamic
                          component={catalogIcons[id]}
                          size={20}
                          class="shrink-0 [&>svg]:!size-5"
                          aria-hidden="true"
                        />
                        <span class="min-w-0 flex-1 truncate">
                          {providerCatalogLabel(id)}
                        </span>
                        <span
                          id={`${catalogLabelId}-${id}-metadata`}
                          class="flex shrink-0 items-center gap-2 text-xs text-muted-foreground"
                        >
                          <Show when={id === "openrouter"}>
                            <span>
                              <T>Default</T>
                            </span>
                          </Show>
                          <Show
                            when={
                              catalogOptions().find(
                                (option) => option.id === id
                              )?.count !== undefined
                            }
                          >
                            <span class="tabular-nums">
                              {
                                catalogOptions().find(
                                  (option) => option.id === id
                                )?.count
                              }
                            </span>
                          </Show>
                        </span>
                      </DropdownMenuRadioItem>
                    )}
                  </For>
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </Show>
          <div class="flex items-center gap-2">
            <div
              class="flex shrink-0 items-center rounded-lg border"
              role="group"
              aria-label={t(msg("Model view"))}
            >
              <button
                type="button"
                class={cn(
                  "flex size-11 items-center justify-center rounded-full text-muted-foreground",
                  viewMode() === "list" && "bg-accent text-foreground"
                )}
                title={t(msg("List view"))}
                aria-label={t(msg("List view"))}
                aria-pressed={viewMode() === "list"}
                onPointerDown={() => triggerHaptic(HapticPattern.Light)}
                onClick={() => setViewMode("list")}
              >
                <List class="size-4" />
              </button>
              <button
                type="button"
                class={cn(
                  "flex size-11 items-center justify-center rounded-full text-muted-foreground disabled:opacity-40",
                  viewMode() === "grid" && "bg-accent text-foreground"
                )}
                title={
                  fusion.enabled()
                    ? t(msg("Cards are unavailable in Fusion"))
                    : t(msg("Card view"))
                }
                aria-label={t(msg("Card view"))}
                aria-pressed={viewMode() === "grid"}
                disabled={fusion.enabled()}
                onPointerDown={() => triggerHaptic(HapticPattern.Light)}
                onClick={() => setViewMode("grid")}
              >
                <LayoutGrid class="size-4" />
              </button>
            </div>
          </div>
        </div>
      </div>
      <div class="shrink-0 border-b px-4 py-2 md:px-6">
        <ModelBillingSource
          compact
          provider={filters().catalogProvider || "openrouter"}
        />
      </div>
      <Show when={!isDesktop() && !filtersOpen()}>
        <div class="shrink-0 border-b">
          <ModelFilters
            activeFilters={filters()}
            setActiveFilters={setFilters}
            filterType="prompt"
            groupedModels={groupedModels()}
            filterOptions={filterOptions()}
            orientation="quick"
          />
        </div>
      </Show>
      <Show when={region.regionNotice}>
        <div class="shrink-0 border-b px-4 py-2 md:px-6" role="status">
          <p class="flex items-center gap-2 text-xs text-muted-foreground">
            <Globe class="size-4 shrink-0" aria-hidden="true" />
            {region.regionNotice}
          </p>
        </div>
      </Show>
      <div class="flex min-h-0 flex-1 flex-col lg:flex-row">
        <Show when={filtersOpen()}>
          <aside
            id="model-filter-panel"
            aria-label={t(msg("Model filters"))}
            class="min-h-11 max-h-[min(24dvh,180px)] overflow-y-auto overscroll-contain border-b bg-muted/15 lg:flex lg:max-h-none lg:w-56 lg:shrink-0 lg:flex-col lg:overflow-hidden lg:border-r lg:border-b-0"
          >
            <div class="flex shrink-0 items-center justify-between gap-1 px-4 pt-3">
              <h2 class="whitespace-nowrap text-sm font-semibold">
                <T>Filter models</T>
              </h2>
              <Button
                type="button"
                variant="ghost"
                class="h-11 min-w-11 shrink-0 rounded-full px-2 text-xs"
                aria-label={t(msg("Reset filters"))}
                onClick={resetFilters}
              >
                <T>Reset</T>
              </Button>
            </div>
            <ModelFilters
              activeFilters={filters()}
              setActiveFilters={setFilters}
              filterType="prompt"
              groupedModels={groupedModels()}
              filterOptions={filterOptions()}
              orientation={isDesktop() ? "vertical" : "panel"}
            />
          </aside>
        </Show>
        <div class="relative min-h-[180px] min-w-0 flex-1">
          <Show
            when={!isErrorPromptModels()}
            fallback={
              <div
                class="flex h-full flex-col items-center justify-center gap-3 px-6 text-center"
                role="alert"
              >
                <CircleAlert class="size-6 text-muted-foreground" />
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
                  <RefreshCw class="mr-1.5 size-4" />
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
              paginationKey={paginationKey()}
              fusionEnabled={fusion.enabled()}
              isInFusion={(model) =>
                fusion.isModelInFusion(model.openrouterName || model.name)
              }
              onToggleFusionModel={(model) =>
                fusion.toggleModel(model.openrouterName || model.name)
              }
              onResetFilters={() => {
                resetFilters()
                setFilters({ ...filters(), search: "" })
              }}
            />
          </Show>
        </div>
      </div>
    </div>
  )
}

export default ModelPreferencesModal

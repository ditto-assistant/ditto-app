import {
  ChevronDown,
  CircleAlert,
  Globe,
  LayoutGrid,
  List,
  RefreshCw,
  RotateCcw,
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
import { MAIN_AGENT_ID } from "@/api/modelPolicy"
import { useChatAgents } from "@/hooks/useChatAgents"
import { useUserKeyStorage } from "@/hooks/useKeyStorage"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { useModelCuration } from "@/hooks/useModelCuration"
import { useModelPolicy } from "@/hooks/useModelPolicy"
import { useModelProviderQuotes } from "@/hooks/useModelProviderQuotes"
import type { LLMModel } from "@/api/services"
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
import { KeySelector } from "./KeySelector"
import { ModelFilters } from "./ModelFilters"
import { ModelBillingSource } from "./ModelBillingSource"
import { ModelList } from "./ModelList"
import { SelectedModel } from "./SelectedModel"
import { ModelComparison } from "./ModelComparison"
import { RoutingSpectrum } from "./RoutingSpectrum"

const catalogIcons: Record<ProviderCatalogID, typeof SiOpenrouter> = {
  openrouter: SiOpenrouter,
  engy: SiEngy,
  gm: SiGM,
  chutes: SiChutes,
  openai: SiOpenai,
  anthropic: SiAnthropic,
  "google-ai": SiGoogleColor,
}
const MAX_COLLECTION_AUTO_PAGES = 3

/** @public - Used by Settings modal Models tab */
export const ModelPreferencesModal: Component = () => {
  const t = useT()
  const [viewMode, setViewMode] = createSignal<"grid" | "list">("list")
  const isDesktop = useMediaQuery("(min-width: 1024px)")
  const [filtersOpen, setFiltersOpen] = createSignal(false)
  const [collection, setCollection] = createSignal<
    "all" | "recommended" | "favorites"
  >("all")
  const [comparison, setComparison] = createSignal<LLMModel[]>([])
  const [comparisonOpen, setComparisonOpen] = createSignal(false)
  let comparisonTrigger: HTMLButtonElement | undefined
  let optionsTrigger: HTMLButtonElement | undefined
  const [setupOpen, setSetupOpen] = createSignal(false)
  const [catalogOpen, setCatalogOpen] = createSignal(false)
  const [selectedAgentId, setSelectedAgentId] = createSignal(MAIN_AGENT_ID)
  const catalogLabelId = createUniqueId()
  const region = useRegionStatus()
  const agents = useChatAgents()
  const modelPolicy = useModelPolicy(selectedAgentId)
  const fusion = {
    enabled: () => modelPolicy.policy().mode === "fusion",
    count: () => modelPolicy.policy().fusionModels.length,
    isModelInFusion: (slug: string) =>
      modelPolicy.policy().fusionModels.includes(slug),
    setEnabled: (enabled: boolean) =>
      modelPolicy.update({ mode: enabled ? "fusion" : "single" }),
    toggleModel: (slug: string) => {
      const current = modelPolicy.policy().fusionModels
      if (current.includes(slug)) {
        modelPolicy.update({
          fusionModels: current.filter((id) => id !== slug),
        })
        return true
      }
      if (current.length >= 5) return false
      modelPolicy.update({ fusionModels: [...current, slug] })
      return true
    },
  }
  const curation = useModelCuration({ fallbackOnError: false })

  const {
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
  const providerQuotes = useModelProviderQuotes(() =>
    filteredPromptModels().map(
      (model) => model.index?.canonicalId || model.openrouterName || model.name
    )
  )
  const keyStorageQuery = useUserKeyStorage()

  const favoriteIds = createMemo(
    () =>
      new Set(curation.isPending ? [] : (curation.data?.starredModelIds ?? []))
  )
  const pickIds = createMemo(
    () =>
      new Set(
        curation.isPending
          ? []
          : (curation.data?.dittoPicks ?? []).map((pick) => pick.modelId)
      )
  )
  const filteredModels = createMemo(() =>
    filteredPromptModels().filter((model) => {
      const id = model.openrouterName || model.name
      return collection() === "favorites"
        ? favoriteIds().has(id)
        : collection() === "recommended"
          ? model.recommended || pickIds().has(id)
          : true
    })
  )
  const filters = promptFilters
  const setFilters = setPromptFilters
  const selectCollection = (value: "all" | "recommended" | "favorites") => {
    setFavoriteLoadError(false)
    setCollection(value)
  }
  const isCompared = (model: LLMModel) =>
    comparison().some(
      (item) =>
        item.name === model.name &&
        item.catalogProvider === model.catalogProvider
    )
  const collectionLoadError = () =>
    collection() !== "all" && curation.isError && !curation.data
  createEffect(() => {
    const loaded = filteredPromptModels()
    const current = comparison()
    const refreshed = current.map(
      (selected) =>
        loaded.find(
          (model) =>
            model.name === selected.name &&
            model.catalogProvider === selected.catalogProvider
        ) || selected
    )
    if (refreshed.some((model, index) => model !== current[index]))
      setComparison(refreshed)
  })
  const toggleCompare = (model: LLMModel) =>
    setComparison((items) =>
      isCompared(model)
        ? items.filter(
            (item) =>
              item.name !== model.name ||
              item.catalogProvider !== model.catalogProvider
          )
        : items.length < 3
          ? [...items, model]
          : items
    )
  // Favorites and picks can live beyond the first page. Bound background scans
  // because a saved ID may belong to another catalog or be excluded by filters.
  const [favoriteLoadError, setFavoriteLoadError] = createSignal(false)
  const [autoScannedPages, setAutoScannedPages] = createSignal(0)
  const missingFavorite = () => {
    const loaded = new Set(
      filteredPromptModels().map((model) => model.openrouterName || model.name)
    )
    return [...favoriteIds()].some((id) => !loaded.has(id))
  }
  const shouldScanCollection = () =>
    autoScannedPages() < MAX_COLLECTION_AUTO_PAGES &&
    (collection() === "recommended" ||
      (collection() === "favorites" &&
        favoriteIds().size > 0 &&
        missingFavorite()))
  const hasMoreCollectionResults = () =>
    hasNextPromptModels() &&
    (collection() !== "favorites" || favoriteIds().size > 0)
  let lastScanRequest = ""
  // The request identity changes with user filters, never with result objects.
  const paginationKey = createMemo(() => {
    const current = filters()
    return JSON.stringify(
      (Object.keys(current) as (keyof FilterValues)[])
        .sort()
        .map((key) => [key, current[key]])
    )
  })

  let lastScanIdentity = ""
  createEffect(() => {
    const identity = `${paginationKey()}:${collection()}`
    if (lastScanIdentity !== identity) {
      lastScanIdentity = identity
      lastScanRequest = ""
      setFavoriteLoadError(false)
      setAutoScannedPages(0)
    }
    const scanKey = `${identity}:${filteredPromptModels().length}`
    if (
      !shouldScanCollection() ||
      curation.isPending ||
      curation.isError ||
      isLoadingPromptModels() ||
      isErrorPromptModels() ||
      isFetchingNextPromptModels() ||
      !hasNextPromptModels() ||
      favoriteLoadError() ||
      scanKey === lastScanRequest
    )
      return
    lastScanRequest = scanKey
    setAutoScannedPages((pages) => pages + 1)
    const count = filteredPromptModels().length
    void fetchNextPromptModels()
      .then(() => {
        if (
          `${paginationKey()}:${collection()}` === identity &&
          lastScanRequest === scanKey &&
          hasNextPromptModels() &&
          filteredPromptModels().length === count
        )
          setFavoriteLoadError(true)
      })
      .catch(() => {
        if (`${paginationKey()}:${collection()}` === identity)
          setFavoriteLoadError(true)
      })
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
    if (fusion.enabled() && catalogProvider !== "openrouter") return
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
      releaseSort: filters().releaseSort,
      catalogProvider: filters().catalogProvider || "openrouter",
      vendor: null,
      modelFamily: null,
      capability: null,
    } satisfies FilterValues)

  return (
    <div
      class="flex h-full min-h-0 w-full flex-col overflow-x-hidden overflow-y-auto bg-background text-foreground lg:overflow-hidden"
      data-model-preferences="true"
      data-model-browser="true"
    >
      <section
        class="shrink-0 border-b px-4 py-2 md:px-6"
        aria-label={t(msg("Current model setup"))}
      >
        <div class="mb-2 hidden min-w-0 flex-wrap items-center gap-2 lg:flex">
          <span class="text-xs font-medium text-muted-foreground">
            <T>Applies to</T>
          </span>
          <select
            value={selectedAgentId()}
            onChange={(event) => setSelectedAgentId(event.currentTarget.value)}
            class="h-9 min-w-44 max-w-full rounded-lg border bg-background px-3 text-xs"
            aria-label={t(msg("Agent whose models you are editing"))}
          >
            <option value={MAIN_AGENT_ID}>{t(msg("Main agent"))}</option>
            <For
              each={
                agents.isSuccess
                  ? (agents.data?.agents ?? []).filter(
                      (agent) =>
                        agent.id &&
                        agent.id !== MAIN_AGENT_ID &&
                        agent.status !== "archived" &&
                        agent.status !== "deleted"
                    )
                  : []
              }
            >
              {(agent) => (
                <option value={agent.id}>
                  {agent.name || t(msg("Untitled agent"))}
                </option>
              )}
            </For>
          </select>
          <Show when={selectedAgentId() !== MAIN_AGENT_ID}>
            <span class="text-xs text-muted-foreground">
              {modelPolicy.inherited()
                ? t(msg("Inherits the main agent setup"))
                : t(msg("Custom setup for this agent"))}
            </span>
            <Show when={!modelPolicy.inherited()}>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                class="h-9 gap-1 px-2 text-xs"
                disabled={modelPolicy.isResetting()}
                onClick={modelPolicy.reset}
              >
                <RotateCcw class="size-3.5" aria-hidden="true" />
                <T>Use main setup</T>
              </Button>
            </Show>
          </Show>
        </div>
        <div class="flex min-w-0 items-center gap-2 lg:flex-1">
          <div class="min-w-0 flex-1">
            <SelectedModel
              compact
              model={modelPolicy.policy().model}
              fusionEnabled={fusion.enabled()}
              fusionCount={fusion.count()}
              isPending={modelPolicy.isSaving()}
            />
          </div>
          <Button
            type="button"
            variant="ghost"
            class="h-11 min-w-11 shrink-0 gap-2 rounded-lg px-3"
            ref={(element) => {
              optionsTrigger = element
            }}
            aria-label={t(msg("Model options"))}
            aria-expanded={setupOpen()}
            aria-controls="model-setup-options"
            onClick={() => setSetupOpen(!setupOpen())}
          >
            <SlidersHorizontal class="size-4" aria-hidden="true" />
            <span class="hidden sm:inline">
              <T>Options</T>
            </span>
          </Button>
        </div>
        <div
          id="model-setup-options"
          hidden={!setupOpen()}
          inert={!setupOpen()}
          style={{ display: !setupOpen() ? "none" : undefined }}
          class="mt-2 flex max-h-[36dvh] flex-wrap items-center gap-3 overflow-y-auto border-t pt-3"
        >
          <div class="flex w-full min-w-0 flex-wrap items-center gap-2 lg:hidden">
            <span class="text-xs font-medium text-muted-foreground">
              <T>Applies to</T>
            </span>
            <select
              value={selectedAgentId()}
              onChange={(event) =>
                setSelectedAgentId(event.currentTarget.value)
              }
              class="h-9 min-w-44 max-w-full rounded-lg border bg-background px-3 text-xs"
              aria-label={t(msg("Agent whose models you are editing"))}
            >
              <option value={MAIN_AGENT_ID}>{t(msg("Main agent"))}</option>
              <For
                each={
                  agents.isSuccess
                    ? (agents.data?.agents ?? []).filter(
                        (agent) =>
                          agent.id &&
                          agent.id !== MAIN_AGENT_ID &&
                          agent.status !== "archived" &&
                          agent.status !== "deleted"
                      )
                    : []
                }
              >
                {(agent) => (
                  <option value={agent.id}>
                    {agent.name || t(msg("Untitled agent"))}
                  </option>
                )}
              </For>
            </select>
            <Show when={selectedAgentId() !== MAIN_AGENT_ID}>
              <span class="text-xs text-muted-foreground">
                {modelPolicy.inherited()
                  ? t(msg("Inherits the main agent setup"))
                  : t(msg("Custom setup for this agent"))}
              </span>
              <Show when={!modelPolicy.inherited()}>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  class="h-9 gap-1 px-2 text-xs"
                  disabled={modelPolicy.isResetting()}
                  onClick={modelPolicy.reset}
                >
                  <RotateCcw class="size-3.5" aria-hidden="true" />
                  <T>Use main setup</T>
                </Button>
              </Show>
            </Show>
          </div>
          <Show
            when={(filters().catalogProvider || "openrouter") === "openrouter"}
          >
            <FusionModeControl
              compact
              enabled={fusion.enabled()}
              count={fusion.count()}
              onToggle={() => fusion.setEnabled(!fusion.enabled())}
              class="w-full min-w-0 shrink-0 sm:w-64"
            />
          </Show>
          <RoutingSpectrum
            value={modelPolicy.policy().routingMode}
            onChange={(routingMode) => modelPolicy.update({ routingMode })}
            disabled={modelPolicy.isSaving()}
          />
          <KeySelector
            value={modelPolicy.policy()}
            onChange={(keys) => modelPolicy.update(keys)}
            disabled={modelPolicy.isSaving()}
          />
          <Button
            type="button"
            variant="ghost"
            class="inline-flex h-11 min-h-11 gap-2 rounded-full"
            onClick={() => setSettingsSurfaceTab("endpoints")}
          >
            <V2Icon name="connections-settings" size={18} />
            <T>Model routing</T>
          </Button>
          <div class="w-full">
            <ModelBillingSource
              compact
              provider={filters().catalogProvider || "openrouter"}
            />
          </div>
          <p class="w-full text-sm text-muted-foreground">
            <T>Changes apply to future messages in your chats.</T>
          </p>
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
                        disabled={fusion.enabled() && id !== "openrouter"}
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
                          <Show when={fusion.enabled() && id !== "openrouter"}>
                            <span>
                              <T>Unavailable in Fusion</T>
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
      <div class="model-browser-collections">
        <div
          role="group"
          aria-label={t(msg("Model collections"))}
          class="flex min-w-0 items-center"
        >
          <button
            type="button"
            aria-pressed={collection() === "all"}
            onClick={() => selectCollection("all")}
          >
            <T>All models</T>
          </button>
          <button
            type="button"
            aria-pressed={collection() === "recommended"}
            onClick={() => selectCollection("recommended")}
          >
            <T>Ditto picks</T>
          </button>
          <button
            type="button"
            aria-pressed={collection() === "favorites"}
            onClick={() => selectCollection("favorites")}
          >
            <T>Favorites</T>
          </button>
        </div>
        <label class="model-browser-sort">
          <span class="sr-only">
            <T>Sort models</T>
          </span>
          <select
            aria-label={t(msg("Sort models"))}
            value={filters().releaseSort}
            onChange={(event) =>
              setFilters({
                ...filters(),
                releaseSort: event.currentTarget
                  .value as FilterValues["releaseSort"],
              })
            }
          >
            <option value="release_desc">{t(msg("Newest first"))}</option>
            <option value="release_asc">{t(msg("Oldest first"))}</option>
          </select>
        </label>
        <Show when={comparison().length > 0}>
          <Button
            ref={(element) => {
              comparisonTrigger = element
            }}
            variant="outline"
            class="h-11 gap-1 rounded-lg"
            onClick={() => setComparisonOpen(true)}
          >
            <T>Compare</T> ({comparison().length}/3)
          </Button>
          <Button
            variant="ghost"
            class="h-11 rounded-lg"
            onClick={() => setComparison([])}
          >
            <T>Clear comparison</T>
          </Button>
        </Show>
      </div>
      <Show when={activeFilterCount() > 0 || collection() !== "all"}>
        <div
          class="flex shrink-0 flex-wrap items-center gap-x-3 px-4 py-1 text-sm text-muted-foreground md:px-6"
          role="status"
        >
          <span>
            {filteredModels().length} <T>matching variants loaded</T>
            <Show when={hasMoreCollectionResults()}>
              {" "}
              · <T>More available</T>
            </Show>
          </span>
          <Show when={activeFilterCount() > 0}>
            <button
              type="button"
              class="min-h-11 underline underline-offset-4"
              onClick={resetFilters}
            >
              <T>Clear filters</T> ({activeFilterCount()})
            </button>
          </Show>
          <Show when={favoriteLoadError()}>
            <button
              type="button"
              class="min-h-11 underline"
              onClick={() => {
                lastScanRequest = ""
                setAutoScannedPages(0)
                setFavoriteLoadError(false)
              }}
            >
              <T>Retry loading models</T>
            </button>
          </Show>
          <Show
            when={
              collection() !== "all" &&
              hasMoreCollectionResults() &&
              !shouldScanCollection() &&
              (collection() === "recommended" || favoriteIds().size > 0)
            }
          >
            <button
              type="button"
              class="min-h-11 underline underline-offset-4"
              disabled={isFetchingNextPromptModels()}
              onClick={() => void fetchNextPromptModels()}
            >
              <T>Load more collection results</T>
            </button>
          </Show>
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
      <div class="flex min-h-64 flex-1 shrink-0 flex-col lg:min-h-0 lg:shrink lg:flex-row">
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
        <div class="relative min-h-0 min-w-0 flex-1">
          <Show
            when={!isErrorPromptModels() && !collectionLoadError()}
            fallback={
              <div
                class="flex h-full flex-col items-center justify-center gap-3 px-6 text-center"
                role="alert"
              >
                <CircleAlert class="size-6 text-muted-foreground" />
                <p class="text-sm text-muted-foreground">
                  {collection() !== "all" && curation.isError
                    ? t(msg("Couldn't load your model collections. Try again."))
                    : t(
                        msg(
                          "Couldn't load models. Check your connection and try again."
                        )
                      )}
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    refetchPromptModels()
                    if (collection() !== "all") void curation.refetch()
                  }}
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
              isCatalogLoading={
                isLoadingPromptModels() ||
                (collection() !== "all" && curation.isPending) ||
                (shouldScanCollection() &&
                  hasNextPromptModels() &&
                  !filteredModels().length &&
                  !favoriteLoadError())
              }
              hasMore={hasMoreCollectionResults()}
              isFetchingMore={isFetchingNextPromptModels()}
              onLoadMore={fetchNextPromptModels}
              paginationKey={`${paginationKey()}:${collection()}`}
              fusionEnabled={fusion.enabled()}
              isInFusion={(model) =>
                fusion.isModelInFusion(model.openrouterName || model.name)
              }
              onToggleFusionModel={(model) =>
                fusion.toggleModel(model.openrouterName || model.name)
              }
              onToggleCompare={toggleCompare}
              isCompared={isCompared}
              comparisonFull={comparison().length >= 3}
              quotesFor={providerQuotes.quotesFor}
              onResetFilters={() => {
                selectCollection("all")
                resetFilters()
                setFilters({ ...filters(), search: "" })
              }}
              selection={{
                model: modelPolicy.policy().model,
                reasoningEffort: modelPolicy.policy().reasoningEffort,
                isPending: modelPolicy.isSaving(),
                pendingModel: modelPolicy.pendingModel(),
                update: modelPolicy.update,
              }}
            />
          </Show>
        </div>
      </div>
      <ModelComparison
        models={comparison()}
        open={comparisonOpen()}
        onOpenChange={setComparisonOpen}
        onRemove={toggleCompare}
        returnFocusTo={comparison().length ? comparisonTrigger : optionsTrigger}
      />
    </div>
  )
}

export default ModelPreferencesModal

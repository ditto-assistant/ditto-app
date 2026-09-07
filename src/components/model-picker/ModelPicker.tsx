import {
  CircleAlert,
  Layers,
  Loader2,
  RefreshCw,
  Search,
  SlidersHorizontal,
} from "lucide-solid"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  JSX,
  on,
  onCleanup,
  onMount,
  Show,
} from "solid-js"
import { toast } from "sonner-solid"
import {
  MAX_FUSION_PANEL_MODELS,
  ModelPolicy,
  normalizeModelPolicy,
  RoutingMode,
} from "@/api/modelPolicy"
import type { LLMModel } from "@/api/services"
import { ModelDetails } from "@/components/model-preferences/ModelDetails"
import { ModelFilters } from "@/components/model-preferences/ModelFilters"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useAllServices } from "@/hooks/useAllServices"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { requestSettings, setSettingsSurfaceTab } from "@/hooks/useHomeScreen"
import {
  useModelCuration,
  useStarModel,
  useUnstarModel,
} from "@/hooks/useModelCuration"
import { useModelDataPolicyWarning } from "@/hooks/useModelDataPolicyWarning"
import { useModelProviderQuotes } from "@/hooks/useModelProviderQuotes"
import { useUser } from "@/hooks/useUser"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { effectivePlanTier } from "@/lib/effective-plan-tier"
import { triggerHaptic, VibrationPatterns } from "@/lib/haptics"
import { groupIntoFamiliesNewestFirst, ModelFamily } from "@/lib/model-families"
import { normalizeReasoningEffortForModel } from "@/lib/model-reasoning"
import { isOpenRouterRoutedModel } from "@/lib/openrouter-models"
import { getPlatformInfo } from "@/lib/platform"
import { installScrollResetGuard } from "@/lib/scroll-reset-guard"
import { cn } from "@/lib/utils"
import { computeEasyModeChips } from "./easy-mode"
import { EasyModeChips } from "./EasyModeChips"
import { FusionPanel } from "./FusionPanel"
import { KeySelector } from "./KeySelector"
import {
  familyId,
  findPolicyModel,
  getBestAccessibleFlavor,
  isExpensiveModel,
  isInFusionPanel,
  modelMatchesPolicyModel,
  modelMatchesSearch,
  modelSlug,
  toggleFusionPanelModel,
} from "./model-picker-utils"
import { ModelRow } from "./ModelRow"
import { ReasoningSlider } from "./ReasoningSlider"
import { RoutingSpectrum } from "./RoutingSpectrum"

export interface ModelPickerFeatures {
  fusion: boolean
  keys: boolean
  routing: boolean
  reasoning: boolean
  filters: boolean
  stars: boolean
}

export interface ModelPickerProps {
  /** Controlled policy value. */
  value: ModelPolicy
  /** Called with the whole next policy (CONTRACT §5). */
  onChange: (next: ModelPolicy) => void
  /** `compact` = quick picker dialog; `full` = Settings page. */
  variant?: "compact" | "full"
  /** Feature toggles; everything is on by default (filters only in `full`). */
  features?: Partial<ModelPickerFeatures>
  /** Restrict the catalog, e.g. Ditto Code only shows tool-capable models. */
  filterModel?: (model: LLMModel) => boolean
  /** Model slug of the in-flight save (shows a spinner on its row). */
  pendingModel?: string
  /** Disables controls while a save is in flight. */
  isSaving?: boolean
  /** Fired after a model row is chosen (the quick picker closes on it). */
  onSelectModel?: (model: LLMModel) => void
  /** Optional content above the search row (e.g. an agent switcher). */
  header?: JSX.Element
  autoFocusSearch?: boolean
  /**
   * Install the scroll-reset guard on the list (default: on). Any query
   * refetch under a Suspense boundary can briefly detach and re-attach the
   * surface (same DOM nodes, scrollTop clamped to 0); the guard restores the
   * user's position. Settings installs its own guards for
   * `[data-scroll-reset-guard]` as well — a second guard is harmless.
   */
  scrollGuard?: boolean
  class?: string
  /** Prefix for row ids used by keyboard navigation. */
  idPrefix?: string
}

const DEFAULT_FEATURES: ModelPickerFeatures = {
  fusion: true,
  keys: true,
  routing: true,
  reasoning: true,
  filters: true,
  stars: true,
}

interface PickerSection {
  id: "starred" | "all"
  title: string
  families: ModelFamily[]
}

function isOpenRouterCatalogModel(model: LLMModel) {
  return model.catalogProvider
    ? model.catalogProvider === "openrouter"
    : model.characterClass === "openrouter"
}

/**
 * The one model picker (CONTRACT §5): search + easy-mode chips + key/routing/
 * fusion controls + reasoning slider above a flat newest-first family list
 * (Starred first). Controlled: it never persists anything itself.
 *
 * Scroll stability: sections/families are memoized from catalog + search +
 * stars only, rows are keyed by stable family objects, and every selection
 * dependent read happens inside `ModelRow` through accessor props, so picking
 * a model re-renders the affected rows in place instead of rebuilding the list.
 */
const NARROW_VIEWPORT_QUERY = "(max-width: 640px)"

/** matchMedia-backed narrow-viewport flag; false where matchMedia is absent (jsdom). */
function useNarrowViewport() {
  const media =
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(NARROW_VIEWPORT_QUERY)
      : null
  const [narrow, setNarrow] = createSignal(media?.matches ?? false)
  if (media) {
    const listener = () => setNarrow(media.matches)
    media.addEventListener("change", listener)
    onCleanup(() => media.removeEventListener("change", listener))
  }
  return narrow
}

export const ModelPicker: Component<ModelPickerProps> = (props) => {
  const t = useT()
  const { isMobile } = getPlatformInfo()
  // On a phone the compact header (keys, routing, fusion, reasoning) would
  // push the list below the fold, so those controls collapse into a single
  // "Options" row until asked for. Viewport-driven so desktop browsers
  // narrowed to phone width behave the same as the native app.
  const narrowViewport = useNarrowViewport()
  const [optionsOpen, setOptionsOpen] = createSignal(false)
  const collapseOptions = () =>
    variant() === "compact" && (isMobile || narrowViewport())
  const hasOptions = () =>
    features().keys ||
    features().routing ||
    features().fusion ||
    features().filters ||
    features().reasoning
  const optionsVisible = () => !collapseOptions() || optionsOpen()
  const variant = () => props.variant ?? "compact"
  const features = (): ModelPickerFeatures => ({
    ...DEFAULT_FEATURES,
    filters: variant() === "full",
    ...props.features,
  })
  const idPrefix = () => props.idPrefix ?? "model-picker"

  const {
    promptModels,
    groupedPromptModels,
    filterOptions,
    promptFilters,
    setPromptFilters,
    isLoadingPromptModels,
    isErrorPromptModels,
    refetchPromptModels,
    hasNextPromptModels,
    isFetchingNextPromptModels,
    fetchNextPromptModels,
  } = useAllServices()

  const userQuery = useUser()
  const userProfile = () => (userQuery.isSuccess ? userQuery.data : undefined)
  const accessTier = () => effectivePlanTier(userProfile())
  const isModelAccessible = (model: LLMModel) =>
    isOpenRouterRoutedModel(model) || model.minimumTier <= accessTier()

  const curation = useModelCuration()
  const starModel = useStarModel()
  const unstarModel = useUnstarModel()
  const starredIds = createMemo(() => {
    const ids = curation.isSuccess ? (curation.data?.starredModelIds ?? []) : []
    return new Set(ids)
  })
  const isStarred = (model: LLMModel) =>
    starredIds().has(modelSlug(model)) || starredIds().has(model.name)

  const { maybeWarnBeforeModelSelect } = useModelDataPolicyWarning()
  const { showConfirmationDialog } = useConfirmationDialog()

  // -------------------------------------------------------------------------
  // Catalog → sections (never depends on the selected model)
  // -------------------------------------------------------------------------
  const [search, setSearch] = createSignal("")
  const needle = () => search().trim().toLowerCase()
  const fusionMode = () => props.value.mode === "fusion"

  const catalogModels = createMemo(() => {
    let models = promptModels()
    if (props.filterModel) models = models.filter(props.filterModel)
    if (fusionMode()) models = models.filter(isOpenRouterCatalogModel)
    return models
  })

  const searchedModels = createMemo(() => {
    const query = needle()
    if (!query) return catalogModels()
    return catalogModels().filter((model) => modelMatchesSearch(model, query))
  })

  const allFamilies = createMemo(() =>
    groupIntoFamiliesNewestFirst(searchedModels())
  )

  const starredFamilies = createMemo(() => {
    if (!features().stars) return []
    const ids = starredIds()
    if (ids.size === 0) return []
    const models = searchedModels().filter(
      (model) => ids.has(modelSlug(model)) || ids.has(model.name)
    )
    return groupIntoFamiliesNewestFirst(models)
  })

  const sections = createMemo<PickerSection[]>(() => {
    const result: PickerSection[] = []
    if (starredFamilies().length > 0) {
      result.push({
        id: "starred",
        title: t(msg("Starred")),
        families: starredFamilies(),
      })
    }
    if (allFamilies().length > 0) {
      result.push({
        id: "all",
        title: needle() ? t(msg("Search results")) : t(msg("All models")),
        families: allFamilies(),
      })
    }
    return result
  })

  const flatFamilies = createMemo(() =>
    sections().flatMap((section) =>
      section.families.map((family) => ({ section: section.id, family }))
    )
  )
  const familyIndexById = createMemo(() => {
    const byId = new Map<string, number>()
    flatFamilies().forEach((entry, index) => {
      byId.set(`${entry.section}:${familyId(entry.family)}`, index)
    })
    return byId
  })

  const easyModeChips = createMemo(() => computeEasyModeChips(catalogModels()))

  const selectedModel = createMemo(() =>
    findPolicyModel(promptModels(), props.value.model)
  )
  // Prefer the exact catalog entry (by backend name) so a model that several
  // catalogs expose under one OpenRouter slug is marked selected once.
  const isSelectedModel = (model: LLMModel) => {
    const selected = selectedModel()
    if (selected) return model.name === selected.name
    return modelMatchesPolicyModel(model, props.value.model)
  }

  // Provider quotes for what is on screen: each family's display flavor plus
  // the selected model.
  const quoteSlugs = createMemo(() => {
    const slugs = flatFamilies().map(({ family }) =>
      modelSlug(
        getBestAccessibleFlavor(family, accessTier(), isModelAccessible)
      )
    )
    const selected = selectedModel()
    if (selected) slugs.push(modelSlug(selected))
    return slugs
  })
  const quotes = useModelProviderQuotes(quoteSlugs)

  // -------------------------------------------------------------------------
  // Selection
  // -------------------------------------------------------------------------
  const emit = (partial: Partial<ModelPolicy>) => {
    props.onChange(normalizeModelPolicy({ ...props.value, ...partial }))
  }

  const applyModel = (model: LLMModel) => {
    triggerHaptic(VibrationPatterns.Success)
    emit({
      model: model.name,
      reasoningEffort: normalizeReasoningEffortForModel(
        model,
        props.value.reasoningEffort
      ),
      fusionModels: props.value.fusionModels.filter(
        (slug) => slug !== modelSlug(model) && slug !== model.name
      ),
    })
    track("model_selected", {
      model: model.name,
      provider: model.provider,
      surface: variant(),
    })
    props.onSelectModel?.(model)
  }

  const confirmExpensiveModel = (model: LLMModel, onConfirm: () => void) => {
    showConfirmationDialog({
      title: t(msg("Expensive model")),
      content: (
        <p class="text-sm text-muted-foreground">
          {t(
            msg(
              "{{name}} costs ${{input}} in / ${{output}} out per million tokens. Use it anyway?"
            ),
            {
              name: model.displayName,
              input: model.costPerMillionInputTokens.toFixed(2),
              output: model.costPerMillionOutputTokens.toFixed(2),
            }
          )}
        </p>
      ),
      confirmLabel: t(msg("Use model")),
      cancelLabel: t(msg("Cancel")),
      onConfirm,
    })
  }

  const selectModel = (model: LLMModel) => {
    if (modelMatchesPolicyModel(model, props.value.model)) {
      props.onSelectModel?.(model)
      return
    }
    const proceed = () =>
      isExpensiveModel(model)
        ? confirmExpensiveModel(model, () => applyModel(model))
        : applyModel(model)
    maybeWarnBeforeModelSelect(model, proceed)
  }

  const togglePanel = (model: LLMModel) => {
    const next = toggleFusionPanelModel(
      props.value,
      model,
      MAX_FUSION_PANEL_MODELS
    )
    if (!next) {
      toast.error(
        t(msg("You can fuse up to {{max}} models"), {
          max: MAX_FUSION_PANEL_MODELS,
        })
      )
      return
    }
    triggerHaptic(VibrationPatterns.Success)
    emit({ fusionModels: next })
  }

  const toggleFusionMode = () => {
    emit({ mode: fusionMode() ? "single" : "fusion" })
  }

  const toggleStar = (model: LLMModel) => {
    const slug = modelSlug(model)
    if (isStarred(model)) unstarModel.mutate(slug)
    else starModel.mutate(slug)
  }

  const handleLocked = () => {
    triggerHaptic(VibrationPatterns.Warning)
    setSettingsSurfaceTab("usage")
    requestSettings()
  }

  const [detailModel, setDetailModel] = createSignal<LLMModel | null>(null)
  const [detailReturnFocusTo, setDetailReturnFocusTo] =
    createSignal<HTMLElement | null>(null)
  const showDetails = (model: LLMModel, anchor: HTMLElement | null) => {
    setDetailReturnFocusTo(anchor)
    setDetailModel(model)
  }

  // -------------------------------------------------------------------------
  // Keyboard navigation from the search box (desktop)
  // -------------------------------------------------------------------------
  const [keyboardIndex, setKeyboardIndex] = createSignal(-1)
  const keyboardFamilyId = (index: number) => `${idPrefix()}-family-${index}`
  createEffect(on([needle, sections], () => setKeyboardIndex(-1)))

  const moveKeyboard = (delta: number) => {
    const count = flatFamilies().length
    if (count === 0) return
    const next =
      keyboardIndex() < 0
        ? delta > 0
          ? 0
          : count - 1
        : keyboardIndex() + delta
    const clamped = Math.max(0, Math.min(count - 1, next))
    setKeyboardIndex(clamped)
    document
      .getElementById(keyboardFamilyId(clamped))
      ?.scrollIntoView({ block: "nearest" })
  }

  const handleSearchKeyDown = (event: KeyboardEvent) => {
    if (isMobile) return
    if (event.key === "ArrowDown") {
      event.preventDefault()
      moveKeyboard(1)
    } else if (event.key === "ArrowUp") {
      event.preventDefault()
      moveKeyboard(-1)
    } else if (event.key === "Enter") {
      const entry = flatFamilies()[keyboardIndex()]
      if (!entry) return
      event.preventDefault()
      const model =
        entry.family.flavors.find((flavor) => isSelectedModel(flavor)) ??
        getBestAccessibleFlavor(entry.family, accessTier(), isModelAccessible)
      if (!isModelAccessible(model)) {
        handleLocked()
        return
      }
      selectModel(model)
    } else if (event.key === "Escape" && keyboardIndex() >= 0) {
      event.preventDefault()
      setKeyboardIndex(-1)
    }
  }

  // -------------------------------------------------------------------------
  // List scrolling: infinite load + scroll-reset guard
  // -------------------------------------------------------------------------
  let listScrollRef: HTMLDivElement | undefined
  let searchInputRef: HTMLInputElement | undefined
  let lastTriggeredHeight = 0
  const handleListScroll = () => {
    const el = listScrollRef
    if (!el) return
    if (!hasNextPromptModels() || isFetchingNextPromptModels()) return
    if (el.scrollHeight <= lastTriggeredHeight) return
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
    if (distanceFromBottom < 240) {
      lastTriggeredHeight = el.scrollHeight
      void fetchNextPromptModels()
    }
  }

  // Eagerly page the catalog in while the picker is mounted so search and the
  // easy-mode chips see the whole list without the user scrolling.
  createEffect(
    on(
      [hasNextPromptModels, isFetchingNextPromptModels, isLoadingPromptModels],
      ([hasNext, isFetchingNext, isLoading]) => {
        if (!hasNext || isFetchingNext || isLoading) return
        void fetchNextPromptModels()
      }
    )
  )

  onMount(() => {
    const shouldGuard = props.scrollGuard ?? true
    if (shouldGuard && listScrollRef) {
      const guard = installScrollResetGuard(listScrollRef)
      onCleanup(() => guard.dispose())
    }
    if (props.autoFocusSearch && !isMobile) {
      requestAnimationFrame(() => searchInputRef?.focus())
    }
  })

  const [filtersOpen, setFiltersOpen] = createSignal(false)

  const showEmpty = () =>
    !isLoadingPromptModels() &&
    sections().length === 0 &&
    !isErrorPromptModels()

  return (
    <div
      class={cn(
        "flex h-full min-h-0 w-full flex-col bg-background text-foreground",
        props.class
      )}
      data-model-picker={variant()}
    >
      <Show when={props.header}>{props.header}</Show>

      {/* Header: search + keys */}
      <div class="flex flex-col gap-2 px-3 pt-3">
        <div class="flex items-center gap-2">
          <div class="relative min-w-0 flex-1">
            <Search
              class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              ref={(el) => (searchInputRef = el)}
              type="search"
              value={search()}
              onInput={(event) => setSearch(event.currentTarget.value)}
              onKeyDown={handleSearchKeyDown}
              placeholder={t(msg("Search models"))}
              aria-label={t(msg("Search models"))}
              role="combobox"
              aria-expanded="true"
              aria-controls={`${idPrefix()}-results`}
              aria-autocomplete="list"
              aria-activedescendant={
                keyboardIndex() >= 0
                  ? keyboardFamilyId(keyboardIndex())
                  : undefined
              }
              autocomplete="off"
              class="h-9 pl-9"
              data-model-picker-search="true"
            />
          </div>
          <Show when={features().keys && !collapseOptions()}>
            <KeySelector
              value={{
                keyMode: props.value.keyMode,
                keyProviders: props.value.keyProviders,
              }}
              onChange={(next) => emit(next)}
              disabled={props.isSaving}
            />
          </Show>
          <Show when={collapseOptions() && hasOptions()}>
            <button
              type="button"
              aria-expanded={optionsOpen()}
              aria-controls={`${idPrefix()}-options`}
              data-model-picker-options-toggle="true"
              class={cn(
                "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                optionsOpen()
                  ? "border-primary/50 bg-primary/10 text-primary"
                  : "border-border text-muted-foreground hover:bg-accent hover:text-foreground"
              )}
              onClick={() => setOptionsOpen((open) => !open)}
            >
              <SlidersHorizontal class="h-3.5 w-3.5" aria-hidden="true" />
              {t(msg("Options"))}
            </button>
          </Show>
        </div>

        <EasyModeChips
          chips={easyModeChips()}
          isSelected={isSelectedModel}
          onSelect={selectModel}
          disabled={props.isSaving}
        />

        <div
          id={`${idPrefix()}-options`}
          class="contents"
          hidden={!optionsVisible()}
        >
          <Show when={features().keys && collapseOptions()}>
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs text-muted-foreground">
                <T>Provider keys</T>
              </span>
              <KeySelector
                value={{
                  keyMode: props.value.keyMode,
                  keyProviders: props.value.keyProviders,
                }}
                onChange={(next) => emit(next)}
                disabled={props.isSaving}
              />
            </div>
          </Show>

          <Show
            when={features().routing || features().fusion || features().filters}
          >
            <div
              class="flex items-center gap-2 overflow-x-auto pb-0.5 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              data-model-picker-controls="true"
            >
              <Show when={features().routing}>
                <RoutingSpectrum
                  value={props.value.routingMode}
                  onChange={(routingMode: RoutingMode) => emit({ routingMode })}
                  disabled={props.isSaving}
                />
              </Show>
              <div class="ml-auto flex shrink-0 items-center gap-1.5">
                <Show when={features().fusion}>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={fusionMode()}
                    aria-label={t(msg("Fusion mode"))}
                    title={t(
                      msg(
                        "Ask several models at once and synthesize their answers"
                      )
                    )}
                    data-fusion-toggle="true"
                    disabled={props.isSaving}
                    class={cn(
                      "inline-flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors",
                      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60",
                      fusionMode()
                        ? "border-primary/60 bg-primary/10 text-foreground"
                        : "border-border text-muted-foreground hover:bg-accent hover:text-foreground"
                    )}
                    onClick={toggleFusionMode}
                  >
                    <Layers class="h-3.5 w-3.5" aria-hidden="true" />
                    {t(msg("Fusion"))}
                  </button>
                </Show>
                <Show when={features().filters}>
                  <button
                    type="button"
                    aria-pressed={filtersOpen()}
                    aria-controls={`${idPrefix()}-filters`}
                    aria-label={t(msg("Filters"))}
                    data-model-filters-toggle="true"
                    class={cn(
                      "inline-flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors",
                      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      filtersOpen()
                        ? "border-primary/60 bg-primary/10 text-foreground"
                        : "border-border text-muted-foreground hover:bg-accent hover:text-foreground"
                    )}
                    onClick={() => setFiltersOpen((open) => !open)}
                  >
                    <SlidersHorizontal class="h-3.5 w-3.5" aria-hidden="true" />
                    {t(msg("Filters"))}
                  </button>
                </Show>
              </div>
            </div>
          </Show>

          <Show when={features().reasoning}>
            <ReasoningSlider
              model={selectedModel()}
              value={props.value.reasoningEffort}
              onChange={(reasoningEffort) => emit({ reasoningEffort })}
              disabled={props.isSaving}
            />
          </Show>
        </div>

        <Show when={features().fusion && fusionMode()}>
          <FusionPanel
            policy={props.value}
            models={promptModels()}
            onRemove={(slug) =>
              emit({
                fusionModels: props.value.fusionModels.filter(
                  (entry) => entry !== slug
                ),
              })
            }
            disabled={props.isSaving}
          />
        </Show>

        <Show when={features().filters && filtersOpen()}>
          <div
            id={`${idPrefix()}-filters`}
            class="rounded-lg border border-border bg-muted/20 p-2"
            data-model-picker-filters="true"
          >
            <ModelFilters
              activeFilters={promptFilters()}
              setActiveFilters={setPromptFilters}
              filterType="prompt"
              filterOptions={filterOptions()}
              groupedModels={groupedPromptModels()}
              orientation="horizontal"
            />
          </div>
        </Show>
      </div>

      {/* List */}
      <div
        ref={(el) => (listScrollRef = el)}
        id={`${idPrefix()}-results`}
        role="listbox"
        aria-label={t(msg("Models"))}
        onScroll={handleListScroll}
        class="mt-2 min-h-0 flex-1 overflow-y-auto px-2 pb-3"
        style={{ "-webkit-overflow-scrolling": "touch" }}
        data-model-list-scroll="true"
        data-scroll-reset-guard
      >
        <For each={sections()}>
          {(section) => (
            <section
              class="mb-2"
              aria-labelledby={`${idPrefix()}-section-${section.id}`}
              data-model-picker-section={section.id}
            >
              <h3
                id={`${idPrefix()}-section-${section.id}`}
                class="sticky top-0 z-10 bg-background/95 px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground backdrop-blur"
              >
                {section.title}
              </h3>
              <div class="flex flex-col gap-0.5">
                <For each={section.families}>
                  {(family) => {
                    const index = () =>
                      familyIndexById().get(
                        `${section.id}:${familyId(family)}`
                      ) ?? -1
                    return (
                      <ModelRow
                        id={keyboardFamilyId(index())}
                        family={family}
                        keyboardHighlighted={keyboardIndex() === index()}
                        isSelectedModel={isSelectedModel}
                        fusionMode={() => features().fusion && fusionMode()}
                        isInPanel={(model) =>
                          isInFusionPanel(props.value, model)
                        }
                        pendingModel={() => props.pendingModel}
                        isStarred={isStarred}
                        showStar={features().stars}
                        userTier={accessTier()}
                        isModelAccessible={isModelAccessible}
                        quotesFor={quotes.quotesFor}
                        onSelect={selectModel}
                        onTogglePanel={togglePanel}
                        onToggleStar={toggleStar}
                        onLocked={handleLocked}
                        onShowDetails={showDetails}
                      />
                    )
                  }}
                </For>
              </div>
            </section>
          )}
        </For>

        <Show when={isLoadingPromptModels() && sections().length === 0}>
          <div
            class="flex items-center justify-center gap-2 px-3 py-8 text-sm text-muted-foreground"
            role="status"
            aria-live="polite"
          >
            <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
            {t(msg("Loading models…"))}
          </div>
        </Show>
        <Show when={isFetchingNextPromptModels() && sections().length > 0}>
          <div
            class="flex items-center justify-center gap-2 px-3 py-2 text-xs text-muted-foreground"
            role="status"
            aria-live="polite"
          >
            <Loader2 class="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            {t(msg("Loading more models…"))}
          </div>
        </Show>
        <Show when={showEmpty()}>
          <p class="px-3 py-8 text-center text-sm text-muted-foreground">
            {needle()
              ? t(msg("No models match “{{query}}”"), {
                  query: search().trim(),
                })
              : t(msg("No models available"))}
          </p>
        </Show>
        <Show when={isErrorPromptModels() && sections().length === 0}>
          <div class="flex flex-col items-center gap-2 px-3 py-8 text-center text-sm text-muted-foreground">
            <CircleAlert class="h-5 w-5 text-destructive" aria-hidden="true" />
            <span>{t(msg("Couldn't load the model catalog."))}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void refetchPromptModels()}
            >
              <RefreshCw class="h-3.5 w-3.5" aria-hidden="true" />
              {t(msg("Retry"))}
            </Button>
          </div>
        </Show>
      </div>

      <ModelDetails
        model={detailModel()}
        isOpen={!!detailModel()}
        onClose={() => setDetailModel(null)}
        returnFocusTo={detailReturnFocusTo()}
      />
    </div>
  )
}

export default ModelPicker

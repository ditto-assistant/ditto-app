import {
  ArrowLeft,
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
  JSX,
  on,
  onCleanup,
  onMount,
  Show,
} from "solid-js"
import { Key } from "@solid-primitives/keyed"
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
import { useModelIndex } from "@/hooks/useModelIndex"
import { useModelProviderQuotes } from "@/hooks/useModelProviderQuotes"
import { useUser } from "@/hooks/useUser"
import { msg, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { effectivePlanTier } from "@/lib/effective-plan-tier"
import { triggerHaptic, VibrationPatterns } from "@/lib/haptics"
import {
  compareFamiliesNewestFirst,
  groupIntoFamiliesNewestFirst,
  ModelFamily,
} from "@/lib/model-families"
import { normalizeReasoningEffortForModel } from "@/lib/model-reasoning"
import { isOpenRouterRoutedModel } from "@/lib/openrouter-models"
import { getPlatformInfo } from "@/lib/platform"
import { installScrollResetGuard } from "@/lib/scroll-reset-guard"
import { cn } from "@/lib/utils"
import { computeEasyModeChips, lineOfFamily } from "./easy-mode"
import { EasyModeChips } from "./EasyModeChips"
import { FusionPanel } from "./FusionPanel"
import { KeySelector } from "./KeySelector"
import {
  buildCanonicalResolver,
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
import { ModelPickerErrorBoundary } from "./ModelPickerErrorBoundary"
import { ModelRow } from "./ModelRow"
import { ReasoningControl } from "./ReasoningSlider"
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
  /** A save is in flight (shown as a status hint; controls stay usable because
   * saves are optimistic and ordered). */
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
  /** Durable identity for `<Key>` (same as `id`). */
  key: string
  title: string
  families: ModelFamily[]
}

/** One section of the line view: a family with each tier as its own row. */
interface LineSection {
  id: string
  /** Durable identity for `<Key>` (the family key). */
  key: string
  familyKey: string
  title: string
  /** The family label, shown next to "Latest" on the first section. */
  subtitle?: string
  rows: ModelFamily[]
}

function isOpenRouterCatalogModel(model: LLMModel) {
  return model.catalogProvider
    ? model.catalogProvider === "openrouter"
    : model.characterClass === "openrouter"
}

/** One picker row per tier: a single-flavor family named after the model. */
function tierRow(family: ModelFamily, flavor: LLMModel): ModelFamily {
  return {
    ...family,
    key: `${family.key}:${modelSlug(flavor)}`,
    name: flavor.index?.displayName || flavor.displayName,
    flavors: [flavor],
    inferredFlavorLabels: undefined,
    aliases: family.aliases?.[flavor.name]
      ? { [flavor.name]: family.aliases[flavor.name] }
      : undefined,
  }
}

const CONTROL_BUTTON_CLASS =
  "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"

const controlButtonState = (active: boolean) =>
  active
    ? "border-primary/60 bg-primary/10 text-foreground"
    : "border-border text-muted-foreground hover:bg-accent hover:text-foreground"

/**
 * The one model picker (CONTRACT §5, R2.2): search · Keys · Fusion on the
 * first row, Cheap · Balanced · Fast · Reasoning on the second, product-line
 * quick picks, then a flat newest-first family list (Starred first) grouped
 * by model maker with tier/variant pills. Tapping a line chip opens the line
 * view (Latest family first) on top of the list. Controlled: it never
 * persists anything itself.
 *
 * Scroll stability: sections/families are memoized from catalog + search +
 * stars only, rows are keyed by stable family objects, and every selection
 * dependent read happens inside `ModelRow` through accessor props, so picking
 * a model re-renders the affected rows in place instead of rebuilding the
 * list. The line view overlays the main list (visibility, not unmount) so
 * going back lands on the same scroll position.
 */
const ModelPickerInner: Component<ModelPickerProps> = (props) => {
  const t = useT()
  const { isMobile } = getPlatformInfo()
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

  // -------------------------------------------------------------------------
  // Canonical identity (CONTRACT R2.1/R2.2): stars, panel membership and the
  // selection all key on the index canonical id so one model reads the same
  // on every inference provider; legacy stored ids resolve through aliases.
  // -------------------------------------------------------------------------
  const modelIndex = useModelIndex()
  const indexData = () => (modelIndex.isSuccess ? modelIndex.data : undefined)
  const resolveCanonical = createMemo(() =>
    buildCanonicalResolver(promptModels(), indexData())
  )
  const canonicalOf = (model: LLMModel) => resolveCanonical()(modelSlug(model))

  const curation = useModelCuration()
  const starModel = useStarModel()
  const unstarModel = useUnstarModel()
  const starredIds = createMemo(() => {
    const ids = curation.isSuccess ? (curation.data?.starredModelIds ?? []) : []
    const resolve = resolveCanonical()
    return new Set(ids.map((id) => resolve(id)))
  })
  /**
   * A star belongs to the family, not to one tier of it (R2.2): starring
   * "Claude 5" must not split Sonnet away from Opus in the Starred section,
   * and the star on a row has to read back as filled whichever tier the row
   * happens to display. Any starred flavor marks the whole family.
   */
  const isFamilyStarred = (family: ModelFamily) =>
    family.flavors.some((flavor) => starredIds().has(canonicalOf(flavor)))

  const { maybeWarnBeforeModelSelect } = useModelDataPolicyWarning()
  const { showConfirmationDialog } = useConfirmationDialog()

  // -------------------------------------------------------------------------
  // Catalog → sections (never depends on the selected model)
  // -------------------------------------------------------------------------
  const [search, setSearch] = createSignal("")
  const needle = () => search().trim().toLowerCase()
  // A memo, not a plain accessor: `catalogModels` reads it, so a bare
  // accessor made every policy change (a key toggle, the reasoning slider)
  // re-run the catalog filter, allocate a new array and re-group the whole
  // catalog — ~45ms per tap in the Fusion/Ditto Code variants that filter.
  const fusionMode = createMemo(() => props.value.mode === "fusion")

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

  /** Every family in the (unsearched) catalog; drives the quick pick lines. */
  const catalogFamilies = createMemo(() =>
    groupIntoFamiliesNewestFirst(catalogModels())
  )

  const allFamilies = createMemo(() => {
    const query = needle()
    if (!query) return catalogFamilies()
    return groupIntoFamiliesNewestFirst(searchedModels(), { search: query })
  })

  // Whole families, not just the starred tier: the Starred section shows the
  // same row (all its tier pills) the model list shows.
  const starredFamilies = createMemo(() => {
    if (!features().stars) return []
    if (starredIds().size === 0) return []
    return allFamilies().filter(isFamilyStarred)
  })

  const nextSections = createMemo<PickerSection[]>(() => {
    const result: PickerSection[] = []
    if (starredFamilies().length > 0) {
      result.push({
        id: "starred",
        key: "starred",
        title: t(msg("Starred")),
        families: starredFamilies(),
      })
    }
    if (allFamilies().length > 0) {
      result.push({
        id: "all",
        key: "all",
        title: needle() ? t(msg("Search results")) : t(msg("All models")),
        families: allFamilies(),
      })
    }
    return result
  })

  const flatFamilies = createMemo(() =>
    nextSections().flatMap((section) =>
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

  const easyModeChips = createMemo(() =>
    computeEasyModeChips(catalogModels(), catalogFamilies(), indexData())
  )

  // -------------------------------------------------------------------------
  // Line view (CONTRACT R2.2): a product line's families newest first, each
  // tier as its own row. Overlays the main list so its scroll survives.
  // -------------------------------------------------------------------------
  const [activeLine, setActiveLine] = createSignal<string | null>(null)
  let lineScrollRef: HTMLDivElement | undefined

  const openLine = (line: string) => {
    setActiveLine((current) => (current === line ? null : line))
    if (lineScrollRef) lineScrollRef.scrollTop = 0
  }
  const closeLine = () => setActiveLine(null)

  // Typing a search leaves the line view: results always show in the main list.
  createEffect(
    on(
      needle,
      (query) => {
        if (query) setActiveLine(null)
      },
      { defer: true }
    )
  )

  const lineFamilies = createMemo<ModelFamily[]>(() => {
    const line = activeLine()
    if (!line) return []
    const families = catalogFamilies().filter(
      (family) => lineOfFamily(family) === line
    )
    // Prefer the backend's family order for the line; fall back to release
    // recency (then generation) for families the index does not know.
    const order = new Map<string, number>()
    indexData()
      ?.lines.find((entry) => entry.line === line)
      ?.families.forEach((family, index) => order.set(family.familyKey, index))
    return families.sort((a, b) => {
      const aOrder = order.get(a.key)
      const bOrder = order.get(b.key)
      if (aOrder !== undefined && bOrder !== undefined) return aOrder - bOrder
      if (aOrder !== undefined) return -1
      if (bOrder !== undefined) return 1
      return compareFamiliesNewestFirst(a, b)
    })
  })

  const nextLineSections = createMemo<LineSection[]>(() =>
    lineFamilies().map((family, index) => ({
      id: index === 0 ? "latest" : family.key,
      key: family.key,
      familyKey: family.key,
      title: index === 0 ? t(msg("Latest")) : family.name,
      subtitle: index === 0 ? family.name : undefined,
      rows: family.flavors.map((flavor) => tierRow(family, flavor)),
    }))
  )

  // `<For>` keys by object reference and every catalog refetch allocates fresh
  // family objects, so a plain `<For>` would tear down every row (losing an
  // open details dialog, a focused star button or the keyboard highlight) on
  // each background refresh. `<Key>` keeps the row for an unchanged `key`
  // (`index.familyKey`, else `provider:name`) and pushes new metadata through
  // the item signal instead.
  //
  // This must NOT be a `createStore` + `reconcile`: the store would wrap the
  // very catalog objects these memos read, so writing it invalidated the memos
  // that produce it and the update queue looped until Solid threw its bare
  // runaway-update Error (caught by the boundary as a blank picker).
  const sections = nextSections
  const lineSections = nextLineSections

  const selectedModel = createMemo(() =>
    findPolicyModel(promptModels(), props.value.model)
  )
  const selectedCanonical = createMemo(() => {
    const selected = selectedModel()
    if (selected) return canonicalOf(selected)
    return props.value.model ? resolveCanonical()(props.value.model) : ""
  })
  // One canonical model is marked selected once, whichever provider row the
  // policy happens to hold (rows already merge providers per canonical id).
  const isSelectedModel = (model: LLMModel) => {
    const canonical = selectedCanonical()
    if (canonical) return canonicalOf(model) === canonical
    return modelMatchesPolicyModel(model, props.value.model)
  }
  const isPendingModel = (model: LLMModel) => {
    const pending = props.pendingModel
    if (!pending) return false
    return (
      resolveCanonical()(pending) === canonicalOf(model) ||
      modelMatchesPolicyModel(model, pending)
    )
  }

  // Provider quotes for what is on screen: each family's display flavor, the
  // line view rows and the selected model.
  const quoteSlugs = createMemo(() => {
    const slugs = flatFamilies().map(({ family }) =>
      canonicalOf(
        getBestAccessibleFlavor(family, accessTier(), isModelAccessible)
      )
    )
    for (const section of nextLineSections()) {
      for (const row of section.rows) slugs.push(canonicalOf(row.flavors[0]))
    }
    const selected = selectedModel()
    if (selected) slugs.push(canonicalOf(selected))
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
    const canonical = canonicalOf(model)
    const resolve = resolveCanonical()
    emit({
      model: model.name,
      reasoningEffort: normalizeReasoningEffortForModel(
        model,
        props.value.reasoningEffort
      ),
      fusionModels: props.value.fusionModels.filter(
        (slug) => slug !== model.name && resolve(slug) !== canonical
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

  const isInPanel = (model: LLMModel) =>
    isInFusionPanel(props.value, model, resolveCanonical())

  const togglePanel = (model: LLMModel) => {
    const next = toggleFusionPanelModel(
      props.value,
      model,
      MAX_FUSION_PANEL_MODELS,
      resolveCanonical()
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

  // Stars are stored per model id, so un-starring a family clears every
  // flavor of it that was starred (including ones starred before stars became
  // family-wide); starring records the flavor the row is showing.
  const toggleStar = (family: ModelFamily) => {
    const starred = family.flavors.filter((flavor) =>
      starredIds().has(canonicalOf(flavor))
    )
    if (starred.length > 0) {
      for (const flavor of starred) unstarModel.mutate(canonicalOf(flavor))
      return
    }
    starModel.mutate(
      canonicalOf(
        getBestAccessibleFlavor(family, accessTier(), isModelAccessible)
      )
    )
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
      if (activeLine()) closeLine()
      moveKeyboard(1)
    } else if (event.key === "ArrowUp") {
      event.preventDefault()
      if (activeLine()) closeLine()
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
    } else if (event.key === "Escape" && activeLine()) {
      event.preventDefault()
      closeLine()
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

  // Eagerly page the catalog in while the picker is mounted so search, the
  // quick picks and the line view see the whole list without scrolling.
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

  // Every param is an accessor: `<Key>` hands the row a signal, so reading it
  // inside the JSX prop getters is what lets new catalog metadata (prices,
  // flavors) reach a retained row instead of being frozen at first render.
  const renderRow = (
    family: () => ModelFamily,
    id?: () => string,
    highlighted?: () => boolean
  ) => (
    <ModelRow
      id={id?.()}
      family={family()}
      keyboardHighlighted={highlighted?.()}
      isSelectedModel={isSelectedModel}
      fusionMode={() => features().fusion && fusionMode()}
      isInPanel={isInPanel}
      isPendingModel={isPendingModel}
      isStarred={isFamilyStarred}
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

  return (
    <div
      class={cn(
        "flex h-full min-h-0 w-full flex-col bg-background text-foreground",
        props.class
      )}
      data-model-picker={variant()}
    >
      <Show when={props.header}>{props.header}</Show>

      <div class="flex flex-col gap-2 px-3 pt-3">
        {/* Row 1: search · Keys · Fusion */}
        <div class="flex items-center gap-2" data-model-picker-primary="true">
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
          <Show when={features().keys}>
            <KeySelector
              value={{
                keyMode: props.value.keyMode,
                keyProviders: props.value.keyProviders,
              }}
              onChange={(next) => emit(next)}
            />
          </Show>
          <Show when={features().fusion}>
            <button
              type="button"
              role="switch"
              aria-checked={fusionMode()}
              aria-label={t(msg("Fusion mode"))}
              title={t(
                msg("Ask several models at once and synthesize their answers")
              )}
              data-fusion-toggle="true"
              class={cn(CONTROL_BUTTON_CLASS, controlButtonState(fusionMode()))}
              onClick={toggleFusionMode}
            >
              <Layers class="h-3.5 w-3.5" aria-hidden="true" />
              <span class="whitespace-nowrap">
                {fusionMode() && props.value.fusionModels.length > 0
                  ? t(msg("Fusion · {{count}}"), {
                      count: props.value.fusionModels.length,
                    })
                  : t(msg("Fusion"))}
              </span>
            </button>
          </Show>
        </div>

        {/* Row 2: Cheap · Balanced · Fast · Reasoning (· Filters in full) */}
        <Show
          when={
            features().routing || features().reasoning || features().filters
          }
        >
          <div
            class="flex items-center gap-2 overflow-x-auto pb-0.5 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            data-model-picker-controls="true"
          >
            <Show when={features().routing}>
              <RoutingSpectrum
                value={props.value.routingMode}
                onChange={(routingMode: RoutingMode) => emit({ routingMode })}
              />
            </Show>
            <div class="ml-auto flex shrink-0 items-center gap-1.5">
              <Show when={features().reasoning}>
                <ReasoningControl
                  model={selectedModel()}
                  value={props.value.reasoningEffort}
                  onChange={(reasoningEffort) => emit({ reasoningEffort })}
                />
              </Show>
              <Show when={features().filters}>
                <button
                  type="button"
                  aria-pressed={filtersOpen()}
                  aria-controls={`${idPrefix()}-filters`}
                  aria-label={t(msg("Filters"))}
                  data-model-filters-toggle="true"
                  class={cn(
                    CONTROL_BUTTON_CLASS,
                    controlButtonState(filtersOpen())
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

        <EasyModeChips
          chips={easyModeChips()}
          isSelected={isSelectedModel}
          onSelect={selectModel}
          activeLine={activeLine}
          onOpenLine={openLine}
        />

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

      {/* Lists: the main list stays mounted (and keeps its scroll) under the
          line view, which overlays it while a line chip is active. */}
      {/* The wrapper is itself a flex column and the list is its flex-1 /
          min-h-0 child: a percentage height here would resolve to `auto`
          whenever the dialog only has a max-height (desktop), and the list
          would grow past the footer instead of scrolling. */}
      <div
        class="relative mt-2 flex min-h-0 flex-1 flex-col"
        data-model-list-frame="true"
      >
        <div
          ref={(el) => (listScrollRef = el)}
          id={`${idPrefix()}-results`}
          role="listbox"
          aria-label={t(msg("Models"))}
          aria-hidden={activeLine() ? "true" : undefined}
          onScroll={handleListScroll}
          class={cn(
            "min-h-0 flex-1 overflow-y-auto px-2 pb-3",
            activeLine() && "invisible"
          )}
          style={{ "-webkit-overflow-scrolling": "touch" }}
          data-model-list-scroll="true"
          data-scroll-reset-guard
        >
          <Key each={sections()} by="key">
            {(sectionItem) => (
              <section
                class="mb-2"
                aria-labelledby={`${idPrefix()}-section-${sectionItem().id}`}
                data-model-picker-section={sectionItem().id}
              >
                <h3
                  id={`${idPrefix()}-section-${sectionItem().id}`}
                  class="sticky top-0 z-10 bg-background/95 px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground backdrop-blur"
                >
                  {sectionItem().title}
                </h3>
                <div class="flex flex-col gap-0.5">
                  <Key each={sectionItem().families} by="key">
                    {(familyItem) => {
                      const index = () =>
                        familyIndexById().get(
                          `${sectionItem().id}:${familyId(familyItem())}`
                        ) ?? -1
                      return renderRow(
                        familyItem,
                        () => keyboardFamilyId(index()),
                        () => keyboardIndex() === index()
                      )
                    }}
                  </Key>
                </div>
              </section>
            )}
          </Key>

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
              <CircleAlert
                class="h-5 w-5 text-destructive"
                aria-hidden="true"
              />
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

        <Show when={activeLine()}>
          {(line) => (
            <div
              ref={(el) => (lineScrollRef = el)}
              class="absolute inset-0 flex flex-col overflow-y-auto bg-background px-2 pb-3"
              style={{ "-webkit-overflow-scrolling": "touch" }}
              role="region"
              aria-label={t(msg("{{line}} models"), { line: line() })}
              data-line-view={line()}
            >
              <div class="sticky top-0 z-10 flex items-center gap-1 bg-background/95 py-1 backdrop-blur">
                <button
                  type="button"
                  class="inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  aria-label={t(msg("Back to all models"))}
                  data-line-back="true"
                  onClick={closeLine}
                >
                  <ArrowLeft class="h-4 w-4" aria-hidden="true" />
                  {t(msg("All models"))}
                </button>
                <h3 class="min-w-0 flex-1 truncate px-1 text-sm font-semibold">
                  {line()}
                </h3>
              </div>
              <Key each={lineSections()} by="key">
                {(sectionItem) => (
                  <section
                    class="mb-2"
                    aria-labelledby={`${idPrefix()}-line-${sectionItem().id}`}
                    data-line-section={sectionItem().id}
                    data-family-key={sectionItem().familyKey}
                  >
                    <h4
                      id={`${idPrefix()}-line-${sectionItem().id}`}
                      class="flex items-baseline gap-1.5 px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground"
                    >
                      <span>{sectionItem().title}</span>
                      <Show when={sectionItem().subtitle}>
                        <span class="font-medium normal-case tracking-normal text-foreground">
                          {sectionItem().subtitle}
                        </span>
                      </Show>
                    </h4>
                    <div class="flex flex-col gap-0.5">
                      <Key each={sectionItem().rows} by="key">
                        {(rowItem) => renderRow(rowItem)}
                      </Key>
                    </div>
                  </section>
                )}
              </Key>
              <Show when={lineSections().length === 0}>
                <div
                  class="flex items-center justify-center gap-2 px-3 py-8 text-sm text-muted-foreground"
                  role="status"
                  aria-live="polite"
                >
                  <Show
                    when={
                      isLoadingPromptModels() || isFetchingNextPromptModels()
                    }
                    fallback={t(msg("No {{line}} models available"), {
                      line: line(),
                    })}
                  >
                    <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
                    {t(msg("Loading models…"))}
                  </Show>
                </div>
              </Show>
            </div>
          )}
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

/**
 * The one model picker. Wraps {@link ModelPickerInner} in its own error
 * boundary so a render fault in the catalog tree stays inside the picker
 * instead of reaching the host surface's boundary (the composer dialog is
 * portalled, but Portal children stay in the owner tree).
 */
export const ModelPicker: Component<ModelPickerProps> = (props) => (
  <ModelPickerErrorBoundary surface={props.variant ?? "compact"}>
    <ModelPickerInner {...props} />
  </ModelPickerErrorBoundary>
)

export default ModelPicker

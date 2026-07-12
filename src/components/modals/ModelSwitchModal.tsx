import {
  Check,
  CircleAlert,
  Info,
  Layers,
  Loader2,
  Lock,
  RefreshCw,
  Search,
  Star,
} from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  on,
  onCleanup,
  Show,
} from "solid-js"
import { toast } from "sonner-solid"
import { MAX_FUSION_MODELS } from "@/api/fusion"
import { LLMModel } from "@/api/services"
import { ModelDetails } from "@/components/model-preferences/ModelDetails"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useAllServices } from "@/hooks/useAllServices"
import { requestSettings, setSettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import {
  useModelCuration,
  useStarModel,
  useUnstarModel,
} from "@/hooks/useModelCuration"
import { useFusionModels } from "@/hooks/useFusionModels"
import { useModelDataPolicyWarning } from "@/hooks/useModelDataPolicyWarning"
import { useModelPreferences } from "@/hooks/useModelPreferences"
import { useUser } from "@/hooks/useUser"
import { track } from "@/lib/analytics"
import { effectivePlanTier } from "@/lib/effective-plan-tier"
import { HapticPattern, triggerHaptic, VibrationPatterns } from "@/lib/haptics"
import { restoreFocusAfterModalClose } from "@/lib/modal-accessibility"
import {
  expandModelsToFamilies,
  getBestFlavor,
  getModelFamilyProLayout,
  groupIntoFamilies,
  groupIntoFamiliesNewestFirst,
  ModelFamily,
  modelFamilyBaseFlavor,
  modelFamilyDefaultFlavors,
  modelFamilyFlavorForProMode,
  modelFamilyFlavorLabel,
} from "@/lib/model-families"
import { isOpenRouterRoutedModel } from "@/lib/openrouter-models"
import { getPlatformInfo } from "@/lib/platform"
import {
  PROVIDER_CATALOG_ORDER,
  ProviderCatalogID,
  providerCatalogLabel,
} from "@/lib/provider-catalogs"
import { cn } from "@/lib/utils"
import { getModelIcon, VENDOR_COLORS } from "@/lib/vendor-utils"
import { Vendor } from "@/types/llm"

const LONG_PRESS_DURATION = 400
const PROVIDER_ORDER = [
  "google",
  "openai",
  "anthropic",
  "xai",
  "mistral",
  "meta",
  "cerebras",
  "moonshotai",
  "deepseek",
  "qwen",
  "nvidia",
  "bytedance",
  "inception",
  "zhipu",
]

/** Output cost threshold ($/M tokens) above which a model gets the "expensive" treatment */
const EXPENSIVE_OUTPUT_COST_THRESHOLD = 50
const DEFAULT_DITTO_PICK_IDS = [
  "google/gemini-3.1-flash-lite",
  "google/gemini-3.1-pro-preview-customtools",
  "openai/gpt-5.4-mini",
  "kimi-k2.6",
  "grok-4.3",
  "openai/gpt-5.4",
  "openai/gpt-5.5",
]
const PROVIDER_FILTER_ORDER = PROVIDER_CATALOG_ORDER

type ProviderFilterID = ProviderCatalogID

function isOpenRouterCatalogModel(model: LLMModel) {
  return model.catalogProvider
    ? model.catalogProvider === "openrouter"
    : model.characterClass === "openrouter" || !!model.openrouterName
}

interface ModelSwitchModalProps {
  isOpen: boolean
  onClose: () => void
  returnFocusTo?: HTMLElement | null
}

/**
 * Quick model switch modal — family-based picker.
 *
 * - Clicking a family row selects the best flavor for your tier
 *   (stays open if family has multiple flavors so you can refine).
 * - Clicking a specific flavor pill selects it and closes.
 * - Pro/expensive flavors are styled red and trigger a cost warning.
 */
export function ModelSwitchModal(props: ModelSwitchModalProps) {
  const {
    promptModels,
    isLoadingPromptModels,
    isErrorPromptModels,
    refetchPromptModels,
    hasNextPromptModels,
    isFetchingNextPromptModels,
    fetchNextPromptModels,
  } = useAllServices()
  const modelPrefs = useModelPreferences()
  const fusion = useFusionModels()
  const modelCuration = useModelCuration()
  const starModel = useStarModel()
  const unstarModel = useUnstarModel()
  const { maybeWarnBeforeModelSelect } = useModelDataPolicyWarning()
  const userQuery = useUser()
  const { showConfirmationDialog } = useConfirmationDialog()
  const { isMobile } = getPlatformInfo()
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)")
  let contentRef: HTMLDivElement | undefined
  let listScrollRef: HTMLDivElement | undefined
  // Guard: only re-fire the autoscroll trigger once the list has actually
  // grown. Without this, sitting at the bottom while pages stream in keeps
  // tripping the distance-from-bottom check and the picker races through
  // every remaining page.
  let lastTriggeredHeight = 0
  const handleListScroll = () => {
    const el = listScrollRef
    if (!el) return
    if (!hasNextPromptModels() || isFetchingNextPromptModels()) return
    if (el.scrollHeight <= lastTriggeredHeight) return
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
    if (distanceFromBottom < 240) {
      lastTriggeredHeight = el.scrollHeight
      fetchNextPromptModels()
    }
  }

  const [detailModel, setDetailModel] = createSignal<LLMModel | null>(null)
  const [detailReturnFocusTo, setDetailReturnFocusTo] =
    createSignal<HTMLElement | null>(null)
  // Brief highlight on newly selected model for feedback animation
  const [justSelected, setJustSelected] = createSignal<string | null>(null)
  const [search, setSearch] = createSignal("")
  const [isEagerLoadingModels, setIsEagerLoadingModels] = createSignal(false)
  const [activeProviderFilter, setActiveProviderFilter] =
    createSignal<ProviderFilterID>("openrouter")

  const userProfile = () => (userQuery.isPending ? undefined : userQuery.data)
  const accessTier = () => effectivePlanTier(userProfile())
  const currentModelName = () => modelPrefs.preferences?.mainModel
  const pickerModels = createMemo(() => {
    const models = promptModels()
    if (!fusion.enabled()) return models
    return models.filter(isOpenRouterCatalogModel)
  })

  const providerFilterOptions = createMemo(() => {
    const counts = new Map<ProviderCatalogID, number>()
    for (const model of pickerModels()) {
      const source = catalogSourceForModel(model)
      counts.set(source, (counts.get(source) ?? 0) + 1)
    }
    if (fusion.enabled()) {
      return [
        {
          id: "openrouter" as const,
          label: providerCatalogLabel("openrouter"),
          count: counts.get("openrouter") ?? 0,
        },
      ]
    }
    return PROVIDER_FILTER_ORDER.map((id) => ({
      id,
      label: providerCatalogLabel(id),
      count: counts.get(id) ?? 0,
    })).filter((option) => option.count > 0)
  })

  createEffect(() => {
    if (fusion.enabled() && activeProviderFilter() !== "openrouter") {
      setActiveProviderFilter("openrouter")
      return
    }
    const available = new Set(
      providerFilterOptions().map((option) => option.id)
    )
    if (!available.has(activeProviderFilter())) {
      setActiveProviderFilter(providerFilterOptions()[0]?.id ?? "openrouter")
    }
  })

  const filteredPickerModels = createMemo(() =>
    pickerModels().filter(
      (model) => catalogSourceForModel(model) === activeProviderFilter()
    )
  )

  createEffect(
    on(
      () => [
        props.isOpen,
        hasNextPromptModels(),
        isFetchingNextPromptModels(),
        isLoadingPromptModels(),
      ],
      ([isOpen, hasNext, isFetchingNext, isLoading]) => {
        if (!isOpen || !hasNext || isFetchingNext || isLoading) {
          if (!hasNext && !isFetchingNext) setIsEagerLoadingModels(false)
          return
        }
        setIsEagerLoadingModels(true)
        void fetchNextPromptModels()
      }
    )
  )
  const isModelAccessible = (model: LLMModel) => {
    if (isOpenRouterRoutedModel(model)) {
      return true
    }
    return model.minimumTier <= accessTier()
  }

  const modelById = createMemo(() => {
    const byId = new Map<string, LLMModel>()
    for (const model of filteredPickerModels()) {
      byId.set(model.name, model)
      if (model.openrouterName) byId.set(model.openrouterName, model)
    }
    return byId
  })

  const starredModelIds = createMemo(() =>
    modelCuration.isPending ? [] : (modelCuration.data?.starredModelIds ?? [])
  )

  const starredModelIdSet = createMemo(() => new Set(starredModelIds()))

  const dittoPickModelIds = createMemo(() => {
    const picks = modelCuration.isPending
      ? []
      : (modelCuration.data?.dittoPicks ?? [])
    if (picks.length === 0) return DEFAULT_DITTO_PICK_IDS
    return [...picks]
      .sort((a, b) => a.rank - b.rank)
      .map((pick) => pick.modelId)
  })

  // The single top-ranked pick we surface as "Recommended" so newcomers have a
  // safe default to reach for. Resolves the first pick id that maps to a known
  // model and exposes its canonical name for FamilyRow matching.
  const recommendedModelName = createMemo(() => {
    const byId = modelById()
    for (const pickId of dittoPickModelIds()) {
      const model = byId.get(pickId)
      if (model) return model.name
    }
    return undefined
  })

  const pickerSections = createMemo(() => {
    const models = filteredPickerModels()
    if (!models.length) return []

    const needle = search().trim().toLowerCase()
    if (needle) {
      const matchingModels = models.filter((model) =>
        modelMatchesSearch(model, needle)
      )
      return [
        {
          title: "Search Results",
          families: groupIntoFamiliesNewestFirst(matchingModels),
        },
      ].filter((section) => section.families.length > 0)
    }

    const favorites = modelsForIds(starredModelIds(), modelById())
    const byId = modelById()
    const favoritedNames = new Set(favorites.map((m) => m.name))
    const dittoPickIdsWithoutFavorites = dittoPickModelIds().filter(
      (pickId) => {
        const model = byId.get(pickId)
        if (!model) return true
        return !favoritedNames.has(model.name)
      }
    )
    const dittoPicks = modelsForIds(dittoPickIdsWithoutFavorites, byId)
    const main = currentModelName()
    const mainModel = main ? modelById().get(main) : undefined
    const listsCoverCurrent =
      !mainModel ||
      modelListedInStarOrPickLists(
        mainModel,
        starredModelIds(),
        dittoPickModelIds()
      )
    const inUseModels =
      mainModel && !listsCoverCurrent
        ? modelsForIds([mainModel.name], modelById())
        : []

    const sections: Array<{ title: string; families: ModelFamily[] }> = []
    const listedModelIds = new Set<string>()
    const catalogFamilies = groupIntoFamilies(models)
    const appendSection = (
      title: string,
      sectionModels: LLMModel[],
      sortFn: (models: LLMModel[]) => ModelFamily[] = sortedFamiliesForModels
    ) => {
      const expandedModels = expandModelsToFamilies(
        sectionModels,
        catalogFamilies
      )
      const unlistedModels = expandedModels.filter(
        (model) => !listedModelIds.has(model.name)
      )
      for (const model of unlistedModels) listedModelIds.add(model.name)
      const families = sortFn(unlistedModels)
      if (families.length > 0) sections.push({ title, families })
    }

    appendSection("In use", inUseModels)
    appendSection("Favorites", favorites)
    appendSection("Ditto Picks", dittoPicks)
    appendSection(
      "Latest Models",
      models.filter((model) => !listedModelIds.has(model.name)),
      groupIntoFamiliesNewestFirst
    )

    return sections
  })

  const isModelStarred = (model: LLMModel) =>
    starredModelIdSet().has(model.openrouterName || model.name)

  const toggleStar = (model: LLMModel) => {
    const modelId = model.openrouterName || model.name
    if (isModelStarred(model)) {
      unstarModel.mutate(modelId)
      return
    }
    starModel.mutate(modelId)
  }

  const hasLockedModels = () =>
    pickerSections().some((section) =>
      section.families.some((f) => f.flavors.some((m) => !isModelAccessible(m)))
    )

  // Select model without closing — used when family has multiple flavors
  const selectModel = (model: LLMModel) => {
    if (model.name === currentModelName()) return
    track("settings", { action: "update", context: "model" })
    triggerHaptic(VibrationPatterns.Success)
    modelPrefs.updatePreferences({ mainModel: model.name })

    // Brief highlight animation
    setJustSelected(model.name)
    if (!reducedMotion()) {
      setTimeout(() => setJustSelected(null), 600)
    } else {
      setJustSelected(null)
    }
  }

  const requestModelSelection = (model: LLMModel) => {
    maybeWarnBeforeModelSelect(model, () => selectModel(model))
  }

  // The OpenRouter slug used as a model's identity in a fusion panel. Matches
  // the star feature so panels persist as valid OpenRouter slugs (the backend
  // feeds these straight into OpenRouter's Fusion analysis_models).
  const fusionSlug = (model: LLMModel) => model.openrouterName || model.name

  // Fusion mode: toggle a model in/out of the blended set. Rejected with a
  // toast when adding would exceed the cap.
  const toggleFusionModel = (model: LLMModel) => {
    triggerHaptic(VibrationPatterns.Success)
    const applied = fusion.toggleModel(fusionSlug(model))
    if (!applied) {
      toast.error(`You can fuse up to ${MAX_FUSION_MODELS} models`)
    }
  }

  const handleLocked = () => {
    triggerHaptic(VibrationPatterns.Warning)
    props.onClose()
    setSettingsSurfaceTab("usage")
    requestSettings()
  }

  // Show cost warning for expensive models before selecting
  const confirmExpensiveModel = (model: LLMModel, onConfirm: () => void) => {
    const inputCost = model.costPerMillionInputTokens.toFixed(2)
    const outputCost = model.costPerMillionOutputTokens.toFixed(2)

    showConfirmationDialog({
      title: "Expensive Model",
      content: (
        <div class="space-y-3">
          <div class="flex items-center gap-2 text-red-500">
            <CircleAlert class="w-5 h-5 shrink-0" />
            <span class="font-semibold">
              {model.displayName} is extremely expensive
            </span>
          </div>
          <div class="text-sm text-muted-foreground space-y-1">
            <div>
              Input: <span class="font-mono">${inputCost}</span> / million
              tokens
            </div>
            <div>
              Output: <span class="font-mono">${outputCost}</span> / million
              tokens
            </div>
          </div>
          <p class="text-sm text-muted-foreground">
            Each message with this model will cost significantly more than
            standard options.
          </p>
        </div>
      ),
      confirmLabel: "Switch Anyway",
      cancelLabel: "Cancel",
      variant: "destructive",
      onConfirm,
    })
  }

  return (
    <>
      <Dialog
        open={props.isOpen}
        onOpenChange={(open) => !open && props.onClose()}
      >
        <DialogContent
          ref={(element: HTMLDivElement) => {
            contentRef = element
          }}
          hideCloseButton={isMobile}
          tabIndex={-1}
          onOpenAutoFocus={(event) => {
            if (!isMobile) return
            event.preventDefault()
            requestAnimationFrame(() => contentRef?.focus())
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            restoreFocusAfterModalClose(props.returnFocusTo)
          }}
          class={cn(
            "flex flex-col gap-0 p-0 overflow-hidden",
            isMobile
              ? "fixed bottom-0 left-0 right-0 top-auto max-h-[70dvh] w-full max-w-none rounded-t-2xl rounded-b-none border-t translate-x-0 translate-y-0"
              : "max-w-lg max-h-[60vh]"
          )}
          style={
            isMobile
              ? {
                  "max-height":
                    "min(70dvh, calc(100dvh - env(keyboard-inset-height, 0px) - env(safe-area-inset-top, 0px) - 12px))",
                  "padding-bottom":
                    "calc(env(safe-area-inset-bottom) + env(keyboard-inset-height, 0px))",
                }
              : undefined
          }
        >
          <DialogHeader class="gap-0 space-y-0 px-4 py-3 border-b sticky top-0 bg-background z-10">
            <DialogTitle class="text-base font-semibold">Models</DialogTitle>
          </DialogHeader>
          <div class="border-b bg-background px-3 py-2.5">
            <div class="relative">
              <Search class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search()}
                onInput={(event) => setSearch(event.currentTarget.value)}
                placeholder="Search models"
                autocomplete="off"
                autocapitalize="none"
                inputmode="search"
                class="h-9 pl-9"
              />
            </div>
            <div
              class="mt-2 flex gap-1.5 overflow-x-auto pb-0.5"
              aria-label="Filter models by provider"
            >
              <For each={providerFilterOptions()}>
                {(option) => (
                  <button
                    type="button"
                    aria-pressed={activeProviderFilter() === option.id}
                    onClick={() => setActiveProviderFilter(option.id)}
                    class={cn(
                      "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors",
                      "focus:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                      activeProviderFilter() === option.id
                        ? "border-primary bg-primary text-primary-foreground shadow-sm"
                        : "border-border bg-muted/20 text-muted-foreground hover:bg-muted hover:text-foreground"
                    )}
                  >
                    <span aria-hidden="true" class="h-3.5 w-3.5">
                      {getModelIcon(option.id, option.id, "h-3.5 w-3.5")}
                    </span>
                    <span>{option.label}</span>
                    <span
                      class={cn(
                        "tabular-nums",
                        activeProviderFilter() === option.id
                          ? "text-primary-foreground/75"
                          : "text-muted-foreground/75"
                      )}
                    >
                      {option.count}
                    </span>
                  </button>
                )}
              </For>
            </div>
            <Show when={activeProviderFilter() === "openrouter"}>
              <div class="mt-2 flex items-center gap-1.5">
                <button
                  type="button"
                  role="switch"
                  aria-checked={fusion.enabled()}
                  aria-label="Toggle Fusion mode"
                  onClick={() => {
                    triggerHaptic(VibrationPatterns.Success)
                    fusion.setEnabled(!fusion.enabled())
                  }}
                  class={cn(
                    "flex min-w-0 flex-1 items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left transition-colors",
                    "focus:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                    fusion.enabled()
                      ? "border-primary/40 bg-linear-to-r from-primary/10 to-primary/5"
                      : "border-border bg-muted/30 hover:bg-muted/50"
                  )}
                >
                  <div class="flex min-w-0 items-center gap-2.5">
                    <div
                      class={cn(
                        "flex h-8 w-8 shrink-0 items-center justify-center rounded-md transition-colors",
                        fusion.enabled()
                          ? "bg-primary text-primary-foreground"
                          : "bg-muted text-muted-foreground"
                      )}
                    >
                      <Layers class="h-4 w-4" />
                    </div>
                    <div class="min-w-0">
                      <div class="flex items-center gap-2 text-sm font-medium">
                        <span>Fusion</span>
                        <Show when={fusion.enabled()}>
                          <span
                            class="rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary tabular-nums"
                            aria-live="polite"
                          >
                            {fusion.count()} / {MAX_FUSION_MODELS}
                          </span>
                        </Show>
                      </div>
                      <div class="truncate text-[11px] text-muted-foreground">
                        Blend up to {MAX_FUSION_MODELS} models into one answer
                      </div>
                    </div>
                  </div>
                  {/* Visual-only toggle — the whole rectangle is the hitbox. The
                      off state uses muted-foreground (not bg-input) so it stays
                      visible across all themes. */}
                  <span
                    aria-hidden="true"
                    class={cn(
                      "inline-flex h-5 w-9 shrink-0 items-center rounded-full border-2 border-transparent transition-colors",
                      fusion.enabled() ? "bg-primary" : "bg-muted-foreground/40"
                    )}
                  >
                    <span
                      class={cn(
                        "block h-4 w-4 rounded-full bg-background shadow-lg transition-transform",
                        fusion.enabled() ? "translate-x-4" : "translate-x-0"
                      )}
                    />
                  </span>
                </button>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      aria-label="What is Fusion?"
                      class="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    >
                      <Info class="h-4 w-4" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent class="max-w-[220px]">
                    Blend multiple models into one answer — slower, but combines
                    their strengths for tougher questions.
                  </TooltipContent>
                </Tooltip>
              </div>
            </Show>
            <Show when={isEagerLoadingModels() || isFetchingNextPromptModels()}>
              <div class="mt-2 flex items-center gap-1.5 px-1 text-[11px] text-muted-foreground">
                <Loader2 class="h-3 w-3 animate-spin" />
                <span>Loading more models for search</span>
              </div>
            </Show>
          </div>

          <div
            ref={(el) => (listScrollRef = el)}
            onScroll={handleListScroll}
            class="flex-1 overflow-y-auto overscroll-contain"
          >
            <Show
              when={!isLoadingPromptModels()}
              fallback={
                <div class="flex items-center justify-center py-12">
                  <Loader2 class="h-6 w-6 animate-spin text-muted-foreground" />
                </div>
              }
            >
              <Show
                when={!isErrorPromptModels()}
                fallback={
                  <div
                    class="flex flex-col items-center justify-center gap-3 py-12 px-6 text-center"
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
                <Show
                  when={pickerSections().length > 0}
                  fallback={
                    <div class="flex items-center justify-center py-12 px-6 text-center text-sm text-muted-foreground">
                      <Show
                        when={!isLoadingPromptModels()}
                        fallback={
                          <span class="inline-flex items-center gap-2">
                            <Loader2 class="h-4 w-4 animate-spin" />
                            Loading models...
                          </span>
                        }
                      >
                        No matching models.
                      </Show>
                    </div>
                  }
                >
                  <div class="py-1.5 px-2 flex flex-col gap-1">
                    <For each={pickerSections()}>
                      {(section) => (
                        <section class="space-y-1">
                          <div class="px-3 pb-1.5 pt-2.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                            {section.title}
                          </div>
                          <For each={section.families}>
                            {(family) => (
                              <FamilyRow
                                family={family}
                                currentModelName={currentModelName()}
                                recommendedModelName={recommendedModelName()}
                                userTier={accessTier()}
                                isModelAccessible={isModelAccessible}
                                isPending={modelPrefs.isPending}
                                pendingModel={modelPrefs.pendingModel}
                                justSelected={justSelected()}
                                fusionEnabled={fusion.enabled()}
                                isInFusion={(model) =>
                                  fusion.isModelInFusion(fusionSlug(model))
                                }
                                reasoningEffort={
                                  modelPrefs.preferences?.reasoningEffort ?? ""
                                }
                                isStarred={isModelStarred}
                                onToggleStar={toggleStar}
                                onReasoningChange={(effort) => {
                                  modelPrefs.updatePreferences({
                                    reasoningEffort: effort as any,
                                  })
                                }}
                                onSelectPill={(name) => {
                                  const model = family.flavors.find(
                                    (f) => f.name === name
                                  )
                                  if (!model) return
                                  if (!isModelAccessible(model)) {
                                    handleLocked()
                                    return
                                  }
                                  if (fusion.enabled()) {
                                    toggleFusionModel(model)
                                    return
                                  }
                                  if (isExpensiveModel(model)) {
                                    confirmExpensiveModel(model, () =>
                                      requestModelSelection(model)
                                    )
                                    return
                                  }
                                  requestModelSelection(model)
                                }}
                                onSelectDefault={() => {
                                  const best = getBestAccessibleFlavor(
                                    family,
                                    accessTier(),
                                    isModelAccessible
                                  )
                                  if (!isModelAccessible(best)) {
                                    handleLocked()
                                    return
                                  }
                                  if (fusion.enabled()) {
                                    toggleFusionModel(best)
                                    return
                                  }
                                  if (isExpensiveModel(best)) {
                                    confirmExpensiveModel(best, () =>
                                      requestModelSelection(best)
                                    )
                                    return
                                  }
                                  requestModelSelection(best)
                                }}
                                onLongPress={(model, returnFocusTarget) => {
                                  setDetailReturnFocusTo(returnFocusTarget)
                                  setDetailModel(model)
                                }}
                              />
                            )}
                          </For>
                        </section>
                      )}
                    </For>
                    <Show
                      when={
                        isFetchingNextPromptModels() && !isEagerLoadingModels()
                      }
                    >
                      <div
                        class="mx-1 mt-1 flex items-center justify-center gap-2 px-3 py-2 text-sm text-muted-foreground"
                        role="status"
                        aria-live="polite"
                      >
                        <Loader2 class="h-4 w-4 animate-spin" />
                        <span>Loading more models</span>
                      </div>
                    </Show>
                  </div>
                  <Show when={hasLockedModels()}>
                    <div class="border-t bg-muted/30 px-4 py-3 text-xs text-muted-foreground">
                      Add credits to unlock stronger non-OpenRouter models and
                      variants.
                    </div>
                  </Show>
                </Show>
              </Show>
            </Show>
          </div>
        </DialogContent>
      </Dialog>

      <ModelDetails
        model={detailModel()}
        isOpen={!!detailModel()}
        onClose={() => setDetailModel(null)}
        returnFocusTo={detailReturnFocusTo()}
      />
    </>
  )
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function isExpensiveModel(model: LLMModel): boolean {
  return model.costPerMillionOutputTokens >= EXPENSIVE_OUTPUT_COST_THRESHOLD
}

function modelMatchesSearch(model: LLMModel, needle: string) {
  return [
    model.name,
    model.openrouterName || "",
    model.displayName,
    model.description,
    model.provider,
    model.modelFamilyDisplayName,
    model.modelFlavor,
  ]
    .join(" ")
    .toLowerCase()
    .includes(needle)
}

function catalogSourceForModel(model: LLMModel): ProviderCatalogID {
  if (model.catalogProvider) return model.catalogProvider
  return "openrouter"
}

function sourceLabelForModel(model: LLMModel) {
  return providerCatalogLabel(catalogSourceForModel(model))
}

function modelCostLabel(model: LLMModel) {
  if (isExplicitlyFreeModel(model)) return "Free"
  if (!hasPositiveModelPricing(model)) return ""
  return `${pricePerMillionLabel(model.costPerMillionInputTokens)}/M in · ${pricePerMillionLabel(model.costPerMillionOutputTokens)}/M out`
}

function hasPositiveModelPricing(model: LLMModel) {
  return (
    model.hasCatalogPricing === true ||
    model.costPerMillionInputTokens > 0 ||
    model.costPerMillionOutputTokens > 0
  )
}

function isExplicitlyFreeModel(model: LLMModel) {
  return model.modelFlavor === "Free"
}

function pricePerMillionLabel(value: number) {
  if (value === 0) return "$0"
  if (value < 0.01) return `<$0.01`
  if (value < 1) return `$${value.toFixed(2)}`
  return `$${value.toFixed(value % 1 === 0 ? 0 : 2)}`
}

function modelBadges(model: LLMModel) {
  const badges = [sourceLabelForModel(model)]
  if (model.catalogProvider && model.catalogProvider !== "openrouter") {
    // Native provider route: Ditto's key billed in Ditto tokens, or the
    // user's own key (BYOK) when they've added one.
    badges.push("Direct")
  }
  if (model.catalogProvider === "chutes") {
    badges.push("TEE")
  } else if (model.zeroDataRetentionSupported === true) {
    badges.push("ZDR")
  }
  if ((model.maxReasoningLevel ?? 0) > 0) badges.push("Reasoning")
  return badges
}

function modelsForIds(modelIds: string[], modelById: Map<string, LLMModel>) {
  const seen = new Set<string>()
  const models: LLMModel[] = []

  for (const modelId of modelIds) {
    const model = modelById.get(modelId)
    if (!model || seen.has(model.name)) continue
    seen.add(model.name)
    models.push(model)
  }

  return models
}

function modelListedInStarOrPickLists(
  model: LLMModel,
  starredIds: string[],
  pickIds: string[]
) {
  const ids = new Set([model.name, model.openrouterName].filter(Boolean))
  for (const id of starredIds) {
    if (ids.has(id)) return true
  }
  for (const id of pickIds) {
    if (ids.has(id)) return true
  }
  return false
}

function sortedFamiliesForModels(models: LLMModel[]) {
  return groupIntoFamilies(models).sort((a, b) => {
    const aP = PROVIDER_ORDER.indexOf(a.provider)
    const bP = PROVIDER_ORDER.indexOf(b.provider)
    if (aP !== bP) {
      return (
        (aP === -1 ? PROVIDER_ORDER.length : aP) -
        (bP === -1 ? PROVIDER_ORDER.length : bP)
      )
    }
    const aMax = Math.max(...a.flavors.map((f) => f.intelligenceLevel))
    const bMax = Math.max(...b.flavors.map((f) => f.intelligenceLevel))
    return bMax - aMax
  })
}

function getBestAccessibleFlavor(
  family: ModelFamily,
  userTier: number,
  isModelAccessible: (model: LLMModel) => boolean
): LLMModel {
  const defaultFlavors = modelFamilyDefaultFlavors(family)
  const accessible = defaultFlavors.filter(isModelAccessible)
  if (accessible.length === 0) return getBestFlavor(family, userTier)
  const affordable = accessible.filter((f) => !isExpensiveModel(f))
  if (affordable.length > 0) return affordable[affordable.length - 1]
  return accessible[0]
}

// ---------------------------------------------------------------------------
// FamilyRow
// ---------------------------------------------------------------------------

interface FamilyRowProps {
  family: ModelFamily
  currentModelName: string | undefined
  recommendedModelName: string | undefined
  userTier: number
  isModelAccessible: (model: LLMModel) => boolean
  isPending: boolean
  pendingModel: string | undefined
  justSelected: string | null
  fusionEnabled: boolean
  isInFusion: (model: LLMModel) => boolean
  reasoningEffort: string
  isStarred: (model: LLMModel) => boolean
  onToggleStar: (model: LLMModel) => void
  onReasoningChange: (effort: string) => void
  onSelectPill: (name: string) => void
  onSelectDefault: () => void
  onLongPress: (model: LLMModel, returnFocusTo: HTMLElement | null) => void
}

function FamilyRow(props: FamilyRowProps) {
  const provider = () => props.family.provider as Vendor
  const { isMobile } = getPlatformInfo()

  const isActiveFamily = () =>
    props.family.flavors.some((f) => f.name === props.currentModelName)

  // Only the section that actually holds the top pick's flavor shows the badge,
  // since flavors are deduped across sections — so it appears exactly once.
  const isRecommendedFamily = () =>
    !!props.recommendedModelName &&
    props.family.flavors.some((f) => f.name === props.recommendedModelName)

  // In fusion mode the row "header" represents the best/displayed flavor, so it
  // reads as selected when that flavor is part of the fusion set.
  const isFusedFamily = () =>
    props.fusionEnabled && props.isInFusion(displayModel())

  const isHighlighted = () =>
    props.fusionEnabled ? isFusedFamily() : isActiveFamily()

  const activeFlavor = () =>
    props.family.flavors.find((f) => f.name === props.currentModelName)

  const hasFlavors = () => props.family.flavors.length > 1

  // A complete set such as Sol/Sol Pro, Terra/Terra Pro, and Luna/Luna Pro
  // is easier to scan as one variant axis plus a separate Pro mode. Fusion
  // keeps every model visible because its pills are independent checkboxes.
  const proVariantLayout = () =>
    props.fusionEnabled ? null : getModelFamilyProLayout(props.family)

  const visibleFlavors = () =>
    proVariantLayout()?.baseFlavors || props.family.flavors

  const selectedBaseFlavor = () => {
    const selected = activeFlavor()
    const layout = proVariantLayout()
    return selected && layout
      ? modelFamilyBaseFlavor(layout, selected)
      : selected
  }

  const isProSelected = () => {
    const selected = activeFlavor()
    const layout = proVariantLayout()
    return !!selected && !!layout?.baseFlavorByProName.has(selected.name)
  }

  const displayModel = () =>
    activeFlavor() ||
    getBestAccessibleFlavor(
      props.family,
      props.userTier,
      props.isModelAccessible
    )

  const toggleProMode = () => {
    const layout = proVariantLayout()
    if (!layout) return
    const baseFlavor =
      selectedBaseFlavor() || modelFamilyBaseFlavor(layout, displayModel())
    const target = modelFamilyFlavorForProMode(
      layout,
      baseFlavor,
      !isProSelected()
    )
    props.onSelectPill(target.name)
  }

  // Long press handling
  let longPressTimer: ReturnType<typeof setTimeout> | null = null
  let isLongPress = false
  let longPressTarget: HTMLButtonElement | null = null

  const handlePointerDown = (event: PointerEvent) => {
    if (!isMobile) return
    isLongPress = false
    longPressTarget = event.currentTarget as HTMLButtonElement
    longPressTimer = setTimeout(() => {
      isLongPress = true
      triggerHaptic(HapticPattern.Medium)
      props.onLongPress(displayModel(), longPressTarget)
    }, LONG_PRESS_DURATION)
  }

  const clearLongPress = () => {
    if (longPressTimer) {
      clearTimeout(longPressTimer)
      longPressTimer = null
    }
    longPressTarget = null
  }

  const handleClick = () => {
    if (isMobile && isLongPress) {
      isLongPress = false
      return
    }
    props.onSelectDefault()
  }

  onCleanup(clearLongPress)

  const isPendingInFamily = () =>
    props.isPending &&
    props.family.flavors.some((f) => f.name === props.pendingModel)

  return (
    <div
      class={cn(
        "rounded-lg border border-transparent transition-all",
        isHighlighted()
          ? props.fusionEnabled
            ? "border-primary/50 bg-accent ring-1 ring-inset ring-primary/40"
            : "border-primary/20 bg-accent"
          : "hover:border-border hover:bg-accent/25"
      )}
    >
      {/* Family header — click to select default flavor (or toggle in fusion) */}
      <div class="flex items-center">
        <button
          type="button"
          onClick={handleClick}
          onPointerDown={handlePointerDown}
          onPointerUp={clearLongPress}
          onPointerLeave={clearLongPress}
          onPointerCancel={clearLongPress}
          class="flex min-w-0 flex-1 items-center gap-3 px-3 py-2.5 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-lg"
          role={props.fusionEnabled ? "checkbox" : undefined}
          aria-checked={props.fusionEnabled ? isFusedFamily() : undefined}
          aria-label={
            props.fusionEnabled
              ? `${isFusedFamily() ? "Remove" : "Add"} ${props.family.name} ${
                  isFusedFamily() ? "from" : "to"
                } fusion`
              : `Select ${props.family.name}`
          }
        >
          {/* Provider icon */}
          <div
            class="w-8 h-8 rounded-md flex items-center justify-center shrink-0 p-1.5 shadow-sm"
            aria-hidden="true"
            style={{
              "background-color": VENDOR_COLORS[provider()] || "var(--muted)",
            }}
          >
            {getModelIcon(
              props.family.flavors[0].displayName,
              provider(),
              "text-primary-foreground"
            )}
          </div>

          {/* Family name */}
          <div class="flex-1 min-w-0">
            <div class="flex items-center gap-2 pr-1">
              <span class="font-medium truncate">{props.family.name}</span>
              <Show when={isRecommendedFamily()}>
                <span class="shrink-0 rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                  Recommended
                </span>
              </Show>
              <Show when={isExpensiveModel(displayModel())}>
                <span class="shrink-0 rounded bg-destructive/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-destructive">
                  High cost
                </span>
              </Show>
            </div>
            <div class="mt-1 flex min-w-0 flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
              <For each={modelBadges(displayModel())}>
                {(badge) => (
                  <span class="rounded bg-muted px-1.5 py-0.5 leading-none">
                    {badge}
                  </span>
                )}
              </For>
              <Show when={modelCostLabel(displayModel())}>
                {(costLabel) => <span class="tabular-nums">{costLabel()}</span>}
              </Show>
            </div>

            <Show
              when={!hasFlavors() && !props.isModelAccessible(displayModel())}
            >
              <div class="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground">
                <Lock class="h-3 w-3" />
                Add credits to unlock
              </div>
            </Show>
          </div>

          {/* Active indicator */}
          <div class="flex-shrink-0 w-5 h-5">
            <Show
              when={props.fusionEnabled}
              fallback={
                <Show when={isActiveFamily()}>
                  <Show
                    when={!isPendingInFamily()}
                    fallback={
                      <Loader2 class="h-5 w-5 animate-spin text-primary" />
                    }
                  >
                    <Check class="h-5 w-5 text-primary" />
                  </Show>
                </Show>
              }
            >
              <span
                class={cn(
                  "flex h-5 w-5 items-center justify-center rounded-full border transition-colors",
                  isFusedFamily()
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-muted-foreground/40 text-transparent"
                )}
              >
                <Check class="h-3.5 w-3.5" />
              </span>
            </Show>
          </div>
        </button>
        <button
          type="button"
          class="mr-2 flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          aria-pressed={props.isStarred(displayModel())}
          aria-label={
            props.isStarred(displayModel())
              ? `Remove ${displayModel().displayName} from favorites`
              : `Add ${displayModel().displayName} to favorites`
          }
          onClick={(event) => {
            event.stopPropagation()
            props.onToggleStar(displayModel())
          }}
        >
          <Star
            class={cn(
              "h-4 w-4",
              props.isStarred(displayModel()) && "fill-current text-amber-500"
            )}
          />
        </button>
      </div>

      {/* Flavor pills — always visible for multi-flavor families */}
      <Show when={hasFlavors()}>
        <div
          class="flex flex-wrap items-center gap-1.5 px-3 pb-2.5 -mt-0.5"
          role="group"
          aria-label={`${props.family.name} variants`}
        >
          <div
            class="flex flex-wrap items-center gap-1.5"
            role={props.fusionEnabled ? "group" : "radiogroup"}
            aria-label={`${props.family.name} primary variants`}
          >
            <For each={visibleFlavors()}>
              {(flavor) => {
                const flavorLabel = () =>
                  modelFamilyFlavorLabel(props.family, flavor)
                const targetFlavor = () => {
                  const layout = proVariantLayout()
                  return layout
                    ? modelFamilyFlavorForProMode(
                        layout,
                        flavor,
                        isProSelected()
                      )
                    : flavor
                }
                // In fusion mode a pill reflects membership in the fusion set;
                // otherwise it reflects the primary variant, while the Pro
                // toggle represents the secondary axis.
                const isSelected = () =>
                  props.fusionEnabled
                    ? props.isInFusion(flavor)
                    : selectedBaseFlavor()?.name === flavor.name
                const isPending = () =>
                  !props.fusionEnabled &&
                  props.isPending &&
                  props.pendingModel === targetFlavor().name
                const accessible = () => props.isModelAccessible(targetFlavor())
                const expensive = () => isExpensiveModel(targetFlavor())
                const isJustSelected = () =>
                  !props.fusionEnabled &&
                  props.justSelected === targetFlavor().name

                return (
                  <button
                    type="button"
                    role={props.fusionEnabled ? "checkbox" : "radio"}
                    aria-checked={isSelected()}
                    aria-label={`${props.family.name} ${modelFamilyFlavorLabel(
                      props.family,
                      targetFlavor()
                    )}`}
                    title={targetFlavor().displayName}
                    onClick={(e: MouseEvent) => {
                      e.stopPropagation()
                      props.onSelectPill(targetFlavor().name)
                    }}
                    class={cn(
                      "flex items-center rounded-md whitespace-nowrap",
                      "px-2.5 py-1 text-xs font-medium",
                      "focus:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                      "transition-all duration-200",
                      isJustSelected() &&
                        "scale-110 shadow-md motion-reduce:scale-100 motion-reduce:shadow-none",
                      expensive() && !isSelected()
                        ? accessible()
                          ? "bg-destructive/10 text-destructive hover:bg-destructive/20 border border-destructive/20"
                          : "bg-destructive/5 text-destructive/50 border border-destructive/10"
                        : isSelected()
                          ? expensive() && !props.fusionEnabled
                            ? "bg-destructive text-destructive-foreground shadow-sm"
                            : "bg-primary text-primary-foreground shadow-sm ring-1 ring-primary/60"
                          : accessible()
                            ? "bg-muted text-foreground hover:bg-muted-foreground/20"
                            : "bg-muted/50 text-muted-foreground/50"
                    )}
                  >
                    <Show when={props.fusionEnabled && isSelected()}>
                      <Check class="mr-1 h-3 w-3" />
                    </Show>
                    <Show when={isPending()}>
                      <Loader2 class="w-3 h-3 animate-spin mr-1" />
                    </Show>
                    {flavorLabel()}
                    <Show when={!accessible()}>
                      <Lock class="w-2.5 h-2.5 ml-1" />
                    </Show>
                  </button>
                )
              }}
            </For>
          </div>

          <Show when={proVariantLayout()}>
            <button
              type="button"
              role="switch"
              aria-checked={isProSelected()}
              aria-label={`Use ${props.family.name} Pro variants`}
              onClick={(event) => {
                event.stopPropagation()
                toggleProMode()
              }}
              class={cn(
                "inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium transition-colors",
                "focus:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                isProSelected()
                  ? "bg-primary/10 text-primary ring-1 ring-inset ring-primary/40"
                  : "bg-muted text-muted-foreground hover:bg-muted-foreground/20 hover:text-foreground"
              )}
            >
              <span>Pro</span>
              <span
                aria-hidden="true"
                class={cn(
                  "inline-flex h-4 w-7 shrink-0 items-center rounded-full border-2 border-transparent transition-colors",
                  isProSelected() ? "bg-primary" : "bg-muted-foreground/40"
                )}
              >
                <span
                  class={cn(
                    "block h-3 w-3 rounded-full bg-background shadow-sm transition-transform",
                    isProSelected() ? "translate-x-3" : "translate-x-0"
                  )}
                />
              </span>
            </button>
          </Show>
        </div>
      </Show>

      {/* Reasoning effort control — shown when active model supports reasoning */}
      <Show
        when={
          !props.fusionEnabled &&
          isActiveFamily() &&
          displayModel().maxReasoningLevel > 0
        }
      >
        <div class="flex items-center gap-2 px-3 pb-2.5 -mt-0.5">
          <span class="flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
            Reasoning
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label="What is reasoning effort?"
                  class="flex items-center justify-center rounded text-muted-foreground transition-colors hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  onClick={(e) => e.stopPropagation()}
                >
                  <Info class="h-3 w-3" />
                </button>
              </TooltipTrigger>
              <TooltipContent class="max-w-[220px]">
                More effort = slower but more thorough answers. Higher levels
                cost more.
              </TooltipContent>
            </Tooltip>
          </span>
          <div class="flex gap-1.5 sm:gap-0.5">
            <For
              each={REASONING_LEVELS.slice(0, displayModel().maxReasoningLevel)}
            >
              {(level) => (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    props.onReasoningChange(
                      props.reasoningEffort === level.value ? "" : level.value
                    )
                  }}
                  class={cn(
                    "rounded font-medium transition-all",
                    "px-3 py-1.5 text-xs sm:px-2 sm:py-0.5 sm:text-[10px]",
                    "focus:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                    props.reasoningEffort === level.value
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-muted-foreground hover:text-foreground hover:bg-muted-foreground/20"
                  )}
                  aria-pressed={props.reasoningEffort === level.value}
                >
                  {level.label}
                </button>
              )}
            </For>
          </div>
        </div>
      </Show>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const REASONING_LEVELS = [
  { value: "minimal", label: "Min" },
  { value: "low", label: "Low" },
  { value: "medium", label: "Med" },
  { value: "high", label: "High" },
  { value: "xhigh", label: "Max" },
] as const

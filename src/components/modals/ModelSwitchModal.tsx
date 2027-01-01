import { queryData } from "@/lib/queryData"
import {
  ChevronDown,
  CircleAlert,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
  snapshot,
} from "solid-js"
import { toast } from "@/lib/toast"
import { MAX_FUSION_MODELS } from "@/api/fusion"
import { LLMModel } from "@/api/services"
import { ModelDetails } from "@/components/model-preferences/ModelDetails"
import { ModelBillingSource } from "@/components/model-preferences/ModelBillingSource"
import { AutoModelControl } from "@/components/model-preferences/AutoModelControl"
import { TrajectoryControl } from "@/components/model-preferences/TrajectoryControl"
import { FusionModeControl } from "@/components/model-preferences/FusionModeControl"
import {
  getBestAccessibleFlavor,
  isExpensiveModel,
  ModelFamilyRow,
} from "@/components/model-preferences/ModelFamilyRow"
import { Button } from "@/components/ui/button"
import {
  createDialogFailure,
  DialogFailure,
} from "@/components/ui/DialogFailure"
import { Input } from "@/components/ui/input"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { msg, T, useT, Var } from "@/i18n"
import { useAllServices } from "@/hooks/useAllServices"
import { requestSettings, setSettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { openProviderKeys } from "@/lib/providerKeys"
import { settingsHeld } from "@/lib/settingsHold"
import { useProviderKeysInSetup } from "@/components/onboarding/conversationalOnboardingState"
import {
  useInboxFirstSetup,
  useSetupAssignmentPending,
} from "@/components/onboarding/setupVariant"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import {
  useModelCuration,
  useStarModel,
  useUnstarModel,
} from "@/hooks/useModelCuration"
import {
  type AgentModelTarget,
  useAgentModel,
  useSaveAgentModel,
} from "@/hooks/useAgentModel"
import { useAutoModel } from "@/hooks/useAutoModel"
import { useFusionModels } from "@/hooks/useFusionModels"
import { DEFAULT_MANUAL_REASONING } from "@/constants"
import { useModelDataPolicyWarning } from "@/hooks/useModelDataPolicyWarning"
import { useModelPreferences } from "@/hooks/useModelPreferences"
import { useUser } from "@/hooks/useUser"
import { useResourceBilling } from "@/hooks/useResourceBilling"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { manualModelAccess } from "@/api/billingResources"
import { useSavedKeys } from "@/hooks/useKeyStorage"
import {
  autoLevelOf,
  autoModelId,
  autoModelLabel,
  DEFAULT_AUTO_LEVEL,
} from "@/lib/autoModel"
import { track } from "@/lib/analytics"
import { effectivePlanTier } from "@/lib/effective-plan-tier"
import { triggerHaptic, VibrationPatterns } from "@/lib/haptics"
import { restoreFocusAfterModalClose } from "@/lib/modal-accessibility"
import { isComposingKey } from "@/lib/isComposingKey"
import { scheduleRestoreFocusIfDropped } from "@/lib/restoreFocusIfDropped"
import {
  expandModelsToFamilies,
  groupIntoFamilies,
  groupIntoFamiliesNewestFirst,
  ModelFamily,
} from "@/lib/model-families"
import { normalizeReasoningEffortForModel } from "@/lib/model-reasoning"
import { isOpenRouterRoutedModel } from "@/lib/openrouter-models"
import { defaultTEEManualModel, isTEEModel } from "@/lib/tee"
import { getPlatformInfo } from "@/lib/platform"
import {
  PROVIDER_CATALOG_ORDER,
  ProviderCatalogID,
  providerCatalogLabel,
} from "@/lib/provider-catalogs"
import { cn } from "@/lib/utils"
import { getModelIcon } from "@/lib/vendor-utils"
import type { JSX } from "@solidjs/web"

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

const DEFAULT_DITTO_PICK_IDS = [
  "anthropic/claude-haiku-5.5",
  "google/gemini-helium",
  "openai/gpt-6.2-sol",
  "anthropic/claude-sonnet-5.6",
  "openai/gpt-6.3-astra",
  "anthropic/claude-opus-5.6",
  "deepseek/deepseek-v4.1-flash-1214",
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
  presentation?: "dialog" | "drawer"
  /**
   * The chat this was opened from. While its agent has a model of its own,
   * the picker shows and changes that one; otherwise the account's.
   */
  agent?: AgentModelTarget | null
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
  const t = useT()
  const activeGraph = useActiveGraphState()
  const agentModel = useAgentModel(() => props.agent ?? null)
  const saveAgentModel = useSaveAgentModel(() => props.agent ?? null)
  const failure = createDialogFailure(() => props.isOpen)
  const userQuery = useUser()
  const resourceBilling = useResourceBilling(() => activeGraph().companyID)
  const agentModelKnown = () => !agentModel.isLoading() && !agentModel.isError()
  const canWriteScope = () =>
    activeGraph().ready &&
    activeGraph().canWrite &&
    !!resourceBilling.snapshot() &&
    // Until it is known whose model this is, a pick could change the wrong one.
    agentModelKnown()
  const savedKeys = useSavedKeys()
  // Pro and legacy pick anything; other plans pick Auto or a model their own
  // keys run (the backend lists only those).
  const modelAccess = () =>
    manualModelAccess(resourceBilling.snapshot(), savedKeys())
  const autoOnly = () =>
    resourceBilling.snapshot() === undefined || modelAccess() === "auto"
  const autoModel = useAutoModel(() =>
    activeGraph().companyID ? activeGraph().kgID : undefined
  )
  const modelPrefs = useModelPreferences(
    () => (activeGraph().companyID ? activeGraph().kgID : undefined),
    autoOnly
  )
  const teeOnly = () => modelPrefs.preferences?.teeOnly === true
  const teeLockedToAuto = () => teeOnly() && !defaultTEEManualModel(savedKeys())
  const {
    promptModels,
    isLoadingPromptModels,
    isErrorPromptModels,
    refetchPromptModels,
    hasNextPromptModels,
    isFetchingNextPromptModels,
    fetchNextPromptModels,
  } = useAllServices({
    teeOnly,
    enabled: () => !modelPrefs.isLoading && !modelPrefs.isError,
  })
  const storedFusion = useFusionModels(
    () => (activeGraph().companyID ? activeGraph().kgID : undefined),
    () => canWriteScope() && modelAccess() === "all" && !teeOnly()
  )
  // Fusion is Pro (and legacy) only and unavailable in TEE-only mode. A payer
  // who no longer qualifies may still have it stored on until the server
  // retires it; treat it as off here so a model click selects the model instead
  // of toggling a Fusion they can't use.
  const fusion = {
    ...storedFusion,
    get isPending() {
      return storedFusion.isPending
    },
    enabled: () =>
      !teeOnly() &&
      // An agent with its own model runs on that model, not on Fusion.
      !agentModel.ownModel() &&
      (resourceBilling.snapshot() === undefined || modelAccess() === "all") &&
      storedFusion.enabled(),
  }
  const modelCuration = useModelCuration()
  const starModel = useStarModel()
  const unstarModel = useUnstarModel()
  const { maybeWarnBeforeModelSelect } = useModelDataPolicyWarning()
  // The setup chat's keys card ships behind its flag; off, the picker offers
  // plans as it always has.
  // Read as setup itself reads it: a holdout arm decides, and nothing is
  // offered until it is known.
  const inboxFirstSetup = useInboxFirstSetup()
  const setupPending = useSetupAssignmentPending()
  const setupChat = () => !setupPending() && inboxFirstSetup()
  // With it on, the keys open as a card in the setup chat, which only that
  // chat after consent, on screen, can draw (DITTO-2778).
  const keysInSetup = useProviderKeysInSetup()
  const { showConfirmationDialog } = useConfirmationDialog()
  const { isMobile, isTablet } = getPlatformInfo()
  const isDesktop = !isMobile && !isTablet
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)")
  let contentRef: HTMLDivElement | undefined
  let listScrollRef: HTMLElement | undefined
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
  const [keyboardHighlightIndex, setKeyboardHighlightIndex] = createSignal(0)
  const [isEagerLoadingModels, setIsEagerLoadingModels] = createSignal(false)
  const [activeProviderFilter, setActiveProviderFilter] =
    createSignal<ProviderFilterID>("openrouter")
  // The composer's sheet keeps payment and Fusion one tap away instead of
  // above every model: most people never change them, and on a phone they
  // pushed the first model below the fold.
  const isDrawer = () => props.presentation === "drawer"
  const [paymentOptionsToggled, setPaymentOptionsOpen] = createSignal(false)
  // Fusion turns every row into a checkbox, so its switch stays in view
  // while it is on.
  const paymentOptionsPinned = () =>
    fusion.enabled() && activeProviderFilter() === "openrouter"
  const paymentOptionsOpen = () =>
    paymentOptionsToggled() || paymentOptionsPinned()
  const paymentOptionsId = "model-picker-payment-options"

  const userProfile = () => queryData(userQuery)
  const accessTier = () => effectivePlanTier(userProfile())
  const currentModelName = () =>
    agentModel.ownModel() ?? modelPrefs.preferences?.mainModel
  const currentAutoLevel = () => {
    const own = agentModel.ownModel()
    return own ? autoLevelOf(own) : autoModel.level()
  }
  const modelLabel = (id: string | undefined) =>
    autoModelLabel(id, t) ||
    promptModels().find((m) => m.name === id)?.displayName ||
    id ||
    ""
  const changeAgentModel = (model: string) => {
    const failed = failure.begin()
    saveAgentModel(model).catch((error: unknown) =>
      failed(error, {
        operation: t(msg("Couldn't change this agent's model")),
        where: "modelSwitchModal.agentModel",
      })
    )
  }
  const pickerModels = createMemo(() => {
    const models = teeOnly()
      ? promptModels().filter(isTEEModel)
      : promptModels()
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

  createEffect(
    () => ({
      enabled: fusion.enabled(),
      active: activeProviderFilter(),
      options: providerFilterOptions(),
    }),
    ({ enabled, active, options }) => {
      if (enabled && active !== "openrouter") {
        setActiveProviderFilter("openrouter")
        return
      }
      const available = new Set(options.map((option) => option.id))
      if (!available.has(active)) {
        setActiveProviderFilter(options[0]?.id ?? "openrouter")
      }
    }
  )

  const filteredPickerModels = createMemo(() =>
    pickerModels().filter(
      (model) => catalogSourceForModel(model) === activeProviderFilter()
    )
  )

  createEffect(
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

  const starredModelIds = createMemo(
    () => queryData(modelCuration)?.starredModelIds ?? []
  )

  const starredModelIdSet = createMemo(() => new Set(starredModelIds()))

  const dittoPickModelIds = createMemo(() => {
    const picks = queryData(modelCuration)?.dittoPicks ?? []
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
          title: t(msg("Search results")),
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

    appendSection(t(msg("In use")), inUseModels)
    appendSection(t(msg("Favorites")), favorites)
    appendSection(t(msg("Ditto Picks")), dittoPicks)
    appendSection(
      t(msg("Latest models")),
      models.filter((model) => !listedModelIds.has(model.name)),
      groupIntoFamiliesNewestFirst
    )

    return sections
  })

  const keyboardFamilies = createMemo(() => {
    if (!isDesktop || !search().trim()) return []
    return pickerSections().flatMap((section) => section.families)
  })

  createEffect(
    () => ({
      lastIndex: keyboardFamilies().length - 1,
      index: keyboardHighlightIndex(),
    }),
    ({ lastIndex, index }) => {
      if (lastIndex < 0) {
        if (index !== 0) setKeyboardHighlightIndex(0)
        return
      }
      if (index > lastIndex) {
        setKeyboardHighlightIndex(lastIndex)
      }
    }
  )

  const highlightedKeyboardFamily = createMemo(
    () => keyboardFamilies()[keyboardHighlightIndex()]
  )
  const keyboardFamilyId = (index: number) =>
    `model-picker-keyboard-family-${index}`
  const keyboardIndexForFamily = (family: ModelFamily) =>
    keyboardFamilies().indexOf(family)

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
  // Returns whether a new model was applied.
  const selectModel = (model: LLMModel): boolean => {
    if (!canWriteScope() || autoOnly()) return false
    if (model.name === currentModelName()) return false
    track("settings", { action: "update", context: "model" })
    triggerHaptic(VibrationPatterns.Success)
    if (agentModel.ownModel()) {
      changeAgentModel(model.name)
    } else {
      modelPrefs.updatePreferences({
        mainModel: model.name,
        // Auto stores no effort. Leaving Auto for a model starts from the
        // default effort, as turning Auto off does.
        reasoningEffort: normalizeReasoningEffortForModel(
          model,
          autoModel.level()
            ? DEFAULT_MANUAL_REASONING
            : (modelPrefs.preferences?.reasoningEffort ?? "")
        ),
      })
    }

    // Brief highlight animation
    setJustSelected(model.name)
    if (!reducedMotion()) {
      setTimeout(() => setJustSelected(null), 600)
    } else {
      setJustSelected(null)
    }
    return true
  }

  const requestModelSelection = (
    model: LLMModel,
    options: { close?: boolean } = {}
  ) => {
    if (!canWriteScope() || autoOnly()) return
    maybeWarnBeforeModelSelect(
      model,
      () => {
        const applied = selectModel(model)
        // The composer's sheet is in the way of the draft, so picking a model
        // is the end of the errand. Callers decide what counts as a choice.
        if (applied && options.close && isDrawer()) props.onClose()
      },
      { inUse: model.name === currentModelName() }
    )
  }

  // The OpenRouter slug used as a model's identity in a fusion panel. Matches
  // the star feature so panels persist as valid OpenRouter slugs (the backend
  // feeds these straight into OpenRouter's Fusion analysis_models).
  const fusionSlug = (model: LLMModel) => model.openrouterName || model.name

  // Fusion mode: toggle a model in/out of the blended set. Rejected with a
  // toast when adding would exceed the cap.
  const toggleFusionModel = (model: LLMModel) => {
    if (!canWriteScope() || autoOnly()) return
    triggerHaptic(VibrationPatterns.Success)
    const applied = fusion.toggleModel(fusionSlug(model))
    if (!applied) {
      toast.error(
        fusion.canPersist()
          ? t(msg("You can fuse up to {{max}} models"), {
              max: MAX_FUSION_MODELS,
            })
          : t(msg("Sign in or switch to a writable workspace to use Fusion"))
      )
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
      drawerPriority: true,
      title: t(msg("Expensive model")),
      content: () => (
        <div class="space-y-3">
          <div class="flex items-center gap-2 text-[var(--app-ink)]">
            <CircleAlert class="w-5 h-5 shrink-0 text-[var(--app-muted)]" />
            <span class="font-semibold">
              <T>
                <Var>{model.displayName}</Var> is extremely expensive
              </T>
            </span>
          </div>
          <div class="text-sm text-[var(--app-muted)] space-y-1">
            <div>
              <T>Input:</T> <span class="font-mono">${inputCost}</span>{" "}
              <T>/ million tokens</T>
            </div>
            <div>
              <T>Output:</T> <span class="font-mono">${outputCost}</span>{" "}
              <T>/ million tokens</T>
            </div>
          </div>
          <p class="text-sm text-[var(--app-muted)]">
            <T>
              Each message with this model will cost significantly more than
              standard options.
            </T>
          </p>
        </div>
      ),
      confirmLabel: t(msg("Switch anyway")),
      cancelLabel: t(msg("Cancel")),
      variant: "destructive",
      onConfirm,
    })
  }

  const requestFamilySelection = (family: ModelFamily) => {
    if (!canWriteScope() || autoOnly()) return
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
        requestModelSelection(best, { close: true })
      )
      return
    }
    requestModelSelection(best, { close: true })
  }

  const scrollKeyboardHighlightIntoView = (index: number) => {
    requestAnimationFrame(() => {
      document
        .getElementById(keyboardFamilyId(index))
        ?.scrollIntoView({ block: "nearest" })
    })
  }

  const handleSearchKeyDown = (event: KeyboardEvent) => {
    if (!isDesktop || !search().trim()) return

    const families = keyboardFamilies()
    if (families.length === 0) return

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault()
      event.stopPropagation()
      const delta = event.key === "ArrowDown" ? 1 : -1
      const nextIndex = Math.min(
        families.length - 1,
        Math.max(0, keyboardHighlightIndex() + delta)
      )
      setKeyboardHighlightIndex(nextIndex)
      scrollKeyboardHighlightIntoView(nextIndex)
      return
    }

    if (event.key !== "Enter") return
    const family = highlightedKeyboardFamily()
    if (!family) return
    event.preventDefault()
    event.stopPropagation()
    requestFamilySelection(family)
  }

  const SearchField = () => (
    <div class="model-picker-search relative">
      <Search class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        value={search()}
        onInput={(event) => {
          setSearch(event.currentTarget.value)
          setKeyboardHighlightIndex(0)
        }}
        onKeyDown={handleSearchKeyDown}
        placeholder={t(msg("Search models"))}
        autocomplete="off"
        autocapitalize="none"
        inputmode="search"
        enterkeyhint="search"
        aria-label={t(msg("Search models"))}
        aria-controls="model-picker-results"
        aria-activedescendant={
          highlightedKeyboardFamily()
            ? keyboardFamilyId(keyboardHighlightIndex())
            : undefined
        }
        class="h-9 pl-9"
      />
    </div>
  )

  let modelScope: HTMLDivElement | undefined
  let modelRetry: HTMLButtonElement | undefined
  const retryAgentModel = async (button: HTMLButtonElement) => {
    // Retry disappears during loading. Keep a held Enter off model controls.
    const scope = modelScope
    if (document.activeElement === button) scope?.focus({ preventScroll: true })
    await agentModel.refetch()
    requestAnimationFrame(() => {
      if (
        scope?.isConnected &&
        document.activeElement === scope &&
        modelRetry?.isConnected
      )
        modelRetry.focus({ preventScroll: true })
    })
  }

  /** Whose model the picker shows and changes. */
  const AgentModelNote = () => (
    <div class="mb-2.5 space-y-1.5 text-xs text-muted-foreground">
      <div
        class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1"
        data-testid="model-picker-scope"
        tabindex={-1}
        ref={(element) => {
          modelScope = element
        }}
      >
        <Show
          when={!agentModel.isLoading()}
          fallback={
            <p role="status">
              <T>Loading this agent's model…</T>
            </p>
          }
        >
          <Show
            when={agentModel.ownModel()}
            fallback={
              <Show when={!agentModel.isError()}>
                <p>
                  <T>
                    This is your account default. Changing it affects every
                    agent that has no model of its own.
                  </T>
                </p>
              </Show>
            }
          >
            <p class="min-w-0">
              <T>
                Set for this agent. Account default:{" "}
                <Var name="model">
                  {modelLabel(modelPrefs.preferences?.mainModel)}
                </Var>
              </T>
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!canWriteScope()}
              onClick={(event) => {
                // This button goes away with the agent's model.
                const picker = event.currentTarget.closest(
                  ".model-picker, [role='dialog']"
                )
                changeAgentModel("")
                scheduleRestoreFocusIfDropped(() =>
                  picker?.querySelector<HTMLElement>("[role='switch']")
                )
              }}
            >
              <T>Use account default</T>
            </Button>
          </Show>
        </Show>
      </div>
      <Show when={agentModel.view()?.agentModelUnavailable}>
        <p role="status">
          <T>
            This agent is set to{" "}
            <Var name="model">{modelLabel(agentModel.view()?.agentModel)}</Var>,
            which your plan can't use, so it runs on your account default.
          </T>
        </p>
      </Show>
      <Show when={agentModel.isError()}>
        <div role="alert" class="flex items-center gap-3 text-destructive">
          <T>Couldn't load this agent's model.</T>
          <Button
            type="button"
            variant="outline"
            size="sm"
            ref={(element: HTMLButtonElement) => {
              modelRetry = element
            }}
            onKeyDown={(event) => {
              if (
                event.key === "Enter" &&
                event.repeat &&
                !isComposingKey(event)
              )
                event.preventDefault()
            }}
            onClick={(event) => void retryAgentModel(event.currentTarget)}
          >
            <T>Retry</T>
          </Button>
        </div>
      </Show>
      <DialogFailure failure={failure.current()} />
    </div>
  )

  const PickerSurface = (surfaceProps: { children: JSX.Element }) => (
    <Show
      when={props.presentation === "drawer"}
      fallback={
        <Dialog
          open={props.isOpen}
          onOpenChange={(open) => !open && props.onClose()}
        >
          <DialogContent
            ref={(element: HTMLDivElement) => {
              contentRef = element
            }}
            hideCloseButton={isMobile}
            tabindex={-1}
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
            <DialogHeader class="model-picker-header gap-0 space-y-0 px-4 py-3 border-b sticky top-0 bg-background z-10">
              <DialogTitle class="text-base font-semibold">
                <T>Models</T>
              </DialogTitle>
            </DialogHeader>
            {surfaceProps.children}
          </DialogContent>
        </Dialog>
      }
    >
      <section
        ref={(element) => (listScrollRef = element)}
        onScroll={handleListScroll}
        class="model-picker h-full min-h-0 w-full overflow-y-auto overscroll-contain"
        aria-label={t(msg("Models"))}
      >
        <div class="model-picker-header shrink-0 px-3">
          <div class="flex items-center justify-between gap-2">
            <h2 class="text-base font-semibold">
              <T>Models</T>
            </h2>
            <button
              type="button"
              class="inline-flex size-11 shrink-0 items-center justify-center rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              aria-label={t(msg("Close model picker"))}
              onClick={props.onClose}
            >
              <X class="size-4" aria-hidden="true" />
            </button>
          </div>
          {/* Search stays pinned with the title, so it is in reach after
              scrolling a long list. */}
          <Show when={!autoOnly()}>
            <SearchField />
          </Show>
        </div>
        {surfaceProps.children}
      </section>
    </Show>
  )

  return (
    <>
      <PickerSurface>
        <div class="model-picker-controls shrink-0 border-b bg-background px-3 py-2.5">
          <Show when={!teeOnly()}>
            <TrajectoryControl disabled={!canWriteScope()} />
          </Show>
          <Show when={props.agent}>
            <AgentModelNote />
          </Show>
          <Show when={resourceBilling.snapshot() && agentModelKnown()}>
            <AutoModelControl
              class="mb-2.5"
              level={
                autoOnly()
                  ? (currentAutoLevel() ?? DEFAULT_AUTO_LEVEL)
                  : currentAutoLevel()
              }
              // An agent leaves Auto by being given a model from the list.
              offByPickingModel={!!agentModel.ownModel()}
              lockedToAuto={
                !!resourceBilling.snapshot() &&
                (autoOnly() || teeLockedToAuto())
              }
              teeOnly={teeOnly()}
              disabled={!canWriteScope()}
              onChange={(level) => {
                if (
                  !canWriteScope() ||
                  ((autoOnly() || teeLockedToAuto()) && !level)
                ) {
                  return
                }
                track("settings", { action: "update", context: "model" })
                if (agentModel.ownModel()) {
                  if (level) changeAgentModel(autoModelId(level))
                  return
                }
                autoModel.setLevel(level)
              }}
            />
          </Show>
          <Show when={teeOnly()}>
            <div
              class="mb-2.5 flex items-center justify-between gap-2 rounded-lg border border-primary/30 bg-primary/5 px-2.5 py-1.5 text-xs text-foreground"
              role="status"
            >
              <span class="flex min-w-0 items-center gap-1.5">
                <ShieldCheck
                  class="size-3.5 shrink-0 text-primary"
                  aria-hidden="true"
                />
                <span class="truncate">
                  <T>TEE-only mode active</T>
                </span>
              </span>
              <button
                type="button"
                class="shrink-0 font-medium text-primary hover:underline"
                onClick={() => {
                  props.onClose()
                  requestSettings()
                  setSettingsSurfaceTab("models")
                }}
              >
                <T>Settings</T>
              </button>
            </div>
          </Show>
          <Show when={!resourceBilling.snapshot()}>
            <p class="text-sm" role="status">
              <Show
                when={resourceBilling.query.isError}
                fallback={<T>Checking model access…</T>}
              >
                <T>Could not check model access. Please try again.</T>
              </Show>
            </p>
            <Show when={resourceBilling.query.isError}>
              <Button
                variant="outline"
                class="mt-2"
                onClick={() => void resourceBilling.query.refetch()}
              >
                <T>Retry</T>
              </Button>
            </Show>
          </Show>
          <Show when={resourceBilling.snapshot() && autoOnly()}>
            <p class="text-sm">
              <T>
                Your plan uses Auto to choose the model. Add your own provider
                key to pick its models, or upgrade to Pro to pick any model.
              </T>
            </p>
            {/* Plans live in Settings, which setup keeps shut (DITTO-2778);
                with the setup chat on, a provider key opens there instead,
                and only while that chat can draw it (agreed, on screen).
                Before consent, or until the setup is known, there is no
                action here at all. */}
            <Show when={!(setupPending() && settingsHeld())}>
              <Show
                when={setupChat() && settingsHeld()}
                fallback={
                  <Button
                    variant="outline"
                    class="mt-2"
                    onClick={() => {
                      props.onClose()
                      requestSettings()
                      setSettingsSurfaceTab("usage")
                    }}
                  >
                    <T>Compare plans</T>
                  </Button>
                }
              >
                <Show when={keysInSetup()}>
                  <Button
                    variant="outline"
                    class="mt-2"
                    data-testid="model-picker-add-key"
                    onClick={() => {
                      props.onClose()
                      openProviderKeys()
                    }}
                  >
                    <T>Add a provider key</T>
                  </Button>
                </Show>
              </Show>
            </Show>
          </Show>
          <Show when={modelAccess() === "own_keys"}>
            <p class="mb-2 text-sm text-muted-foreground">
              <T>
                Showing the models your own provider keys run, free of credits.
                Pro unlocks every model.
              </T>
            </p>
          </Show>
          <Show when={!autoOnly()}>
            <Show when={!isDrawer()}>
              <SearchField />
            </Show>
            <div
              class={cn(
                "model-picker-providers flex gap-1.5 overflow-x-auto pb-0.5",
                !isDrawer() && "mt-2"
              )}
              role="group"
              aria-label={t(msg("Filter models by provider"))}
            >
              <For each={providerFilterOptions()}>
                {(option) => (
                  <button
                    type="button"
                    aria-pressed={
                      activeProviderFilter() === option.id ? "true" : "false"
                    }
                    onClick={() => {
                      setActiveProviderFilter(option.id)
                      setKeyboardHighlightIndex(0)
                    }}
                    class={cn(
                      "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors",
                      "focus:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                      activeProviderFilter() === option.id
                        ? "border-primary bg-primary/10 text-foreground"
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
                          ? "text-foreground/75"
                          : "text-muted-foreground/75"
                      )}
                    >
                      {option.count}
                    </span>
                  </button>
                )}
              </For>
            </div>
            <Show when={isDrawer()}>
              <button
                type="button"
                class="model-picker-payment-toggle mt-1.5 flex min-h-11 w-full items-center justify-between gap-2 rounded-md px-1 text-left text-xs text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                aria-expanded={paymentOptionsOpen() ? "true" : "false"}
                aria-controls={paymentOptionsId}
                // Fusion's switch has to stay reachable while every row is a
                // checkbox, so the section cannot fold until Fusion is off.
                // aria-disabled, not disabled, so the reason is still read.
                aria-disabled={paymentOptionsPinned() ? "true" : undefined}
                onClick={() => {
                  if (paymentOptionsPinned()) return
                  setPaymentOptionsOpen(!paymentOptionsOpen())
                }}
              >
                <span class="min-w-0 truncate">
                  {paymentOptionsPinned()
                    ? t(msg("Payment and Fusion · Fusion is on"))
                    : !teeOnly() &&
                        !agentModel.ownModel() &&
                        activeProviderFilter() === "openrouter"
                      ? t(msg("Payment and Fusion"))
                      : t(msg("Payment"))}
                </span>
                <ChevronDown
                  class={cn(
                    "size-4 shrink-0 transition-transform",
                    paymentOptionsOpen() && "rotate-180"
                  )}
                  aria-hidden="true"
                />
              </button>
            </Show>
            <div
              id={paymentOptionsId}
              hidden={isDrawer() && !paymentOptionsOpen()}
            >
              <ModelBillingSource
                provider={activeProviderFilter()}
                class={isDrawer() ? "mt-1" : "mt-3"}
                onConfigureKey={props.onClose}
              />
              <Show
                when={
                  !teeOnly() &&
                  !agentModel.ownModel() &&
                  activeProviderFilter() === "openrouter"
                }
              >
                <FusionModeControl
                  disabled={!canWriteScope() || modelAccess() !== "all"}
                  disabledReason={
                    !resourceBilling.snapshot()
                      ? t(msg("Checking model access…"))
                      : !activeGraph().ready
                        ? t(msg("Checking workspace access…"))
                        : !activeGraph().canWrite
                          ? t(msg("Read-only workspace"))
                          : modelAccess() !== "all"
                            ? t(msg("Fusion requires Pro"))
                            : undefined
                  }
                  class="mt-2"
                  enabled={fusion.enabled()}
                  count={fusion.count()}
                  onToggle={() => {
                    if (!canWriteScope() || modelAccess() !== "all") return
                    // Turning Fusion off from inside the folded section must
                    // not fold it under the switch that still has focus.
                    if (fusion.enabled()) setPaymentOptionsOpen(true)
                    fusion.setEnabled(!fusion.enabled())
                  }}
                />
              </Show>
            </div>
            <Show when={isEagerLoadingModels() || isFetchingNextPromptModels()}>
              <div class="mt-2 flex items-center gap-1.5 px-1 text-[11px] text-muted-foreground">
                <Loader2 class="h-3 w-3 animate-spin" />
                <span>
                  <T>Loading more models for search</T>
                </span>
              </div>
            </Show>
          </Show>
        </div>

        <Show when={!autoOnly()}>
          <div
            id="model-picker-results"
            ref={(element) => {
              if (props.presentation !== "drawer") listScrollRef = element
            }}
            onScroll={() => {
              if (props.presentation !== "drawer") handleListScroll()
            }}
            class={cn(
              "model-picker-results",
              props.presentation === "drawer"
                ? "overflow-visible"
                : "min-h-0 flex-1 overflow-y-auto overscroll-contain"
            )}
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
                      <T>
                        Couldn't load models. Check your connection and try
                        again.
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
                <Show
                  when={pickerSections().length > 0}
                  fallback={
                    <div class="flex items-center justify-center py-12 px-6 text-center text-sm text-muted-foreground">
                      <Show
                        when={!isLoadingPromptModels()}
                        fallback={
                          <span class="inline-flex items-center gap-2">
                            <Loader2 class="h-4 w-4 animate-spin" />
                            <T>Loading models...</T>
                          </span>
                        }
                      >
                        <T>No matching models.</T>
                      </Show>
                    </div>
                  }
                >
                  <div class="model-picker-list py-1.5 px-2 flex flex-col gap-1">
                    <For each={pickerSections()}>
                      {(section) => (
                        <section class="space-y-1">
                          <div class="px-3 pb-1.5 pt-2.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                            {section.title}
                          </div>
                          <For each={section.families}>
                            {(family) => (
                              <ModelFamilyRow
                                id={
                                  keyboardIndexForFamily(family) >= 0
                                    ? keyboardFamilyId(
                                        keyboardIndexForFamily(family)
                                      )
                                    : undefined
                                }
                                family={family}
                                disabled={!canWriteScope()}
                                keyboardHighlighted={
                                  keyboardIndexForFamily(family) ===
                                  keyboardHighlightIndex()
                                }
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
                                // The effort is the account's, so it is not
                                // offered as part of an agent's own model.
                                showReasoningControls={!agentModel.ownModel()}
                                isStarred={isModelStarred}
                                onToggleStar={toggleStar}
                                onReasoningChange={(effort) => {
                                  if (!canWriteScope() || autoOnly()) return
                                  modelPrefs.updatePreferences({
                                    reasoningEffort: effort as any,
                                  })
                                }}
                                onSelectPill={(name) => {
                                  if (!canWriteScope() || autoOnly()) return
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
                                  // A model from another family is a new
                                  // choice; a flavor of the one in use is
                                  // an adjustment, so the sheet stays.
                                  const close = !family.flavors.some(
                                    (f) => f.name === currentModelName()
                                  )
                                  if (isExpensiveModel(model)) {
                                    confirmExpensiveModel(model, () =>
                                      requestModelSelection(model, { close })
                                    )
                                    return
                                  }
                                  requestModelSelection(model, { close })
                                }}
                                onSelectDefault={() =>
                                  requestFamilySelection(family)
                                }
                                onLongPress={(model, returnFocusTarget) => {
                                  setDetailReturnFocusTo(returnFocusTarget)
                                  setDetailModel(snapshot(model))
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
                        <span>
                          <T>Loading more models</T>
                        </span>
                      </div>
                    </Show>
                  </div>
                  <Show when={hasLockedModels()}>
                    <div class="border-t bg-muted/30 px-4 py-3 text-xs text-muted-foreground">
                      <T>
                        Add credits to unlock stronger non-OpenRouter models and
                        variants.
                      </T>
                    </div>
                  </Show>
                </Show>
              </Show>
            </Show>
          </div>
        </Show>
      </PickerSurface>

      <ModelDetails
        model={detailModel()}
        isOpen={!!detailModel()}
        onClose={() => setDetailModel(null)}
        returnFocusTo={detailReturnFocusTo()}
        fusionEnabled={fusion.enabled()}
      />
    </>
  )
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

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

import {
  Brain,
  Check,
  CircleAlert,
  KeyRound,
  Loader2,
  Lock,
  RefreshCw,
  Search,
  Star,
  Zap,
} from "lucide-solid"
import { createMemo, createSignal, For, onCleanup, Show } from "solid-js"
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
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { ModalId, useModal } from "@/hooks/useModal"
import { useAllServices } from "@/hooks/useAllServices"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import {
  useModelCuration,
  useStarModel,
  useUnstarModel,
} from "@/hooks/useModelCuration"
import { useModelDataPolicyWarning } from "@/hooks/useModelDataPolicyWarning"
import { useModelPreferences } from "@/hooks/useModelPreferences"
import { useUser } from "@/hooks/useUser"
import { track } from "@/lib/analytics"
import { effectivePlanTier } from "@/lib/effective-plan-tier"
import { HapticPattern, triggerHaptic, VibrationPatterns } from "@/lib/haptics"
import { restoreFocusAfterModalClose } from "@/lib/modal-accessibility"
import { usePromptStats } from "@/hooks/usePromptStats"
import {
  estimateCostPerPrompt,
  formatCostPerPrompt,
  getBestFlavor,
  groupIntoFamilies,
  ModelFamily,
} from "@/lib/model-families"
import { getPlatformInfo } from "@/lib/platform"
import { cn } from "@/lib/utils"
import { getModelIcon, VENDOR_COLORS } from "@/lib/vendor-utils"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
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
  "openai/gpt-5.4-mini",
  "kimi-k2.6",
  "grok-4.3",
  "openai/gpt-5.4",
]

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
  } = useAllServices()
  const modelPrefs = useModelPreferences()
  const modelCuration = useModelCuration()
  const starModel = useStarModel()
  const unstarModel = useUnstarModel()
  const { maybeWarnBeforeModelSelect } = useModelDataPolicyWarning()
  const userQuery = useUser()
  const { createOpenHandler } = useModal()
  const { showConfirmationDialog } = useConfirmationDialog()
  const { isMobile } = getPlatformInfo()
  const openSettingsAPIKeys = createOpenHandler(ModalId.settings, "api-keys")
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)")
  const promptStats = usePromptStats()

  const [detailModel, setDetailModel] = createSignal<LLMModel | null>(null)
  const [detailReturnFocusTo, setDetailReturnFocusTo] =
    createSignal<HTMLElement | null>(null)
  // Brief highlight on newly selected model for feedback animation
  const [justSelected, setJustSelected] = createSignal<string | null>(null)
  const [search, setSearch] = createSignal("")

  const accessTier = () => effectivePlanTier(userQuery.data)
  const currentModelName = () => modelPrefs.preferences?.mainModel
  const isAccessible = (tier: number) => tier <= accessTier()

  const modelById = createMemo(() => {
    const byId = new Map<string, LLMModel>()
    for (const model of promptModels()) {
      byId.set(model.name, model)
      if (model.openrouterName) byId.set(model.openrouterName, model)
    }
    return byId
  })

  const starredModelIds = createMemo(
    () => modelCuration.data?.starredModelIds ?? []
  )

  const starredModelIdSet = createMemo(() => new Set(starredModelIds()))

  const dittoPickModelIds = createMemo(() => {
    const picks = modelCuration.data?.dittoPicks ?? []
    if (picks.length === 0) return DEFAULT_DITTO_PICK_IDS
    return [...picks]
      .sort((a, b) => a.rank - b.rank)
      .map((pick) => pick.modelId)
  })

  const pickerSections = createMemo(() => {
    const models = promptModels()
    if (!models.length) return []

    const needle = search().trim().toLowerCase()
    if (needle) {
      const matchingModels = models.filter((model) =>
        modelMatchesSearch(model, needle)
      )
      return [
        {
          title: "Search Results",
          families: sortedFamiliesForModels(matchingModels),
        },
      ].filter((section) => section.families.length > 0)
    }

    const favorites = modelsForIds(starredModelIds(), modelById())
    const dittoPicks = modelsForIds(dittoPickModelIds(), modelById())

    return [
      {
        title: "Favorites",
        families: sortedFamiliesForModels(favorites),
      },
      {
        title: "Ditto Picks",
        families: sortedFamiliesForModels(dittoPicks),
      },
    ].filter((section) => section.families.length > 0)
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
      section.families.some((f) =>
        f.flavors.some((m) => !isAccessible(m.minimumTier))
      )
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

  const handleLocked = () => {
    triggerHaptic(VibrationPatterns.Warning)
    props.onClose()
    openSettingsAPIKeys()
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
          hideCloseButton={isMobile}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            restoreFocusAfterModalClose(props.returnFocusTo)
          }}
          class={cn(
            "flex flex-col gap-0 p-0 overflow-hidden",
            isMobile
              ? "fixed bottom-0 left-0 right-0 top-auto max-h-[70vh] w-full max-w-none rounded-t-2xl rounded-b-none border-t translate-x-0 translate-y-0"
              : "max-w-lg max-h-[60vh]"
          )}
          style={
            isMobile
              ? { "padding-bottom": "env(safe-area-inset-bottom)" }
              : undefined
          }
        >
          <DialogHeader class="px-4 py-3 border-b sticky top-0 bg-background z-10">
            <DialogTitle class="text-base font-semibold">Models</DialogTitle>
          </DialogHeader>
          <div class="border-b bg-background px-3 py-2">
            <div class="relative">
              <Search class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search()}
                onInput={(event) => setSearch(event.currentTarget.value)}
                placeholder="Search models"
                class="h-9 pl-9"
              />
            </div>
          </div>

          <div class="flex-1 overflow-y-auto overscroll-contain">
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
                      No matching models.
                    </div>
                  }
                >
                  <div class="py-2 px-2 flex flex-col gap-1">
                    <For each={pickerSections()}>
                      {(section) => (
                        <section class="space-y-1">
                          <div class="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                            {section.title}
                          </div>
                          <For each={section.families}>
                            {(family) => (
                              <FamilyRow
                                family={family}
                                currentModelName={currentModelName()}
                                userTier={accessTier()}
                                isPending={modelPrefs.isPending}
                                pendingModel={modelPrefs.pendingModel}
                                justSelected={justSelected()}
                                medianInputTokens={
                                  promptStats.data?.medianInputTokens ?? 0
                                }
                                medianOutputTokens={
                                  promptStats.data?.medianOutputTokens ?? 0
                                }
                                medianSource={
                                  promptStats.data?.source ?? "global"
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
                                  if (!isAccessible(model.minimumTier)) {
                                    handleLocked()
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
                                  const best = getBestFlavor(
                                    family,
                                    accessTier()
                                  )
                                  if (!isAccessible(best.minimumTier)) {
                                    handleLocked()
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
                  </div>
                  <Show when={hasLockedModels()}>
                    <div class="border-t bg-muted/30 px-4 py-3 text-xs text-muted-foreground">
                      Add an API key to unlock stronger models and variants.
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

// ---------------------------------------------------------------------------
// FamilyRow
// ---------------------------------------------------------------------------

interface FamilyRowProps {
  family: ModelFamily
  currentModelName: string | undefined
  userTier: number
  isPending: boolean
  pendingModel: string | undefined
  justSelected: string | null
  medianInputTokens: number
  medianOutputTokens: number
  medianSource: string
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

  const activeFlavor = () =>
    props.family.flavors.find((f) => f.name === props.currentModelName)

  const hasFlavors = () => props.family.flavors.length > 1

  const displayModel = () =>
    activeFlavor() || getBestFlavor(props.family, props.userTier)

  // Cost-per-prompt estimate for the displayed flavor
  const costEstimate = () => {
    if (props.medianInputTokens === 0 && props.medianOutputTokens === 0)
      return null
    return estimateCostPerPrompt(
      displayModel(),
      props.medianInputTokens,
      props.medianOutputTokens
    )
  }

  const costTooltipText = () =>
    props.medianSource === "personal"
      ? "Estimated cost based on your message history"
      : "Estimated cost based on typical Ditto messages"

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
        "rounded-lg transition-colors",
        isActiveFamily() ? "bg-accent" : "hover:bg-accent/30"
      )}
    >
      {/* Family header — click to select default flavor */}
      <div class="flex items-center">
        <button
          type="button"
          onClick={handleClick}
          onPointerDown={handlePointerDown}
          onPointerUp={clearLongPress}
          onPointerLeave={clearLongPress}
          onPointerCancel={clearLongPress}
          class="flex min-w-0 flex-1 items-center gap-3 px-3 py-2.5 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-lg"
          aria-label={`Select ${props.family.name}`}
        >
          {/* Provider icon */}
          <div
            class="w-8 h-8 rounded-md flex items-center justify-center shrink-0 p-1.5"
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

          {/* Family name + optional cost for single-flavor families */}
          <div class="flex-1 min-w-0">
            <div class="flex items-center gap-2">
              <span class="font-medium truncate">{props.family.name}</span>
              {/* Show cost at family level only for single-flavor families */}
              <Show when={!hasFlavors() && costEstimate() !== null}>
                <Tooltip>
                  <TooltipTrigger
                    as="span"
                    class="text-[10px] text-muted-foreground font-mono shrink-0"
                  >
                    {formatCostPerPrompt(costEstimate()!)}/msg
                  </TooltipTrigger>
                  <TooltipContent>{costTooltipText()}</TooltipContent>
                </Tooltip>
              </Show>
            </div>

            <Show when={!hasFlavors()}>
              <div class="flex items-center gap-3 mt-0.5 text-[10px] text-muted-foreground">
                <StatBar
                  icon={<Zap class="w-3 h-3" />}
                  value={displayModel().speedLevel}
                  label="Speed"
                />
                <StatBar
                  icon={<Brain class="w-3 h-3" />}
                  value={displayModel().intelligenceLevel}
                  label="Intelligence"
                />
              </div>
            </Show>

            <Show
              when={
                !hasFlavors() && displayModel().minimumTier > props.userTier
              }
            >
              <div class="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground">
                <KeyRound class="h-3 w-3" />
                API key required
              </div>
            </Show>
          </div>

          {/* Active indicator */}
          <div class="flex-shrink-0 w-5 h-5">
            <Show when={isActiveFamily()}>
              <Show
                when={!isPendingInFamily()}
                fallback={<Loader2 class="h-5 w-5 animate-spin text-primary" />}
              >
                <Check class="h-5 w-5 text-primary" />
              </Show>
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
          class="flex flex-wrap items-center gap-2 sm:gap-1.5 px-3 pb-2.5 -mt-0.5"
          role="radiogroup"
          aria-label={`${props.family.name} variants`}
        >
          <For each={props.family.flavors}>
            {(flavor) => {
              const isSelected = () => flavor.name === props.currentModelName
              const isPending = () =>
                props.isPending && props.pendingModel === flavor.name
              const accessible = () => flavor.minimumTier <= props.userTier
              const expensive = () => isExpensiveModel(flavor)
              const isJustSelected = () => props.justSelected === flavor.name
              const flavorCost = () => {
                if (
                  props.medianInputTokens === 0 &&
                  props.medianOutputTokens === 0
                )
                  return null
                return estimateCostPerPrompt(
                  flavor,
                  props.medianInputTokens,
                  props.medianOutputTokens
                )
              }

              return (
                <Tooltip>
                  <TooltipTrigger
                    as="button"
                    type="button"
                    role="radio"
                    aria-checked={isSelected()}
                    aria-label={`${props.family.name} ${flavor.modelFlavor || flavor.displayName}`}
                    onClick={(e: MouseEvent) => {
                      e.stopPropagation()
                      props.onSelectPill(flavor.name)
                    }}
                    class={cn(
                      "flex flex-col items-center rounded-lg whitespace-nowrap",
                      "px-3 py-1.5 sm:px-2.5 sm:py-1",
                      "focus:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                      "transition-all duration-200",
                      isJustSelected() &&
                        "scale-110 shadow-md motion-reduce:scale-100 motion-reduce:shadow-none",
                      expensive() && !isSelected()
                        ? accessible()
                          ? "bg-destructive/10 text-destructive hover:bg-destructive/20 border border-destructive/20"
                          : "bg-destructive/5 text-destructive/50 border border-destructive/10"
                        : isSelected()
                          ? expensive()
                            ? "bg-destructive text-destructive-foreground shadow-sm"
                            : "bg-primary text-primary-foreground shadow-sm"
                          : accessible()
                            ? "bg-muted text-foreground hover:bg-muted-foreground/20"
                            : "bg-muted/50 text-muted-foreground/50"
                    )}
                  >
                    <span class="text-sm sm:text-xs font-medium flex items-center">
                      <Show when={isPending()}>
                        <Loader2 class="w-3 h-3 animate-spin mr-1" />
                      </Show>
                      {flavor.modelFlavor || flavor.displayName}
                      <Show when={!accessible()}>
                        <Lock class="w-2.5 h-2.5 ml-1" />
                      </Show>
                    </span>
                    <Show when={flavorCost() !== null}>
                      <span
                        class={cn(
                          "text-[9px] font-mono leading-tight",
                          isSelected() ? "opacity-80" : "text-muted-foreground"
                        )}
                      >
                        {formatCostPerPrompt(flavorCost()!)}
                      </span>
                    </Show>
                  </TooltipTrigger>
                  <TooltipContent>
                    {flavor.displayName}
                    <Show when={flavorCost() !== null}>
                      {" "}
                      &mdash; {formatCostPerPrompt(flavorCost()!)}/msg
                    </Show>
                    <Show when={expensive()}> ($$$ expensive)</Show>
                  </TooltipContent>
                </Tooltip>
              )
            }}
          </For>
        </div>
      </Show>

      {/* Reasoning effort control — shown when active model supports reasoning */}
      <Show when={isActiveFamily() && displayModel().maxReasoningLevel > 0}>
        <div class="flex items-center gap-2 px-3 pb-2.5 -mt-0.5">
          <Brain class="w-3.5 h-3.5 text-muted-foreground shrink-0" />
          <span class="text-[11px] text-muted-foreground shrink-0">
            Reasoning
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

// ---------------------------------------------------------------------------
// StatBar
// ---------------------------------------------------------------------------

function StatBar(props: { icon: any; value: number; label: string }) {
  return (
    <div class="flex items-center gap-1" title={props.label}>
      {props.icon}
      <div class="flex gap-0.5 h-1.5 items-center">
        <For each={Array.from({ length: 10 }, (_, i) => i)}>
          {(i) => (
            <div
              class={cn(
                "w-0.5 h-1 rounded-full",
                i < props.value
                  ? "bg-muted-foreground"
                  : "bg-muted-foreground/30"
              )}
            />
          )}
        </For>
      </div>
    </div>
  )
}

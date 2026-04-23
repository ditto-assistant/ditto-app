import { Brain, Check, CircleAlert, Loader2, Lock, Zap } from "lucide-solid"
import { createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import { LLMModel } from "@/api/services"
import { ModelDetails } from "@/components/model-preferences/ModelDetails"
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
import { useModelPreferences } from "@/hooks/useModelPreferences"
import { useUser } from "@/hooks/useUser"
import { track } from "@/lib/analytics"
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
import { getPlatformInfo, isNativePlatform } from "@/lib/platform"
import { openStripeCheckout } from "@/lib/stripeActions"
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
]

/** Output cost threshold ($/M tokens) above which a model gets the "expensive" treatment */
const EXPENSIVE_OUTPUT_COST_THRESHOLD = 50

interface ModelSwitchModalProps {
  isOpen: boolean
  onClose: () => void
  returnFocusTo?: HTMLElement | null
}

/**
 * Quick model switch modal: family-based picker.
 *
 * - Clicking a family row selects the best flavor for your tier
 *   (stays open if family has multiple flavors so you can refine).
 * - Clicking a specific flavor pill selects it and closes.
 * - Pro/expensive flavors are styled red and trigger a cost warning.
 */
export function ModelSwitchModal(props: ModelSwitchModalProps) {
  const { promptModels, isLoadingPromptModels } = useAllServices()
  const modelPrefs = useModelPreferences()
  const userQuery = useUser()
  const { createOpenHandler } = useModal()
  const { showConfirmationDialog } = useConfirmationDialog()
  const { isMobile } = getPlatformInfo()
  const openSettingsGeneral = createOpenHandler(ModalId.settings, "general")
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)")
  const promptStats = usePromptStats()

  const [detailModel, setDetailModel] = createSignal<LLMModel | null>(null)
  const [detailReturnFocusTo, setDetailReturnFocusTo] =
    createSignal<HTMLElement | null>(null)
  // Brief highlight on newly selected model for feedback animation
  const [justSelected, setJustSelected] = createSignal<string | null>(null)

  // Use modelAccessTier (derived from credit balance + plan) for gating in the
  // picker; fall back to planTier for legacy subscribers.
  const userTier = () =>
    userQuery.data?.billing.modelAccessTier ?? userQuery.data?.planTier ?? 0
  const currentModelName = () => modelPrefs.preferences?.mainModel
  const isAccessible = (tier: number) => tier <= userTier()
  const hasPaymentMethod = () =>
    userQuery.data?.billing.hasPaymentMethod ?? false
  const creditBalanceUsd = () => userQuery.data?.billing.creditBalanceUsd ?? 0

  const families = createMemo(() => {
    const models = promptModels()
    if (!models.length) return []

    const grouped = groupIntoFamilies(models)

    return grouped.sort((a, b) => {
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
  })

  const hasLockedModels = () =>
    families().some((f) => f.flavors.some((m) => !isAccessible(m.minimumTier)))

  // Select model without closing; used when family has multiple flavors.
  const selectModel = (modelName: string) => {
    if (modelName === currentModelName()) return
    track("settings", { action: "update", context: "model" })
    triggerHaptic(VibrationPatterns.Success)
    modelPrefs.updatePreferences({ mainModel: modelName })

    // Brief highlight animation
    setJustSelected(modelName)
    if (!reducedMotion()) {
      setTimeout(() => setJustSelected(null), 600)
    } else {
      setJustSelected(null)
    }
  }

  const handleLocked = () => {
    triggerHaptic(VibrationPatterns.Warning)
    props.onClose()
    // Users without billing go straight to Stripe checkout; users with billing
    // fall back to the Settings tab so they can see which tier they need.
    if (!hasPaymentMethod() && !isNativePlatform()) {
      void openStripeCheckout()
      return
    }
    openSettingsGeneral()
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

          <div class="flex-1 overflow-y-auto overscroll-contain">
            <Show
              when={!isLoadingPromptModels()}
              fallback={
                <div class="flex items-center justify-center py-12">
                  <Loader2 class="h-6 w-6 animate-spin text-muted-foreground" />
                </div>
              }
            >
              <div class="py-2 px-2 flex flex-col gap-1">
                <For each={families()}>
                  {(family) => (
                    <FamilyRow
                      family={family}
                      currentModelName={currentModelName()}
                      userTier={userTier()}
                      hasPaymentMethod={hasPaymentMethod()}
                      creditBalanceUsd={creditBalanceUsd()}
                      isPending={modelPrefs.isPending}
                      pendingModel={modelPrefs.pendingModel}
                      justSelected={justSelected()}
                      medianInputTokens={
                        promptStats.data?.medianInputTokens ?? 0
                      }
                      medianOutputTokens={
                        promptStats.data?.medianOutputTokens ?? 0
                      }
                      medianSource={promptStats.data?.source ?? "global"}
                      reasoningEffort={
                        modelPrefs.preferences?.reasoningEffort ?? ""
                      }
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
                          confirmExpensiveModel(model, () => selectModel(name))
                          return
                        }
                        selectModel(name)
                      }}
                      onSelectDefault={() => {
                        const best = getBestFlavor(family, userTier())
                        if (!isAccessible(best.minimumTier)) {
                          handleLocked()
                          return
                        }
                        if (isExpensiveModel(best)) {
                          confirmExpensiveModel(best, () =>
                            selectModel(best.name)
                          )
                          return
                        }
                        selectModel(best.name)
                      }}
                      onLongPress={(model, returnFocusTarget) => {
                        setDetailReturnFocusTo(returnFocusTarget)
                        setDetailModel(model)
                      }}
                    />
                  )}
                </For>
              </div>
              <Show when={hasLockedModels()}>
                <div class="border-t bg-muted/30 px-4 py-3 text-xs text-muted-foreground flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <Show
                      when={!hasPaymentMethod()}
                      fallback={<>Upgrade to unlock stronger models.</>}
                    >
                      Set up billing to unlock every model.
                    </Show>
                  </span>
                  <Show when={!hasPaymentMethod() && !isNativePlatform()}>
                    <button
                      type="button"
                      class="underline underline-offset-2 font-medium text-primary hover:no-underline"
                      onClick={() => {
                        props.onClose()
                        void openStripeCheckout()
                      }}
                    >
                      Set up billing
                    </button>
                  </Show>
                </div>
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

function isAccessible(minimumTier: number, userTier: number): boolean {
  return minimumTier <= userTier
}

// ---------------------------------------------------------------------------
// FamilyRow
// ---------------------------------------------------------------------------

interface FamilyRowProps {
  family: ModelFamily
  currentModelName: string | undefined
  userTier: number
  hasPaymentMethod: boolean
  creditBalanceUsd: number
  isPending: boolean
  pendingModel: string | undefined
  justSelected: string | null
  medianInputTokens: number
  medianOutputTokens: number
  medianSource: string
  reasoningEffort: string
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
      {/* Family header: click to select default flavor. */}
      <button
        type="button"
        onClick={handleClick}
        onPointerDown={handlePointerDown}
        onPointerUp={clearLongPress}
        onPointerLeave={clearLongPress}
        onPointerCancel={clearLongPress}
        class="w-full flex items-center gap-3 px-3 py-2.5 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-lg"
        aria-label={`Select ${props.family.name}`}
      >
        {/* Provider icon */}
        <div
          class="w-8 h-8 rounded-md flex items-center justify-center shrink-0 p-1.5"
          style={{
            "background-color": VENDOR_COLORS[provider()] || "#999",
          }}
        >
          {getModelIcon(
            props.family.flavors[0].displayName,
            provider(),
            "text-white"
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
              <Show
                when={
                  costEstimate() !== null &&
                  costEstimate()! > 0 &&
                  props.creditBalanceUsd > 0 &&
                  isAccessible(displayModel().minimumTier, props.userTier)
                }
              >
                <span class="font-mono">
                  ~{Math.floor(props.creditBalanceUsd / (costEstimate() ?? 1))}{" "}
                  messages
                </span>
              </Show>
            </div>
          </Show>

          <Show
            when={!hasFlavors() && displayModel().minimumTier > props.userTier}
          >
            <div class="mt-0.5 text-[11px] text-muted-foreground">
              <Show
                when={!props.hasPaymentMethod}
                fallback={<>Upgrade required</>}
              >
                Requires billing
              </Show>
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

      {/* Flavor pills: always visible for multi-flavor families. */}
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
                          ? "bg-red-500/10 text-red-500 hover:bg-red-500/20 border border-red-500/20"
                          : "bg-red-500/5 text-red-400/50 border border-red-500/10"
                        : isSelected()
                          ? expensive()
                            ? "bg-red-500 text-white shadow-sm"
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
                      - {formatCostPerPrompt(flavorCost()!)}/msg
                    </Show>
                    <Show when={expensive()}> ($$$ expensive)</Show>
                  </TooltipContent>
                </Tooltip>
              )
            }}
          </For>
        </div>
      </Show>

      {/* Reasoning effort control: shown when active model supports reasoning. */}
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

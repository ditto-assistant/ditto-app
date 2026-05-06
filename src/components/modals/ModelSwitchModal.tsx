import {
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Loader2,
  Lock,
} from "lucide-solid"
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
  getBestFlavor,
  groupIntoFamilies,
  ModelFamily,
} from "@/lib/model-families"
import { hasBillingAccess } from "@/lib/billing-state"
import { getPlatformInfo, isNativePlatform } from "@/lib/platform"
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

const FAMILY_ORDER = [
  "gemini 3.1",
  "gpt-5.4",
  "gpt 5.4",
  "gpt-5.5",
  "gpt 5.5",
  "grok",
  "kimi",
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
 * - Clicking a family row expands it so variants are easier to compare.
 * - Clicking a specific flavor card selects it.
 * - Expensive flavors can still require confirmation, except GPT-5.5.
 */
export function ModelSwitchModal(props: ModelSwitchModalProps) {
  const { promptModels, isLoadingPromptModels } = useAllServices()
  const modelPrefs = useModelPreferences()
  const userQuery = useUser()
  const { createOpenHandler } = useModal()
  const { showConfirmationDialog } = useConfirmationDialog()
  const { isMobile } = getPlatformInfo()
  const openSettingsGeneral = createOpenHandler(ModalId.settings, "general")
  const openTopUpModal = createOpenHandler(ModalId.tokenCheckout)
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
  const userHasBillingAccess = () => hasBillingAccess(userQuery.data?.billing)
  const creditBalanceUsd = () => userQuery.data?.billing.creditBalanceUsd ?? 0

  const families = createMemo(() => {
    const models = promptModels()
    if (!models.length) return []

    const grouped = groupIntoFamilies(models)

    return grouped.sort((a, b) => {
      const aFamily = getFamilyOrderIndex(a.name)
      const bFamily = getFamilyOrderIndex(b.name)
      if (aFamily !== bFamily) return aFamily - bFamily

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
    // Users without billing go straight to hosted checkout; users with billing
    // fall back to the Settings tab so they can see which tier they need.
    if (!userHasBillingAccess() && !isNativePlatform()) {
      openTopUpModal()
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
                      hasBillingAccess={userHasBillingAccess()}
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
                      when={!userHasBillingAccess()}
                      fallback={<>Set up billing to unlock stronger models.</>}
                    >
                      Set up billing to unlock more models.
                    </Show>
                  </span>
                  <Show when={!isNativePlatform()}>
                    <button
                      type="button"
                      class="underline underline-offset-2 font-medium text-primary hover:no-underline"
                      onClick={() => {
                        props.onClose()
                        openTopUpModal()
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
  if (model.name.includes("gpt-5.5")) return false
  return model.costPerMillionOutputTokens >= EXPENSIVE_OUTPUT_COST_THRESHOLD
}

function isAccessible(minimumTier: number, userTier: number): boolean {
  return minimumTier <= userTier
}

function getFamilyOrderIndex(name: string): number {
  const normalized = name.toLowerCase()
  const index = FAMILY_ORDER.findIndex((familyName) =>
    normalized.startsWith(familyName)
  )
  return index === -1 ? FAMILY_ORDER.length : index
}

// ---------------------------------------------------------------------------
// FamilyRow
// ---------------------------------------------------------------------------

interface FamilyRowProps {
  family: ModelFamily
  currentModelName: string | undefined
  userTier: number
  hasBillingAccess: boolean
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
  const [isExpanded, setIsExpanded] = createSignal(false)
  const [isReasoningExpanded, setIsReasoningExpanded] = createSignal(false)

  const isActiveFamily = () =>
    props.family.flavors.some((f) => f.name === props.currentModelName)

  const activeFlavor = () =>
    props.family.flavors.find((f) => f.name === props.currentModelName)

  const hasFlavors = () => props.family.flavors.length > 1

  const displayModel = () =>
    activeFlavor() || getBestFlavor(props.family, props.userTier)

  const hasReasoning = () => displayModel().maxReasoningLevel > 0

  const selectedReasoningLabel = () =>
    REASONING_LEVELS.find((level) => level.value === props.reasoningEffort)
      ?.label ?? "Off"

  // Cost-per-prompt estimate for the displayed flavor
  const getCostEstimate = (model: LLMModel) => {
    if (props.medianInputTokens === 0 && props.medianOutputTokens === 0)
      return null
    return estimateCostPerPrompt(
      model,
      props.medianInputTokens,
      props.medianOutputTokens
    )
  }

  const costEstimate = () => getCostEstimate(displayModel())

  const estimatedMessages = (model: LLMModel) => {
    const estimate = getCostEstimate(model)
    if (!estimate || estimate <= 0 || props.creditBalanceUsd <= 0) return null
    return Math.max(0, Math.floor(props.creditBalanceUsd / estimate))
  }

  const costTooltipText = () =>
    props.medianSource === "personal"
      ? "Estimated cost based on your message history"
      : "Estimated cost based on typical Ditto messages"

  const formatReadableCost = (cost: number) => {
    if (cost === 0) return "Free"
    if (cost < 0.001) return "<$0.001"
    if (cost < 0.01) return `$${cost.toFixed(4)}`
    if (cost < 1) return `$${cost.toFixed(3)}`
    return `$${cost.toFixed(2)}`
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
    if (hasFlavors()) {
      setIsExpanded((value) => !value)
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
        "rounded-lg border border-transparent transition-colors",
        isActiveFamily() ? "bg-accent" : "hover:bg-accent/30"
      )}
    >
      {/* Family header: click to expand variants. */}
      <button
        type="button"
        onClick={handleClick}
        onPointerDown={handlePointerDown}
        onPointerUp={clearLongPress}
        onPointerLeave={clearLongPress}
        onPointerCancel={clearLongPress}
        class="w-full flex items-center gap-3 px-3 py-3 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-lg"
        aria-expanded={hasFlavors() ? isExpanded() : undefined}
        aria-label={`${props.family.name} model options`}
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

        {/* Family name + primary value */}
        <div class="flex-1 min-w-0">
          <div class="flex items-start justify-between gap-3">
            <span class="text-base font-semibold leading-tight truncate">
              {props.family.name}
            </span>
            <Show
              when={
                estimatedMessages(displayModel()) !== null &&
                isAccessible(displayModel().minimumTier, props.userTier)
              }
            >
              <span class="shrink-0 rounded-md bg-muted px-2 py-1 text-sm font-medium tabular-nums text-foreground">
                {estimatedMessages(displayModel())} messages
              </span>
            </Show>
          </div>
          <div class="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <Show when={hasFlavors()}>
              <span>{props.family.flavors.length} variants</span>
            </Show>
            <Show when={hasFlavors() && activeFlavor()}>
              <span>{activeFlavor()?.modelFlavor} selected</span>
            </Show>
            <Show
              when={costEstimate() !== null && (!hasFlavors() || isExpanded())}
            >
              <Tooltip>
                <TooltipTrigger as="span" class="tabular-nums">
                  {formatReadableCost(costEstimate()!)} per message
                </TooltipTrigger>
                <TooltipContent>{costTooltipText()}</TooltipContent>
              </Tooltip>
            </Show>
            <Show when={displayModel().minimumTier > props.userTier}>
              <span>
                <Show
                  when={!props.hasBillingAccess}
                  fallback={<>Upgrade required</>}
                >
                  Requires billing
                </Show>
              </span>
            </Show>
          </div>
        </div>

        {/* Active indicator */}
        <div class="flex shrink-0 items-center gap-2">
          <Show when={isActiveFamily()}>
            <Show
              when={!isPendingInFamily()}
              fallback={<Loader2 class="h-5 w-5 animate-spin text-primary" />}
            >
              <Check class="h-5 w-5 text-primary" />
            </Show>
          </Show>
          <Show when={hasFlavors()}>
            <ChevronDown
              class={cn(
                "h-4 w-4 text-muted-foreground transition-transform",
                isExpanded() && "rotate-180"
              )}
            />
          </Show>
        </div>
      </button>

      {/* Variants: progressive disclosure for multi-flavor families. */}
      <Show when={hasFlavors() && isExpanded()}>
        <div
          class="grid gap-2 px-3 pb-3"
          role="radiogroup"
          aria-label={`${props.family.name} variants`}
        >
          <For each={props.family.flavors}>
            {(flavor) => (
              <VariantButton
                familyName={props.family.name}
                flavor={flavor}
                isSelected={flavor.name === props.currentModelName}
                isPending={
                  props.isPending && props.pendingModel === flavor.name
                }
                isAccessible={flavor.minimumTier <= props.userTier}
                isJustSelected={props.justSelected === flavor.name}
                estimatedMessages={estimatedMessages(flavor)}
                cost={getCostEstimate(flavor)}
                formatReadableCost={formatReadableCost}
                onSelect={() => props.onSelectPill(flavor.name)}
              />
            )}
          </For>
        </div>
      </Show>

      {/* Reasoning effort control: only the active value is shown first. */}
      <Show when={isActiveFamily() && hasReasoning()}>
        <div class="px-3 pb-3">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              setIsReasoningExpanded((value) => !value)
            }}
            class="flex w-full items-center justify-between rounded-md bg-muted/70 px-3 py-2 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            aria-expanded={isReasoningExpanded()}
          >
            <span class="text-sm font-medium">Intelligence</span>
            <span class="flex items-center gap-2 text-sm text-muted-foreground">
              {selectedReasoningLabel()}
              <ChevronRight
                class={cn(
                  "h-4 w-4 transition-transform",
                  isReasoningExpanded() && "rotate-90"
                )}
              />
            </span>
          </button>
          <Show when={isReasoningExpanded()}>
            <div
              class="mt-2 grid gap-1"
              role="radiogroup"
              aria-label={`${props.family.name} intelligence`}
            >
              <For
                each={REASONING_LEVELS.slice(
                  0,
                  displayModel().maxReasoningLevel
                )}
              >
                {(level) => (
                  <button
                    type="button"
                    role="radio"
                    aria-checked={props.reasoningEffort === level.value}
                    onClick={(e) => {
                      e.stopPropagation()
                      props.onReasoningChange(
                        props.reasoningEffort === level.value ? "" : level.value
                      )
                      setIsReasoningExpanded(false)
                    }}
                    class={cn(
                      "flex items-center justify-between rounded-md px-3 py-2.5 text-left text-base transition-colors",
                      "focus:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                      props.reasoningEffort === level.value
                        ? "bg-primary/15 text-foreground"
                        : "hover:bg-muted text-foreground"
                    )}
                  >
                    <span>{level.label}</span>
                    <Show when={props.reasoningEffort === level.value}>
                      <Check class="h-4 w-4 text-primary" />
                    </Show>
                  </button>
                )}
              </For>
            </div>
          </Show>
        </div>
      </Show>
    </div>
  )
}

interface VariantButtonProps {
  familyName: string
  flavor: LLMModel
  isSelected: boolean
  isPending: boolean
  isAccessible: boolean
  isJustSelected: boolean
  estimatedMessages: number | null
  cost: number | null
  formatReadableCost: (cost: number) => string
  onSelect: () => void
}

function VariantButton(props: VariantButtonProps) {
  return (
    <Tooltip>
      <TooltipTrigger
        as="button"
        type="button"
        role="radio"
        aria-checked={props.isSelected}
        aria-label={`${props.familyName} ${props.flavor.modelFlavor || props.flavor.displayName}`}
        onClick={(e: MouseEvent) => {
          e.stopPropagation()
          props.onSelect()
        }}
        class={cn(
          "flex items-center justify-between gap-3 rounded-md border px-3 py-2.5 text-left",
          "focus:outline-none focus-visible:ring-2 focus-visible:ring-primary",
          "transition-all duration-200",
          props.isJustSelected &&
            "scale-[1.02] shadow-md motion-reduce:scale-100 motion-reduce:shadow-none",
          props.isSelected
            ? "border-primary bg-primary/15"
            : props.isAccessible
              ? "border-border bg-background hover:bg-muted"
              : "border-border bg-muted/40 text-muted-foreground"
        )}
      >
        <span class="min-w-0">
          <span class="flex items-center gap-2 text-base font-semibold">
            <Show when={props.isPending}>
              <Loader2 class="h-4 w-4 animate-spin" />
            </Show>
            {props.flavor.modelFlavor || props.flavor.displayName}
            <Show when={!props.isAccessible}>
              <Lock class="h-3.5 w-3.5" />
            </Show>
          </span>
          <Show when={props.cost !== null}>
            <span class="mt-0.5 block text-sm text-muted-foreground tabular-nums">
              {props.formatReadableCost(props.cost!)} per message
            </span>
          </Show>
        </span>
        <span class="flex shrink-0 items-center gap-2">
          <Show when={props.estimatedMessages !== null}>
            <span class="rounded-md bg-muted px-2 py-1 text-sm font-medium tabular-nums text-foreground">
              {props.estimatedMessages} messages
            </span>
          </Show>
          <Show when={props.isSelected}>
            <Check class="h-5 w-5 text-primary" />
          </Show>
        </span>
      </TooltipTrigger>
      <TooltipContent>
        {props.flavor.displayName}
        <Show when={props.cost !== null}>
          {" "}
          - {props.formatReadableCost(props.cost!)} per message
        </Show>
      </TooltipContent>
    </Tooltip>
  )
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const REASONING_LEVELS = [
  { value: "minimal", label: "Minimal" },
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "xhigh", label: "Extra High" },
] as const

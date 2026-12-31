import { Bot, Check, Columns2, Info, Loader2, Lock, Star } from "lucide-solid"
import { Component, For, onCleanup, Show } from "solid-js"
import { LLMModel } from "@/api/services"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { msg, T, useT } from "@/i18n"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import {
  getBestFlavor,
  getModelFamilyProLayout,
  ModelFamily,
  modelFamilyBaseFlavor,
  modelFamilyDefaultFlavors,
  modelFamilyFlavorForProMode,
  modelFamilyFlavorLabel,
} from "@/lib/model-families"
import { getProviderFilterLabel } from "@/lib/model-filter-options"
import { reasoningLevelsForModel } from "@/lib/model-reasoning"
import { getPlatformInfo } from "@/lib/platform"
import { cn } from "@/lib/utils"
import { getModelIcon } from "@/lib/vendor-utils"
import { Vendor } from "@/types/llm"
import { mayKeepPrompts, modelDataPolicy } from "./modelDataPolicy"
import "./ModelCard.css"

const LONG_PRESS_DURATION = 400
const EXPENSIVE_OUTPUT_COST_THRESHOLD = 50

export interface ModelFamilyRowProps {
  id?: string
  family: ModelFamily
  keyboardHighlighted?: boolean
  currentModelName: string | undefined
  recommendedModelName: string | undefined
  recommendationLabel?: string
  userTier: number
  isModelAccessible: (model: LLMModel) => boolean
  isPending: boolean
  disabled?: boolean
  pendingModel: string | undefined
  justSelected: string | null
  fusionEnabled: boolean
  isInFusion: (model: LLMModel) => boolean
  reasoningEffort: string
  isStarred: (model: LLMModel) => boolean
  onToggleStar: (model: LLMModel) => void
  onReasoningChange: (effort: string) => void
  onSelectPill: (name: string) => void
  onSelectDefault?: () => void
  onLongPress: (model: LLMModel, returnFocusTo: HTMLElement | null) => void
  onShowDetails?: (model: LLMModel, returnFocusTo: HTMLElement) => void
  onToggleCompare?: (model: LLMModel) => void
  isCompared?: (model: LLMModel) => boolean
  comparisonFull?: boolean
  /** Gallery callers retain their existing default-flavor policy. */
  displayModelOverride?: LLMModel
  showReasoningControls?: boolean
  inaccessibleHint?: string
  presentation?: "list" | "card"
}

export function isExpensiveModel(model: LLMModel): boolean {
  return model.costPerMillionOutputTokens >= EXPENSIVE_OUTPUT_COST_THRESHOLD
}

export function getBestAccessibleFlavor(
  family: ModelFamily,
  userTier: number,
  isModelAccessible: (model: LLMModel) => boolean
): LLMModel {
  const defaultFlavors = modelFamilyDefaultFlavors(family)
  const accessible = defaultFlavors.filter(isModelAccessible)
  if (accessible.length === 0) return getBestFlavor(family, userTier)
  const affordable = accessible.filter((flavor) => !isExpensiveModel(flavor))
  if (affordable.length > 0) return affordable[affordable.length - 1]
  return accessible[0]
}

export const ModelFamilyRow: Component<ModelFamilyRowProps> = (props) => {
  const t = useT()
  const provider = () => props.family.provider as Vendor
  const { isMobile } = getPlatformInfo()

  const isActiveFamily = () =>
    props.family.flavors.some(
      (flavor) => flavor.name === props.currentModelName
    )

  const isRecommendedFamily = () =>
    !!props.recommendedModelName &&
    props.family.flavors.some(
      (flavor) => flavor.name === props.recommendedModelName
    )

  const isFusedFamily = () =>
    props.fusionEnabled && props.isInFusion(displayModel())

  const isHighlighted = () =>
    props.fusionEnabled ? isFusedFamily() : isActiveFamily()

  const activeFlavor = () =>
    props.family.flavors.find(
      (flavor) => flavor.name === props.currentModelName
    )

  // The in-use row names the exact model, as the composer chip does, so
  // "GPT-5.6" here and "GPT-5.6 Luna" there do not read as two choices.
  const rowName = () => activeFlavor()?.displayName || props.family.name

  const hasFlavors = () => props.family.flavors.length > 1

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
    props.displayModelOverride ||
    activeFlavor() ||
    getBestAccessibleFlavor(
      props.family,
      props.userTier,
      props.isModelAccessible
    )

  const reasoningLevels = () => reasoningLevelsForModel(displayModel())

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
    props.onSelectPill(displayModel().name)
  }

  const handleVariantKeyDown = (
    event: KeyboardEvent & {
      currentTarget: HTMLDivElement
    }
  ) => {
    if (props.fusionEnabled) return
    const direction = ["ArrowRight", "ArrowDown"].includes(event.key)
      ? 1
      : ["ArrowLeft", "ArrowUp"].includes(event.key)
        ? -1
        : 0
    if (!direction && event.key !== "Home" && event.key !== "End") return
    const radios = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>(
        'button[role="radio"]'
      )
    )
    const index = radios.indexOf(event.target as HTMLButtonElement)
    if (index < 0) return
    event.preventDefault()
    event.stopPropagation()
    const nextIndex =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? radios.length - 1
          : (index + direction + radios.length) % radios.length
    radios[nextIndex].focus({ preventScroll: true })
    radios[nextIndex].click()
  }

  onCleanup(clearLongPress)

  const isPendingInFamily = () =>
    props.isPending &&
    props.family.flavors.some((flavor) => flavor.name === props.pendingModel)

  return (
    <div
      id={props.id}
      role="group"
      aria-label={t(msg("{{name}} model options"), { name: props.family.name })}
      data-keyboard-highlighted={props.keyboardHighlighted ? "true" : undefined}
      data-selected={isHighlighted() ? "true" : undefined}
      data-presentation={props.presentation || "list"}
      class="model-family-row"
    >
      <div class="model-family-main">
        <button
          type="button"
          disabled={props.disabled}
          onClick={handleClick}
          onPointerDown={handlePointerDown}
          onPointerUp={clearLongPress}
          onPointerLeave={clearLongPress}
          onPointerCancel={clearLongPress}
          class="model-family-select"
          role={props.fusionEnabled ? "checkbox" : undefined}
          aria-checked={
            props.fusionEnabled
              ? isFusedFamily()
                ? "true"
                : "false"
              : undefined
          }
          aria-pressed={
            props.fusionEnabled
              ? undefined
              : isActiveFamily()
                ? "true"
                : "false"
          }
          aria-busy={isPendingInFamily() ? "true" : undefined}
          aria-label={
            props.fusionEnabled
              ? isFusedFamily()
                ? t(msg("Remove {{name}} from fusion"), {
                    name: rowName(),
                  })
                : t(msg("Add {{name}} to fusion"), { name: rowName() })
              : t(msg("Select {{name}}"), { name: rowName() })
          }
        >
          <div class="model-family-provider-icon" aria-hidden="true">
            {getModelIcon(
              props.family.flavors[0].displayName,
              provider(),
              "text-foreground",
              props.family.flavors[0].name
            ) ?? <Bot class="h-5 w-5" />}
          </div>

          <div class="min-w-0 flex-1">
            <div class="model-family-heading">
              <span class="model-family-name">{rowName()}</span>
              <Show when={isRecommendedFamily()}>
                <span class="model-family-recommendation">
                  {props.recommendationLabel || <T>Recommended</T>}
                </span>
              </Show>
              <Show when={isExpensiveModel(displayModel())}>
                <span class="model-family-cost-warning">
                  <T>High cost</T>
                </span>
              </Show>
            </div>
            <Show when={props.presentation === "card"}>
              <div class="model-family-subtitle">
                <span>
                  {getProviderFilterLabel({
                    id: displayModel().provider,
                    label: displayModel().provider,
                  })}
                </span>
                <Show when={hasFlavors()}>
                  <span>
                    {modelFamilyFlavorLabel(props.family, displayModel())}
                  </span>
                </Show>
              </div>
            </Show>
            <div class="model-family-metadata">
              <Show when={hasFlavors() && props.presentation !== "card"}>
                <span>
                  {modelFamilyFlavorLabel(props.family, displayModel())}
                </span>
              </Show>
              <Show when={privacyBadge(displayModel(), props.fusionEnabled)}>
                {(badge) => (
                  <span class="model-family-privacy">{t(badge())}</span>
                )}
              </Show>
              <For each={modelBadges(displayModel())}>
                {(badge) => <span>{t(badge)}</span>}
              </For>
              <Show when={(displayModel().contextLength ?? 0) > 0}>
                <span>
                  {t(msg("{{count}} context"), {
                    count: new Intl.NumberFormat(undefined, {
                      notation: "compact",
                      maximumFractionDigits: 1,
                    }).format(displayModel().contextLength!),
                  })}
                </span>
              </Show>
              <Show when={modelCostLabel(displayModel(), t)}>
                {(costLabel) => (
                  <span class="model-family-cost tabular-nums">
                    {costLabel()}
                  </span>
                )}
              </Show>
            </div>

            <Show
              when={
                props.presentation === "card"
                  ? !props.family.flavors.some(props.isModelAccessible)
                  : !hasFlavors() && !props.isModelAccessible(displayModel())
              }
            >
              <div class="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground">
                <Lock class="h-3 w-3" />
                {props.inaccessibleHint || t(msg("Add credits to unlock"))}
              </div>
            </Show>
          </div>

          <div class="model-family-state h-5 w-5 flex-shrink-0">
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
        <Show when={props.onShowDetails}>
          <button
            type="button"
            class="model-family-secondary-action"
            aria-label={t(msg("View details for {{name}}"), {
              name: displayModel().displayName,
            })}
            onClick={(event) => {
              event.stopPropagation()
              props.onShowDetails?.(displayModel(), event.currentTarget)
            }}
          >
            <Info class="h-4 w-4" />
          </button>
        </Show>
        <Show when={props.onToggleCompare}>
          <Show
            when={hasFlavors()}
            fallback={
              <button
                type="button"
                class="model-family-secondary-action model-family-compare"
                aria-label={t(msg("Compare {{name}}"), {
                  name: displayModel().displayName,
                })}
                aria-pressed={
                  (props.isCompared?.(displayModel()) ?? false)
                    ? "true"
                    : "false"
                }
                disabled={
                  props.comparisonFull && !props.isCompared?.(displayModel())
                }
                onClick={(event) => {
                  event.stopPropagation()
                  props.onToggleCompare?.(displayModel())
                }}
              >
                <Columns2 class="h-4 w-4" aria-hidden="true" />
                <span>
                  <T>Compare</T>
                </span>
              </button>
            }
          >
            <DropdownMenu>
              <DropdownMenuTrigger
                class="model-family-secondary-action model-family-compare"
                aria-label={t(msg("Compare variants of {{name}}"), {
                  name: props.family.name,
                })}
                onClick={(event: MouseEvent) => event.stopPropagation()}
              >
                <Columns2 class="h-4 w-4" aria-hidden="true" />
                <span>
                  <T>Compare</T>
                </span>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <For each={props.family.flavors}>
                  {(flavor) => (
                    <DropdownMenuItem
                      disabled={
                        props.comparisonFull && !props.isCompared?.(flavor)
                      }
                      onSelect={() => props.onToggleCompare?.(flavor)}
                    >
                      <Check
                        class={cn(
                          "h-4 w-4",
                          !props.isCompared?.(flavor) && "invisible"
                        )}
                        aria-hidden="true"
                      />
                      <span>{flavor.displayName}</span>
                    </DropdownMenuItem>
                  )}
                </For>
              </DropdownMenuContent>
            </DropdownMenu>
          </Show>
        </Show>
        <button
          type="button"
          class="model-family-secondary-action"
          aria-pressed={props.isStarred(displayModel()) ? "true" : "false"}
          aria-label={
            props.isStarred(displayModel())
              ? t(msg("Remove {{name}} from favorites"), {
                  name: displayModel().displayName,
                })
              : t(msg("Add {{name}} to favorites"), {
                  name: displayModel().displayName,
                })
          }
          onClick={(event) => {
            event.stopPropagation()
            props.onToggleStar(displayModel())
          }}
        >
          <Star
            class={cn(
              "h-4 w-4",
              props.isStarred(displayModel()) &&
                "fill-current text-[var(--app-warning,var(--status-warning))]"
            )}
          />
        </button>
      </div>

      <Show when={hasFlavors()}>
        <div
          class="model-family-options"
          role="group"
          aria-label={t(msg("{{name}} variants"), { name: props.family.name })}
        >
          <div
            class="flex flex-wrap items-center gap-1.5"
            role={props.fusionEnabled ? "group" : "radiogroup"}
            aria-label={t(msg("{{name}} primary variants"), {
              name: props.family.name,
            })}
            onKeyDown={handleVariantKeyDown}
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
                    disabled={props.disabled}
                    role={props.fusionEnabled ? "checkbox" : "radio"}
                    aria-checked={isSelected() ? "true" : "false"}
                    tabindex={
                      props.fusionEnabled ||
                      (selectedBaseFlavor()?.name ||
                        visibleFlavors()[0]?.name) === flavor.name
                        ? 0
                        : -1
                    }
                    aria-label={`${props.family.name} ${modelFamilyFlavorLabel(
                      props.family,
                      targetFlavor()
                    )}`}
                    title={targetFlavor().displayName}
                    onClick={(event: MouseEvent) => {
                      event.stopPropagation()
                      props.onSelectPill(targetFlavor().name)
                    }}
                    class={cn(
                      "model-family-option flex items-center whitespace-nowrap text-xs font-medium",
                      isJustSelected() && "is-just-selected",
                      expensive() && !isSelected()
                        ? accessible()
                          ? "border border-destructive/20 bg-destructive/10 text-destructive hover:bg-destructive/20"
                          : "border border-destructive/10 bg-destructive/5 text-destructive/50"
                        : isSelected()
                          ? expensive() && !props.fusionEnabled
                            ? "bg-destructive text-destructive-foreground"
                            : "bg-primary text-primary-foreground"
                          : accessible()
                            ? "bg-muted text-foreground hover:bg-muted-foreground/20"
                            : "bg-muted/50 text-muted-foreground/50"
                    )}
                  >
                    <Show when={props.fusionEnabled && isSelected()}>
                      <Check class="mr-1 h-3 w-3" />
                    </Show>
                    <Show when={isPending()}>
                      <Loader2 class="mr-1 h-3 w-3 animate-spin" />
                    </Show>
                    {flavorLabel()}
                    <Show when={!accessible()}>
                      <Lock class="ml-1 h-2.5 w-2.5" />
                    </Show>
                  </button>
                )
              }}
            </For>
          </div>

          <Show when={proVariantLayout()}>
            <button
              type="button"
              disabled={props.disabled}
              role="switch"
              aria-checked={isProSelected() ? "true" : "false"}
              aria-label={t(msg("Use {{name}} Pro variants"), {
                name: props.family.name,
              })}
              onClick={(event) => {
                event.stopPropagation()
                if (!props.disabled) toggleProMode()
              }}
              class={cn(
                "model-family-option inline-flex items-center gap-1.5 text-xs font-medium",
                isProSelected()
                  ? "bg-primary/10 text-primary ring-1 ring-inset ring-primary/40"
                  : "bg-muted text-muted-foreground hover:bg-muted-foreground/20 hover:text-foreground"
              )}
            >
              <span>
                <T>Pro</T>
              </span>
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

      <Show
        when={
          !props.fusionEnabled &&
          props.showReasoningControls !== false &&
          isActiveFamily() &&
          reasoningLevels().length > 0
        }
      >
        <div class="model-family-options model-family-reasoning">
          <span class="flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
            <T>Reasoning</T>
            <Tooltip>
              <TooltipTrigger
                type="button"
                aria-label={t(msg("What is reasoning effort?"))}
                class="model-family-secondary-action"
                onClick={(event) => event.stopPropagation()}
              >
                <Info class="h-3 w-3" />
              </TooltipTrigger>
              <TooltipContent class="max-w-[220px]">
                <T>
                  Available levels match this model's routing provider. More
                  effort is slower, more thorough, and costs more.
                </T>
              </TooltipContent>
            </Tooltip>
          </span>
          <div
            class="flex flex-wrap gap-1.5"
            role="group"
            aria-label={t(msg("Reasoning effort"))}
          >
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation()
                if (!props.disabled) props.onReasoningChange("")
              }}
              class={cn(
                "model-family-option font-medium text-xs",
                !props.reasoningEffort
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted text-muted-foreground hover:bg-muted-foreground/20 hover:text-foreground"
              )}
              disabled={props.disabled}
              aria-pressed={!props.reasoningEffort ? "true" : "false"}
            >
              <T>Auto</T>
            </button>
            <For each={reasoningLevels()}>
              {(level) => (
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation()
                    if (!props.disabled) props.onReasoningChange(level.value)
                  }}
                  class={cn(
                    "model-family-option font-medium text-xs",
                    props.reasoningEffort === level.value
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-muted-foreground hover:bg-muted-foreground/20 hover:text-foreground"
                  )}
                  disabled={props.disabled}
                  aria-pressed={
                    props.reasoningEffort === level.value ? "true" : "false"
                  }
                >
                  {t(level.label)}
                </button>
              )}
            </For>
          </div>
        </div>
      </Show>
    </div>
  )
}

function privacyBadge(
  model: LLMModel,
  fusionEnabled: boolean
): string | undefined {
  // A blended answer goes to several providers, and what one model's label says
  // doesn't hold for it.
  if (fusionEnabled) return undefined
  // Only what the server reports, so the badges and the details agree.
  const policy = modelDataPolicy(model)
  if (policy === "tee") return "TEE"
  if (policy === "zero-retention") return msg("No data retention")
  return mayKeepPrompts(model) ? msg("May keep prompts") : undefined
}

function modelBadges(model: LLMModel) {
  const badges: string[] = []
  if (reasoningLevelsForModel(model).length > 0) badges.push(msg("Reasoning"))
  if (model.supportsTools) badges.push(msg("Tools"))
  if (
    model.attachableImageCount > 0 ||
    model.inputModalities?.includes("image")
  )
    badges.push(msg("Images"))
  if (model.inputModalities?.includes("video")) badges.push(msg("Video"))
  if ((model.attachableAudioFiles ?? 0) > 0) badges.push(msg("Audio"))
  if ((model.attachableFileCount ?? 0) > 0) badges.push(msg("Files"))
  return badges
}

function modelCostLabel(model: LLMModel, t: ReturnType<typeof useT>) {
  if (model.modelFlavor === "Free") return t(msg("Free"))
  if (
    model.hasCatalogPricing !== true &&
    model.costPerMillionInputTokens <= 0 &&
    model.costPerMillionOutputTokens <= 0
  ) {
    return ""
  }
  return t(msg("{{input}}/M in · {{output}}/M out"), {
    input: pricePerMillionLabel(model.costPerMillionInputTokens),
    output: pricePerMillionLabel(model.costPerMillionOutputTokens),
  })
}

function pricePerMillionLabel(value: number) {
  if (value === 0) return "$0"
  if (value < 0.01) return `<$0.01`
  if (value < 1) return `$${value.toFixed(2)}`
  return `$${value.toFixed(value % 1 === 0 ? 0 : 2)}`
}

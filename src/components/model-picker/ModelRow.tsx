import {
  Check,
  Cpu,
  Info,
  Loader2,
  Lock,
  Plus,
  ShieldCheck,
  Star,
} from "lucide-solid"
import { Component, createMemo, onCleanup, Show } from "solid-js"
import { Key } from "@solid-primitives/keyed"
import { ModelProviderQuote, quoteTotalPerMillion } from "@/api/modelPolicy"
import type { LLMModel } from "@/api/services"
import { msg, useT } from "@/i18n"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import {
  getModelFamilyProLayout,
  ModelFamily,
  modelFamilyBaseFlavor,
  modelFamilyFlavorForProMode,
  modelFamilyFlavorLabel,
} from "@/lib/model-families"
import { getPlatformInfo } from "@/lib/platform"
import { cn } from "@/lib/utils"
import { getModelIcon } from "@/lib/vendor-utils"
import {
  familyId,
  getBestAccessibleFlavor,
  isExpensiveModel,
  modelSlug,
} from "./model-picker-utils"

const LONG_PRESS_DURATION = 400

export interface ModelRowProps {
  family: ModelFamily
  /** DOM id for keyboard navigation (`aria-activedescendant`). */
  id?: string
  keyboardHighlighted?: boolean
  /**
   * Selection state is read through accessors so a selection change re-runs
   * only this row's derived state — never the list that owns the rows.
   */
  isSelectedModel: (model: LLMModel) => boolean
  fusionMode: () => boolean
  isInPanel: (model: LLMModel) => boolean
  /** True while a save for this model (or an alias of it) is in flight. */
  isPendingModel: (model: LLMModel) => boolean
  /** Stars belong to the family, so the row asks about the family. */
  isStarred: (family: ModelFamily) => boolean
  showStar: boolean
  userTier: number
  isModelAccessible: (model: LLMModel) => boolean
  quotesFor: (slug: string) => ModelProviderQuote[]
  onSelect: (model: LLMModel) => void
  onTogglePanel: (model: LLMModel) => void
  onToggleStar: (family: ModelFamily) => void
  onLocked: (model: LLMModel) => void
  onShowDetails: (model: LLMModel, anchor: HTMLElement | null) => void
}

/**
 * One family (e.g. "GPT-5.6") in the picker list: the model maker's icon, the
 * family name, a provider hint derived from live quotes (the only place
 * inference providers appear), tier/variant pills, star and info actions.
 * Rows never carry provider or reasoning pills.
 */
export const ModelRow: Component<ModelRowProps> = (props) => {
  const t = useT()
  const { isMobile } = getPlatformInfo()

  // Memoized by reference so a selection change elsewhere in the list does
  // not re-run this row's icon/label effects (they only track displayModel).
  const activeFlavor = createMemo(() =>
    props.family.flavors.find((flavor) => props.isSelectedModel(flavor))
  )
  const isActiveFamily = () => !!activeFlavor()

  const proVariantLayout = () => getModelFamilyProLayout(props.family)
  const visibleFlavors = () =>
    proVariantLayout()?.baseFlavors || props.family.flavors
  const hasFlavors = () => props.family.flavors.length > 1
  /**
   * Multi-tier families are titled by family ("GPT-5.6") with the tiers as
   * pills; a single-tier family names the model itself ("Claude Sonnet 4.6")
   * so the tier is never hidden.
   */
  const title = () =>
    hasFlavors()
      ? props.family.name
      : displayModel().index?.displayName || props.family.name

  const displayModel = createMemo(
    () =>
      activeFlavor() ||
      getBestAccessibleFlavor(
        props.family,
        props.userTier,
        props.isModelAccessible
      )
  )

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

  const isPendingInFamily = () =>
    props.family.flavors.some((flavor) => props.isPendingModel(flavor))

  /** The same model is also served through confidential (TEE) inference. */
  const confidentialAvailable = () =>
    (props.family.aliases?.[displayModel().name] ?? [displayModel()]).some(
      (row) => row.index?.confidential
    )

  const inPanel = () => props.fusionMode() && props.isInPanel(displayModel())

  const accessible = () => props.isModelAccessible(displayModel())

  const quoteSummary = createMemo(() => {
    const model = displayModel()
    const quotes = props.quotesFor(modelSlug(model))
    const listTotal =
      model.costPerMillionInputTokens + model.costPerMillionOutputTokens
    let best: ModelProviderQuote | undefined
    let bestTotal = Number.POSITIVE_INFINITY
    for (const quote of quotes) {
      const total = quoteTotalPerMillion(quote)
      if (total !== null && total < bestTotal) {
        best = quote
        bestTotal = total
      }
    }
    const providerCount = quotes.length
    const discount =
      best && listTotal > 0 && bestTotal < listTotal
        ? Math.round((1 - bestTotal / listTotal) * 100)
        : 0
    return {
      best,
      providerCount,
      discount,
      hasByok: quotes.some((quote) => quote.byok),
    }
  })

  const priceLabel = () => {
    const model = displayModel()
    const summary = quoteSummary()
    const input =
      summary.best?.inputPerMillion ?? model.costPerMillionInputTokens
    const output =
      summary.best?.outputPerMillion ?? model.costPerMillionOutputTokens
    if (input === 0 && output === 0) return t(msg("Free"))
    return t(msg("{{input}} in · {{output}} out /M"), {
      input: pricePerMillionLabel(input),
      output: pricePerMillionLabel(output),
    })
  }

  const handleActivate = () => {
    const model = displayModel()
    if (!accessible()) {
      props.onLocked(model)
      return
    }
    props.onSelect(model)
  }

  let longPressTimer: ReturnType<typeof setTimeout> | null = null
  let isLongPress = false
  let longPressTarget: HTMLElement | null = null
  const handlePointerDown = (event: PointerEvent) => {
    if (!isMobile) return
    isLongPress = false
    longPressTarget = event.currentTarget as HTMLElement
    longPressTimer = setTimeout(() => {
      isLongPress = true
      triggerHaptic(HapticPattern.Medium)
      props.onShowDetails(displayModel(), longPressTarget)
    }, LONG_PRESS_DURATION)
  }
  const clearLongPress = () => {
    if (longPressTimer) {
      clearTimeout(longPressTimer)
      longPressTimer = null
    }
  }
  onCleanup(clearLongPress)

  return (
    <div
      id={props.id}
      role="group"
      aria-label={t(msg("{{name}} model options"), { name: props.family.name })}
      data-testid="model-row"
      data-family-id={familyId(props.family)}
      data-selected={isActiveFamily() ? "true" : undefined}
      data-keyboard-highlighted={props.keyboardHighlighted ? "true" : undefined}
      class={cn(
        "rounded-lg border border-transparent transition-colors",
        props.keyboardHighlighted
          ? "border-primary/60 bg-accent ring-2 ring-inset ring-primary/50"
          : isActiveFamily()
            ? "border-primary/20 bg-accent"
            : inPanel()
              ? "border-primary/40 bg-primary/5"
              : "hover:border-border hover:bg-accent/25"
      )}
    >
      <div class="flex items-stretch">
        <button
          type="button"
          class={cn(
            "flex min-w-0 flex-1 items-center gap-3 px-3 py-2.5 text-left",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring rounded-l-lg",
            // Touch feedback: pressed rows tint immediately and never show the
            // iOS text-selection callout during the long-press peek.
            "touch-manipulation select-none transition-colors active:bg-accent/70",
            !accessible() && "opacity-70"
          )}
          aria-pressed={isActiveFamily()}
          aria-label={
            isActiveFamily()
              ? t(msg("{{name}} (selected)"), {
                  name: displayModel().displayName,
                })
              : displayModel().displayName
          }
          data-model-name={displayModel().name}
          onClick={() => {
            if (isLongPress) {
              isLongPress = false
              return
            }
            handleActivate()
          }}
          onPointerDown={handlePointerDown}
          onPointerUp={clearLongPress}
          onPointerLeave={clearLongPress}
          onPointerCancel={clearLongPress}
          onContextMenu={(event) => {
            if (isMobile) event.preventDefault()
          }}
        >
          <span
            class="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-muted/60 p-1.5"
            aria-hidden="true"
          >
            {getModelIcon(displayModel().name, props.family.provider) ?? (
              <Cpu class="h-full w-full text-muted-foreground" />
            )}
          </span>
          <span class="flex min-w-0 flex-1 flex-col gap-0.5">
            <span class="flex min-w-0 items-center gap-1.5">
              <span class="truncate text-sm font-medium">{title()}</span>
              <Show when={displayModel().recommended}>
                <span class="shrink-0 rounded-full bg-primary/10 px-1.5 py-px text-[10px] font-medium text-primary">
                  {t(msg("Pick"))}
                </span>
              </Show>
              <Show when={isExpensiveModel(displayModel())}>
                <span class="shrink-0 rounded-full bg-amber-500/15 px-1.5 py-px text-[10px] font-medium text-amber-600 dark:text-amber-400">
                  {t(msg("Pricey"))}
                </span>
              </Show>
              <Show when={!accessible()}>
                <Lock
                  class="h-3 w-3 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
              </Show>
            </span>
            <span
              class="flex min-w-0 flex-wrap items-center gap-x-1.5 text-[11px] text-muted-foreground"
              data-model-row-quote="true"
            >
              <span class="truncate">{priceLabel()}</span>
              <Show when={quoteSummary().providerCount > 0}>
                <span aria-hidden="true">·</span>
                <span class="whitespace-nowrap">
                  {quoteSummary().providerCount === 1
                    ? t(msg("1 provider"))
                    : t(msg("{{count}} providers"), {
                        count: quoteSummary().providerCount,
                      })}
                </span>
              </Show>
              <Show when={quoteSummary().discount > 0}>
                <span class="whitespace-nowrap font-medium text-emerald-600 dark:text-emerald-400">
                  {t(msg("−{{percent}}% via {{provider}}"), {
                    percent: quoteSummary().discount,
                    provider: quoteSummary().best?.provider ?? "",
                  })}
                </span>
              </Show>
              <Show when={quoteSummary().hasByok}>
                <span class="whitespace-nowrap">{t(msg("your key"))}</span>
              </Show>
              <Show when={confidentialAvailable()}>
                <ShieldCheck
                  class="h-3 w-3 shrink-0"
                  aria-label={t(msg("Confidential inference available"))}
                  data-model-row-confidential="true"
                />
              </Show>
            </span>
          </span>
          <span class="flex h-5 w-5 shrink-0 items-center justify-center">
            <Show when={isPendingInFamily()}>
              <Loader2
                class="h-4 w-4 animate-spin text-muted-foreground"
                aria-hidden="true"
              />
            </Show>
            <Show when={!isPendingInFamily() && isActiveFamily()}>
              <Check
                class="h-4 w-4 text-primary"
                aria-label={t(msg("Selected"))}
              />
            </Show>
          </span>
        </button>

        <div class="flex shrink-0 items-center gap-0.5 pr-1.5">
          <Show when={props.fusionMode() && !isActiveFamily()}>
            <button
              type="button"
              role="checkbox"
              aria-checked={inPanel()}
              aria-label={
                inPanel()
                  ? t(msg("Remove {{name}} from panel"), {
                      name: displayModel().displayName,
                    })
                  : t(msg("Add {{name}} to panel"), {
                      name: displayModel().displayName,
                    })
              }
              data-model-row-panel-toggle="true"
              class={cn(
                "flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                inPanel() && "text-primary"
              )}
              onClick={(event) => {
                event.stopPropagation()
                props.onTogglePanel(displayModel())
              }}
            >
              <Show
                when={inPanel()}
                fallback={<Plus class="h-4 w-4" aria-hidden="true" />}
              >
                <Check class="h-4 w-4" aria-hidden="true" />
              </Show>
            </button>
          </Show>
          <Show when={props.fusionMode() && isActiveFamily()}>
            <span class="mr-1 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
              {t(msg("Synthesizer"))}
            </span>
          </Show>
          <Show when={props.showStar}>
            <button
              type="button"
              class={cn(
                "flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              )}
              aria-pressed={props.isStarred(props.family)}
              aria-label={
                props.isStarred(props.family)
                  ? t(msg("Remove {{name}} from favorites"), {
                      name: props.family.name,
                    })
                  : t(msg("Add {{name}} to favorites"), {
                      name: props.family.name,
                    })
              }
              data-model-row-star="true"
              onClick={(event) => {
                event.stopPropagation()
                props.onToggleStar(props.family)
              }}
            >
              <Star
                class={cn(
                  "h-4 w-4",
                  props.isStarred(props.family) && "fill-current text-amber-500"
                )}
                aria-hidden="true"
              />
            </button>
          </Show>
          <button
            type="button"
            class={cn(
              "hidden h-9 w-9 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground sm:flex",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            )}
            aria-label={t(msg("About {{name}}"), {
              name: displayModel().displayName,
            })}
            data-model-row-info="true"
            onClick={(event) => {
              event.stopPropagation()
              props.onShowDetails(displayModel(), event.currentTarget)
            }}
          >
            <Info class="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      <Show when={hasFlavors()}>
        <div
          class="-mt-0.5 flex flex-wrap items-center gap-1.5 px-3 pb-2.5"
          role="radiogroup"
          aria-label={t(msg("{{name}} variants"), { name: props.family.name })}
        >
          {/* Keyed by model name: a catalog refetch hands us fresh flavor
              objects, and a plain <For> (which keys by reference) would
              re-create every pill, dropping focus and the radio group's
              keyboard position. */}
          <Key each={visibleFlavors()} by="name">
            {(flavorItem) => {
              const flavor = flavorItem()
              const layout = () => proVariantLayout()
              const isSelected = () => {
                const base = selectedBaseFlavor()
                return base
                  ? base.name === flavor.name
                  : props.isSelectedModel(flavor)
              }
              const flavorAccessible = () => props.isModelAccessible(flavor)
              const target = () => {
                const current = layout()
                if (!current) return flavor
                return isProSelected()
                  ? modelFamilyFlavorForProMode(current, flavor, true)
                  : flavor
              }
              return (
                <button
                  type="button"
                  role="radio"
                  aria-checked={isSelected()}
                  aria-label={modelFamilyFlavorLabel(props.family, flavor)}
                  data-model-flavor={flavor.name}
                  class={cn(
                    "inline-flex h-7 items-center rounded-full border px-2.5 text-xs transition-colors",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    isSelected()
                      ? "border-primary/60 bg-primary/10 font-medium text-foreground"
                      : "border-border text-muted-foreground hover:bg-accent hover:text-foreground",
                    !flavorAccessible() && "opacity-70"
                  )}
                  onClick={(event) => {
                    event.stopPropagation()
                    const model = target()
                    if (!props.isModelAccessible(model)) {
                      props.onLocked(model)
                      return
                    }
                    props.onSelect(model)
                  }}
                >
                  {modelFamilyFlavorLabel(props.family, flavor)}
                  <Show when={!flavorAccessible()}>
                    <Lock class="ml-1 h-2.5 w-2.5" aria-hidden="true" />
                  </Show>
                </button>
              )
            }}
          </Key>
          <Show when={proVariantLayout()}>
            <button
              type="button"
              role="switch"
              aria-checked={isProSelected()}
              aria-label={t(msg("Use {{name}} Pro variants"), {
                name: props.family.name,
              })}
              class={cn(
                "ml-auto inline-flex h-7 items-center rounded-full border px-2.5 text-xs transition-colors",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                isProSelected()
                  ? "border-primary/60 bg-primary/10 font-medium text-foreground"
                  : "border-border text-muted-foreground hover:bg-accent hover:text-foreground"
              )}
              onClick={(event) => {
                event.stopPropagation()
                const layout = proVariantLayout()
                if (!layout) return
                const base =
                  selectedBaseFlavor() ||
                  modelFamilyBaseFlavor(layout, displayModel())
                const model = modelFamilyFlavorForProMode(
                  layout,
                  base,
                  !isProSelected()
                )
                if (!props.isModelAccessible(model)) {
                  props.onLocked(model)
                  return
                }
                props.onSelect(model)
              }}
            >
              {t(msg("Pro"))}
            </button>
          </Show>
        </div>
      </Show>
    </div>
  )
}

export function pricePerMillionLabel(value: number) {
  if (value === 0) return "$0"
  if (value < 0.01) return `<$0.01`
  if (value < 1) return `$${value.toFixed(2)}`
  return `$${value.toFixed(value % 1 === 0 ? 0 : 2)}`
}

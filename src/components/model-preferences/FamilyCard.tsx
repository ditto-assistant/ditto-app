import { Loader2, Lock, Play, Star } from "lucide-solid"
import { Component, createSignal, For, onCleanup, Show } from "solid-js"
import { LLMModel } from "@/api/services"
import { ModelDetailSheet } from "@/components/model-preferences/ModelDetailSheet"
import { ModelQuickPeek } from "@/components/model-preferences/ModelQuickPeek"
import { msg, T, useT } from "@/i18n"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import {
  getBestFlavor,
  getModelFamilyProLayout,
  ModelFamily,
  modelFamilyBaseFlavor,
  modelFamilyFlavorForProMode,
  modelFamilyFlavorLabel,
} from "@/lib/model-families"
import { isOpenRouterRoutedModel } from "@/lib/openrouter-models"
import { getPlatformInfo } from "@/lib/platform"
import { cn } from "@/lib/utils"
import { getModelIcon, VENDOR_COLORS } from "@/lib/vendor-utils"
import { Vendor } from "@/types/llm"
import "./ModelCard.css"

interface FamilyCardProps {
  family: ModelFamily
  currentModelName: string | undefined
  userTier: number
  isPending: boolean
  pendingModel: string | undefined
  onSelectModel: (name: string) => void
  onSelectDefault: () => void
  onInaccessibleSelect: () => void
  onShowDetails: (model: LLMModel) => void
  isStarred?: (model: LLMModel) => boolean
  onToggleStar?: (model: LLMModel) => void
}

const LONG_PRESS_DURATION = 400

export const FamilyCard: Component<FamilyCardProps> = (props) => {
  const t = useT()
  const provider = () => props.family.provider as Vendor
  const primaryColor = () => VENDOR_COLORS[provider()] || "var(--primary)"
  const { isMobile } = getPlatformInfo()

  const isActiveFamily = () =>
    props.family.flavors.some((f) => f.name === props.currentModelName)

  const activeFlavor = () =>
    props.family.flavors.find((f) => f.name === props.currentModelName)

  // The model whose stats we display
  const displayModel = () =>
    activeFlavor() || getBestFlavor(props.family, props.userTier)

  const hasFlavors = () => props.family.flavors.length > 1

  const proVariantLayout = () => getModelFamilyProLayout(props.family)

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

  const isFlavorAccessible = (flavor: LLMModel) => {
    if (isOpenRouterRoutedModel(flavor)) {
      return true
    }
    return flavor.minimumTier <= props.userTier
  }

  const isFamilyAccessible = () =>
    props.family.flavors.some((flavor) => isFlavorAccessible(flavor))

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
    if (!isFlavorAccessible(target)) {
      props.onInaccessibleSelect()
      return
    }
    props.onSelectModel(target.name)
  }

  const isPendingInFamily = () =>
    props.isPending &&
    props.family.flavors.some((f) => f.name === props.pendingModel)

  // Mobile long-press handling
  const [isSheetOpen, setIsSheetOpen] = createSignal(false)
  let longPressTimer: ReturnType<typeof setTimeout> | null = null
  let isLongPress = false

  const handlePointerDown = () => {
    if (!isMobile) return
    isLongPress = false
    longPressTimer = setTimeout(() => {
      isLongPress = true
      triggerHaptic(HapticPattern.Medium)
      setIsSheetOpen(true)
    }, LONG_PRESS_DURATION)
  }

  const clearLongPress = () => {
    if (longPressTimer) {
      clearTimeout(longPressTimer)
      longPressTimer = null
    }
  }

  const handleClick = () => {
    if (isMobile && isLongPress) {
      isLongPress = false
      return
    }
    if (!isFamilyAccessible()) {
      props.onInaccessibleSelect()
      return
    }
    props.onSelectDefault()
  }

  onCleanup(clearLongPress)

  const cardContent = (
    <div
      class={cn(
        "model-card group relative flex flex-col gap-2 p-2 rounded-md transition-all duration-200 hover:bg-muted/50 cursor-pointer select-none",
        isActiveFamily() && "bg-muted/50"
      )}
      onClick={handleClick}
      onPointerDown={handlePointerDown}
      onPointerUp={clearLongPress}
      onPointerLeave={clearLongPress}
      onPointerCancel={clearLongPress}
    >
      {/* Album Art Area */}
      <div
        class="relative aspect-square rounded-md overflow-hidden shadow-sm group-hover:shadow-md transition-all"
        style={{
          background: `linear-gradient(135deg, color-mix(in oklch, ${primaryColor()} 85%, transparent) 0%, ${primaryColor()} 40%, var(--background) 100%)`,
        }}
      >
        {/* Provider Icon */}
        <div class="absolute inset-0 flex items-center justify-center p-8">
          {getModelIcon(props.family.flavors[0].displayName, provider())}
        </div>

        {/* Play / Active Overlay */}
        <div
          class={cn(
            "absolute inset-0 bg-background/70 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity duration-200",
            (isActiveFamily() || isPendingInFamily()) &&
              "opacity-100 bg-background/80"
          )}
        >
          <div
            class={cn(
              "rounded-full bg-primary text-primary-foreground p-3 transform scale-90 group-hover:scale-100 transition-transform shadow-lg",
              (isActiveFamily() || isPendingInFamily()) &&
                "bg-primary text-primary-foreground scale-100"
            )}
          >
            <Show
              when={!isPendingInFamily()}
              fallback={<Loader2 class="w-5 h-5 animate-spin" />}
            >
              <Show
                when={isActiveFamily()}
                fallback={<Play class="w-5 h-5 fill-current translate-x-0.5" />}
              >
                <div class="flex gap-0.5 h-5 items-end justify-center w-5">
                  <div class="w-1.5 bg-current rounded-sm h-3 animate-music-bar-1" />
                  <div class="w-1.5 bg-current rounded-sm h-5 animate-music-bar-2" />
                  <div class="w-1.5 bg-current rounded-sm h-2 animate-music-bar-3" />
                </div>
              </Show>
            </Show>
          </div>
        </div>

        {/* Character class badge (hover) */}
        <div class="absolute top-2 left-2 opacity-0 group-hover:opacity-100 transition-opacity duration-200 transform scale-90 group-hover:scale-100">
          <div class="bg-card text-foreground text-[10px] px-1.5 py-0.5 rounded font-medium border border-border">
            {displayModel().characterClass}
          </div>
        </div>

        <button
          type="button"
          class="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-md bg-card/90 text-muted-foreground shadow-sm ring-1 ring-border transition-colors hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          aria-pressed={props.isStarred?.(displayModel()) ?? false}
          aria-label={
            props.isStarred?.(displayModel())
              ? t(msg("Remove {{name}} from favorites"), {
                  name: displayModel().displayName,
                })
              : t(msg("Add {{name}} to favorites"), {
                  name: displayModel().displayName,
                })
          }
          onClick={(event) => {
            event.stopPropagation()
            props.onToggleStar?.(displayModel())
          }}
        >
          <Star
            class={cn(
              "h-3.5 w-3.5",
              props.isStarred?.(displayModel()) &&
                "fill-current text-[var(--v2-warning,var(--status-warning))]"
            )}
          />
        </button>

        {/* Premium badge */}
        <div class="absolute bottom-2 left-2 right-2 flex justify-between items-end">
          <Show when={!isFamilyAccessible()}>
            <div class="bg-card text-foreground text-[10px] px-1.5 py-0.5 rounded font-medium uppercase tracking-wider border border-border">
              <T>API key</T>
            </div>
          </Show>
        </div>
      </div>

      {/* Info Area */}
      <div class="flex flex-col min-w-0">
        <h3 class="font-semibold text-sm truncate text-foreground group-hover:text-primary transition-colors">
          {props.family.name}
        </h3>
        <p class="text-xs text-muted-foreground truncate">
          {props.family.flavors[0].provider}
          <Show when={activeFlavor()}>
            {" "}
            &bull; {modelFamilyFlavorLabel(props.family, activeFlavor()!)}
          </Show>
        </p>

        {/* Flavor pills */}
        <Show when={hasFlavors()}>
          <div
            class="flex flex-wrap items-center gap-1 mt-1.5"
            role="group"
            aria-label={t(msg("{{name}} variants"), {
              name: props.family.name,
            })}
          >
            <div
              class="flex flex-wrap items-center gap-1"
              role="radiogroup"
              aria-label={t(msg("{{name}} primary variants"), {
                name: props.family.name,
              })}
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
                    selectedBaseFlavor()?.name === flavor.name
                  const isPending = () =>
                    props.isPending &&
                    props.pendingModel === targetFlavor().name
                  const accessible = () => isFlavorAccessible(targetFlavor())

                  return (
                    <button
                      type="button"
                      role="radio"
                      onClick={(e) => {
                        e.stopPropagation()
                        if (!accessible()) {
                          props.onInaccessibleSelect()
                          return
                        }
                        props.onSelectModel(targetFlavor().name)
                      }}
                      class={cn(
                        "px-1.5 py-0.5 rounded-full text-[10px] font-medium transition-all whitespace-nowrap",
                        "focus:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                        isSelected()
                          ? "bg-primary text-primary-foreground shadow-sm"
                          : accessible()
                            ? "bg-muted text-foreground hover:bg-muted-foreground/20"
                            : "bg-muted/50 text-muted-foreground/50"
                      )}
                      aria-label={`${props.family.name} ${modelFamilyFlavorLabel(
                        props.family,
                        targetFlavor()
                      )}`}
                      aria-checked={isSelected()}
                      title={targetFlavor().displayName}
                    >
                      <Show when={isPending()}>
                        <Loader2 class="w-2.5 h-2.5 animate-spin inline-block mr-0.5 align-[-2px]" />
                      </Show>
                      {flavorLabel()}
                      <Show when={!accessible()}>
                        <Lock class="w-2 h-2 inline-block ml-0.5 align-[-1px]" />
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
                aria-label={t(msg("Use {{name}} Pro variants"), {
                  name: props.family.name,
                })}
                onClick={(event) => {
                  event.stopPropagation()
                  toggleProMode()
                }}
                class={cn(
                  "inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium transition-colors",
                  "focus:outline-none focus-visible:ring-2 focus-visible:ring-primary",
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
                    "inline-flex h-3.5 w-6 shrink-0 items-center rounded-full border-2 border-transparent transition-colors",
                    isProSelected() ? "bg-primary" : "bg-muted-foreground/40"
                  )}
                >
                  <span
                    class={cn(
                      "block h-2.5 w-2.5 rounded-full bg-background shadow-sm transition-transform",
                      isProSelected() ? "translate-x-2.5" : "translate-x-0"
                    )}
                  />
                </span>
              </button>
            </Show>
          </div>
        </Show>
      </div>
    </div>
  )

  return (
    <>
      <ModelQuickPeek
        model={displayModel()}
        onViewDetails={() => props.onShowDetails(displayModel())}
      >
        {cardContent}
      </ModelQuickPeek>

      <ModelDetailSheet
        model={displayModel()}
        isOpen={isSheetOpen()}
        onClose={() => setIsSheetOpen(false)}
        onViewDetails={() => props.onShowDetails(displayModel())}
      />
    </>
  )
}

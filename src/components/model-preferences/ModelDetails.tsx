import { Component, createEffect, createSignal, For, Show } from "solid-js"
import { CircleAlert, ShieldCheck } from "lucide-solid"
import { ImageModel, LLMModel } from "@/api/services"
import { Badge } from "@/components/ui/badge"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { hasReliableModelStats } from "@/lib/model-metadata"
import { restoreFocusAfterModalClose } from "@/lib/modal-accessibility"
import { VENDOR_COLORS } from "@/lib/vendor-utils"
import { Vendor } from "@/types/llm"

interface ModelDetailsProps {
  model: LLMModel | ImageModel | null
  isOpen: boolean
  onClose: () => void
  returnFocusTo?: HTMLElement | null
}

// Format description with proper capitalization
const formatDescription = (text: string): string => {
  if (!text) return ""
  return text.charAt(0).toUpperCase() + text.slice(1)
}

const formatReleaseDate = (timestamp?: number): string => {
  if (!timestamp) return ""
  const millis = timestamp > 1_000_000_000_000 ? timestamp : timestamp * 1000
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(millis))
}

// Meter colors are theme-aware to keep model details readable in both themes.
const SPEED_COLORS: Record<number, string> = {
  1: "var(--destructive)",
  2: "var(--status-warning)",
  3: "var(--status-positive)",
  4: "var(--primary)",
  5: "var(--primary)",
  6: "var(--primary)",
  7: "var(--primary)",
  8: "var(--primary)",
  9: "var(--primary)",
  10: "var(--primary)",
}

// Function to get model stats
const getModelStats = (model: LLMModel | ImageModel) => {
  return [
    {
      name: "Speed",
      value: model.speedLevel,
      color: SPEED_COLORS[model.speedLevel] || "var(--primary)",
    },
    {
      name: "Intelligence",
      value: model.intelligenceLevel,
      color: "var(--primary)",
    },
    {
      name: "Creativity",
      value: model.creativityLevel,
      color: "var(--muted-foreground)",
    },
    {
      name: "Stamina",
      value: model.staminaLevel,
      color: "var(--foreground)",
    },
  ]
}

export const ModelDetails: Component<ModelDetailsProps> = (props) => {
  const modelStats = () => (props.model ? getModelStats(props.model) : [])
  const hasStats = () => props.model && hasReliableModelStats(props.model)
  const isLLMModel = () =>
    props.model && "costPerMillionInputTokens" in props.model

  // Animation state - starts at 0, animates to actual value when modal opens
  const [animatedValues, setAnimatedValues] = createSignal<number[]>([
    0, 0, 0, 0,
  ])

  // Track previous open state to detect when modal opens
  let wasOpen = false

  // Use createEffect to reliably trigger animation when modal opens
  createEffect(() => {
    const isOpen = props.isOpen
    const model = props.model

    if (isOpen && model && hasReliableModelStats(model) && !wasOpen) {
      // Modal just opened - reset and animate
      setAnimatedValues([0, 0, 0, 0])

      // Stagger animate each stat bar
      const stats = getModelStats(model)
      stats.forEach((stat, index) => {
        setTimeout(
          () => {
            setAnimatedValues((prev) => {
              const newValues = [...prev]
              newValues[index] = stat.value
              return newValues
            })
          },
          150 + index * 100
        ) // 100ms stagger between each bar
      })
    }

    if (!isOpen && wasOpen) {
      // Modal just closed - reset
      setAnimatedValues([0, 0, 0, 0])
    }

    wasOpen = isOpen
  })

  return (
    <Show when={props.model}>
      {(model) => (
        <Dialog
          open={props.isOpen}
          onOpenChange={(open) => {
            if (!open) {
              triggerHaptic(HapticPattern.Medium)
              props.onClose()
            }
          }}
        >
          <DialogContent
            class="sm:max-w-[600px] max-h-[85vh] overflow-y-auto"
            onCloseAutoFocus={(event) => {
              event.preventDefault()
              restoreFocusAfterModalClose(props.returnFocusTo)
            }}
          >
            <DialogHeader>
              <DialogTitle class="flex items-center justify-between">
                <span class="text-xl">{model().displayName}</span>
                <Badge
                  class="ml-2 border"
                  style={{
                    "background-color": "var(--muted)",
                    "border-color":
                      VENDOR_COLORS[model().provider.toLowerCase() as Vendor] ||
                      "var(--primary)",
                    color: "var(--foreground)",
                  }}
                >
                  {model().provider}
                </Badge>
              </DialogTitle>
              <DialogDescription>
                {formatDescription(model().description)}
              </DialogDescription>
            </DialogHeader>

            <div class="py-4">
              <Show when={hasStats()}>
                <h3 class="text-sm font-medium mb-4">Stats</h3>
                <div class="space-y-4">
                  <For each={modelStats()}>
                    {(stat, index) => {
                      const animatedValue = () => animatedValues()[index()]
                      const isHighStat = () => stat.value >= 8
                      // Use animated value if available, fall back to actual value
                      const displayValue = () => {
                        const animated = animatedValue()
                        return animated !== undefined ? animated : stat.value
                      }

                      return (
                        <div class="space-y-1">
                          <div class="flex justify-between text-sm">
                            <span>{stat.name}</span>
                            <span>{stat.value}/10</span>
                          </div>
                          <div class="h-2 bg-muted-foreground/20 rounded-full overflow-hidden">
                            <div
                              class="h-full rounded-full transition-all duration-500 ease-out"
                              style={{
                                width: `${displayValue() * 10}%`,
                                background: stat.color,
                                "box-shadow": isHighStat()
                                  ? `0 0 8px ${stat.color}80, 0 0 16px ${stat.color}40`
                                  : "none",
                              }}
                            />
                          </div>
                        </div>
                      )
                    }}
                  </For>
                </div>
              </Show>

              <div class="mt-6 space-y-4">
                <div class="grid grid-cols-2 gap-4">
                  <div>
                    <h4 class="text-sm font-medium">Class</h4>
                    <p class="text-sm">{model().characterClass}</p>
                  </div>
                  <div>
                    <h4 class="text-sm font-medium">Personality</h4>
                    <p class="text-sm">{model().personality}</p>
                  </div>
                  <div>
                    <h4 class="text-sm font-medium">Special Ability</h4>
                    <p class="text-sm">{model().specialAbility}</p>
                  </div>
                  <div>
                    <h4 class="text-sm font-medium">Version</h4>
                    <p class="text-sm">{model().version}</p>
                  </div>
                  <Show
                    when={
                      "releaseTimestamp" in model() &&
                      formatReleaseDate((model() as LLMModel).releaseTimestamp)
                    }
                  >
                    {(releaseDate) => (
                      <div>
                        <h4 class="text-sm font-medium">Release Date</h4>
                        <p class="text-sm">{releaseDate()}</p>
                      </div>
                    )}
                  </Show>
                  <div>
                    <h4 class="text-sm font-medium">Strengths</h4>
                    <p class="text-sm">{model().strengths}</p>
                  </div>
                  <div>
                    <h4 class="text-sm font-medium">Weaknesses</h4>
                    <p class="text-sm">{model().weaknesses}</p>
                  </div>
                </div>

                {/* LLM-specific info */}
                <Show
                  when={isLLMModel() && "costPerMillionInputTokens" in model()}
                >
                  <div class="mt-4 rounded-lg bg-secondary/20 p-4">
                    <h4 class="mb-2 text-sm font-medium">Data Policy</h4>
                    <div class="space-y-2 text-sm">
                      <div class="flex items-center gap-2">
                        <Show
                          when={
                            (model() as LLMModel).zeroDataRetentionSupported ===
                            true
                          }
                          fallback={
                            <CircleAlert class="h-4 w-4 text-amber-500" />
                          }
                        >
                          <ShieldCheck class="h-4 w-4 text-primary" />
                        </Show>
                        <span>
                          {(model() as LLMModel).zeroDataRetentionSupported ===
                          true
                            ? "Zero Data Retention"
                            : (model() as LLMModel)
                                  .zeroDataRetentionSupported === false
                              ? "Provider may retain or train on prompts"
                              : "Data policy unavailable"}
                        </span>
                      </div>
                      <Show when={(model() as LLMModel).openrouterName}>
                        <div class="grid grid-cols-[96px_1fr] gap-2 text-muted-foreground">
                          <span>OpenRouter ID</span>
                          <span class="break-all font-mono text-xs">
                            {(model() as LLMModel).openrouterName}
                          </span>
                        </div>
                      </Show>
                    </div>
                  </div>
                </Show>

                <Show
                  when={
                    isLLMModel() &&
                    "costPerMillionInputTokens" in model() &&
                    (model() as LLMModel).costPerMillionInputTokens > 0
                  }
                >
                  <div class="mt-4 p-4 bg-secondary/20 rounded-lg">
                    <h4 class="text-sm font-medium mb-2">Pricing Details</h4>
                    <div class="grid grid-cols-2 gap-2 text-sm">
                      <div>Input Cost:</div>
                      <div>
                        $
                        {(
                          model() as LLMModel
                        ).costPerMillionInputTokens.toFixed(3)}
                        /M tokens
                      </div>
                      <div>Output Cost:</div>
                      <div>
                        $
                        {(
                          model() as LLMModel
                        ).costPerMillionOutputTokens.toFixed(3)}
                        /M tokens
                      </div>
                    </div>
                  </div>
                </Show>

                {/* Image model info */}
                <Show when={!isLLMModel()}>
                  <div class="mt-4 p-4 bg-secondary/20 rounded-lg">
                    <h4 class="text-sm font-medium mb-2">Image Details</h4>
                    <div class="grid grid-cols-2 gap-2 text-sm">
                      <div>Size:</div>
                      <div>{(model() as ImageModel).imageSize}</div>
                      <div>Orientation:</div>
                      <div>{(model() as ImageModel).imageOrientation}</div>
                      <div>Cost per Image:</div>
                      <div>${(model() as ImageModel).cost.toFixed(3)}</div>
                    </div>
                  </div>
                </Show>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </Show>
  )
}

/** @public - Used by ModelPreferencesModal */
export default ModelDetails

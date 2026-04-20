import { Component, createEffect, createSignal, For, Show } from "solid-js"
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

// SPEED_COLORS for matching the original implementation
const SPEED_COLORS: Record<number, string> = {
  1: "#ED4245",
  2: "#FAA61A",
  3: "#43B581",
  4: "#FFD700",
  5: "linear-gradient(45deg, #FF0000, #FF7F00, #FFFF00, #00FF00, #0000FF, #4B0082, #8F00FF)",
  6: "#FFD700",
  7: "#FFD700",
  8: "#FFD700",
  9: "#FFD700",
  10: "#FFD700",
}

// Function to get model stats
const getModelStats = (model: LLMModel | ImageModel) => {
  return [
    {
      name: "Speed",
      value: model.speedLevel,
      color: SPEED_COLORS[model.speedLevel] || "#4285F4",
    },
    {
      name: "Intelligence",
      value: model.intelligenceLevel,
      color: "#4285F4",
    },
    { name: "Creativity", value: model.creativityLevel, color: "#F472B6" },
    { name: "Stamina", value: model.staminaLevel, color: "#8B5CF6" },
  ]
}

export const ModelDetails: Component<ModelDetailsProps> = (props) => {
  const modelStats = () => (props.model ? getModelStats(props.model) : [])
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

    if (isOpen && model && !wasOpen) {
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

  const focusReturnTarget = (target: HTMLElement | null | undefined) => {
    if (
      !target ||
      target === document.body ||
      target === document.documentElement ||
      !target.isConnected
    ) {
      return
    }

    target.focus()
  }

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
              focusReturnTarget(props.returnFocusTo)
            }}
          >
            <DialogHeader>
              <DialogTitle class="flex items-center justify-between">
                <span class="text-xl">{model().displayName}</span>
                <Badge
                  class="ml-2"
                  style={{
                    "background-color":
                      VENDOR_COLORS[model().provider.toLowerCase() as Vendor] ||
                      "#999",
                    color: "white",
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

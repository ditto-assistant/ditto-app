import { Component, createEffect, createSignal, For, Show } from "solid-js"
import { ChevronDown, CircleAlert, ShieldCheck } from "lucide-solid"
import { ImageModel, LLMModel } from "@/api/services"
import { msg, T, useT, Var } from "@/i18n"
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
      name: msg("Speed"),
      value: model.speedLevel,
      color: SPEED_COLORS[model.speedLevel] || "var(--primary)",
    },
    {
      name: msg("Intelligence"),
      value: model.intelligenceLevel,
      color: "var(--primary)",
    },
    {
      name: msg("Creativity"),
      value: model.creativityLevel,
      color: "var(--muted-foreground)",
    },
    {
      name: msg("Stamina"),
      value: model.staminaLevel,
      color: "var(--foreground)",
    },
  ]
}

export const ModelDetails: Component<ModelDetailsProps> = (props) => {
  const t = useT()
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
            <DialogHeader class="text-left">
              <DialogTitle class="flex flex-wrap items-center gap-x-3 gap-y-1 pr-8">
                <span class="text-xl">{model().displayName}</span>
                <span class="text-sm font-normal text-muted-foreground">
                  {model().provider}
                </span>
              </DialogTitle>
              <DialogDescription class="text-left leading-relaxed">
                {formatDescription(model().description)}
              </DialogDescription>
            </DialogHeader>

            <div class="space-y-6 py-2">
              <Show when={isLLMModel()}>
                <section aria-label={t(msg("Model capabilities"))}>
                  <dl class="grid grid-cols-2 gap-x-6 gap-y-4 text-sm">
                    <div>
                      <dt class="mb-1 font-medium">
                        <T>Input</T>
                      </dt>
                      <dd class="m-0 text-muted-foreground">
                        <T>Text</T>
                        <Show
                          when={(model() as LLMModel).attachableImageCount > 0}
                        >
                          {", "}
                          <T>Images</T>
                        </Show>
                        <Show
                          when={
                            ((model() as LLMModel).attachableFileCount ?? 0) > 0
                          }
                        >
                          {", "}
                          <T>Files</T>
                        </Show>
                        <Show
                          when={
                            ((model() as LLMModel).attachableAudioFiles ?? 0) >
                            0
                          }
                        >
                          {", "}
                          <T>Audio</T>
                        </Show>
                      </dd>
                    </div>
                    <Show when={((model() as LLMModel).contextLength ?? 0) > 0}>
                      <div>
                        <dt class="mb-1 font-medium">
                          <T>Context window</T>
                        </dt>
                        <dd class="m-0 text-muted-foreground">
                          <T>
                            <Var>
                              {new Intl.NumberFormat().format(
                                (model() as LLMModel).contextLength!
                              )}
                            </Var>{" "}
                            tokens
                          </T>
                        </dd>
                      </div>
                    </Show>
                    <div>
                      <dt class="mb-1 font-medium">
                        <T>Tool use</T>
                      </dt>
                      <dd class="m-0 text-muted-foreground">
                        {(model() as LLMModel).supportsTools ? (
                          <T>Supported</T>
                        ) : (
                          <T>Not supported</T>
                        )}
                      </dd>
                    </div>
                  </dl>
                </section>
              </Show>
              {/* LLM-specific info */}
              <Show
                when={isLLMModel() && "costPerMillionInputTokens" in model()}
              >
                <div class="border-t border-border pt-5">
                  <h4 class="mb-2 text-sm font-medium">
                    <T>Data Policy</T>
                  </h4>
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
                        true ? (
                          <T>Zero Data Retention</T>
                        ) : (model() as LLMModel).zeroDataRetentionSupported ===
                          false ? (
                          <T>Provider may retain or train on prompts</T>
                        ) : (
                          <T>Data policy unavailable</T>
                        )}
                      </span>
                    </div>
                    <Show when={(model() as LLMModel).openrouterName}>
                      <div class="grid grid-cols-[96px_1fr] gap-2 text-muted-foreground">
                        <span>
                          <T>OpenRouter ID</T>
                        </span>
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
                <div class="border-t border-border pt-5">
                  <h4 class="text-sm font-medium mb-2">
                    <T>Pricing Details</T>
                  </h4>
                  <div class="grid grid-cols-2 gap-2 text-sm">
                    <div>
                      <T>Input Cost:</T>
                    </div>
                    <div>
                      <T>
                        $
                        <Var>
                          {(
                            model() as LLMModel
                          ).costPerMillionInputTokens.toFixed(3)}
                        </Var>
                        /M tokens
                      </T>
                    </div>
                    <div>
                      <T>Output Cost:</T>
                    </div>
                    <div>
                      <T>
                        $
                        <Var>
                          {(
                            model() as LLMModel
                          ).costPerMillionOutputTokens.toFixed(3)}
                        </Var>
                        /M tokens
                      </T>
                    </div>
                  </div>
                </div>
              </Show>

              {/* Image model info */}
              <Show when={!isLLMModel()}>
                <div class="border-t border-border pt-5">
                  <h4 class="text-sm font-medium mb-2">
                    <T>Image Details</T>
                  </h4>
                  <div class="grid grid-cols-2 gap-2 text-sm">
                    <div>
                      <T>Size:</T>
                    </div>
                    <div>{(model() as ImageModel).imageSize}</div>
                    <div>
                      <T>Orientation:</T>
                    </div>
                    <div>{(model() as ImageModel).imageOrientation}</div>
                    <div>
                      <T>Cost per Image:</T>
                    </div>
                    <div>${(model() as ImageModel).cost.toFixed(3)}</div>
                  </div>
                </div>
              </Show>

              <details class="group border-t border-border pt-2" open>
                <summary class="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 rounded-lg py-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                  <T>Additional model information</T>
                  <ChevronDown
                    class="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
                    aria-hidden="true"
                  />
                </summary>
                <div class="space-y-6 pt-3 pb-2">
                  <Show when={hasStats()}>
                    <h3 class="text-sm font-medium mb-4">
                      <T>Stats</T>
                    </h3>
                    <div class="space-y-4">
                      <For each={modelStats()}>
                        {(stat, index) => {
                          const animatedValue = () => animatedValues()[index()]
                          const isHighStat = () => stat.value >= 8
                          // Use animated value if available, fall back to actual value
                          const displayValue = () => {
                            const animated = animatedValue()
                            return animated !== undefined
                              ? animated
                              : stat.value
                          }

                          return (
                            <div class="space-y-1">
                              <div class="flex justify-between text-sm">
                                <span>{t(stat.name)}</span>
                                <span>
                                  <T>
                                    <Var>{stat.value}</Var>/10
                                  </T>
                                </span>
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

                  <div class="grid grid-cols-2 gap-4">
                    <div>
                      <h4 class="text-sm font-medium">
                        <T>Class</T>
                      </h4>
                      <p class="text-sm">{model().characterClass}</p>
                    </div>
                    <div>
                      <h4 class="text-sm font-medium">
                        <T>Personality</T>
                      </h4>
                      <p class="text-sm">{model().personality}</p>
                    </div>
                    <div>
                      <h4 class="text-sm font-medium">
                        <T>Special Ability</T>
                      </h4>
                      <p class="text-sm">{model().specialAbility}</p>
                    </div>
                    <div>
                      <h4 class="text-sm font-medium">
                        <T>Version</T>
                      </h4>
                      <p class="text-sm">{model().version}</p>
                    </div>
                    <Show
                      when={
                        "releaseTimestamp" in model() &&
                        formatReleaseDate(
                          (model() as LLMModel).releaseTimestamp
                        )
                      }
                    >
                      {(releaseDate) => (
                        <div>
                          <h4 class="text-sm font-medium">
                            <T>Release Date</T>
                          </h4>
                          <p class="text-sm">{releaseDate()}</p>
                        </div>
                      )}
                    </Show>
                    <div>
                      <h4 class="text-sm font-medium">
                        <T>Strengths</T>
                      </h4>
                      <p class="text-sm">{model().strengths}</p>
                    </div>
                    <div>
                      <h4 class="text-sm font-medium">
                        <T>Weaknesses</T>
                      </h4>
                      <p class="text-sm">{model().weaknesses}</p>
                    </div>
                  </div>
                </div>
              </details>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </Show>
  )
}

/** @public - Used by ModelPreferencesModal */
export default ModelDetails

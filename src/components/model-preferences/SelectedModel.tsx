import { ChevronRight, ImageIcon, Layers, Loader2 } from "lucide-solid"
import { Component, createMemo, createSignal, Show } from "solid-js"
import { MAX_FUSION_MODELS } from "@/api/fusion"
import { Button } from "@/components/ui/button"
import { useFusionModels } from "@/hooks/useFusionModels"
import { useLLMModelDetails } from "@/hooks/useModelDetails"
import { useModelPreferences } from "@/hooks/useModelPreferences"
import { msg, T, useT, Var } from "@/i18n"
import { getModelIcon } from "@/lib/vendor-utils"
import { Model, Vendor } from "@/types/llm"
import { ModelDetails } from "./ModelDetails"

export const SelectedModel: Component<{
  compact?: boolean
  model?: string
  fusionEnabled?: boolean
  fusionCount?: number
  isPending?: boolean
}> = (props) => {
  const t = useT()
  const modelPrefs = useModelPreferences()
  const fusion = useFusionModels()
  const [detailsOpen, setDetailsOpen] = createSignal(false)
  let detailsTrigger: HTMLButtonElement | undefined
  const selectedModelId = createMemo(
    () =>
      (props.model ?? modelPrefs.preferences?.mainModel) as Model | undefined
  )
  const modelQuery = useLLMModelDetails(selectedModelId)
  const selectedModel = () =>
    modelQuery.isPending ? undefined : modelQuery.data
  const provider = () =>
    (selectedModel()?.provider.toLowerCase() || "openai") as Vendor
  const fusionEnabled = () => props.fusionEnabled ?? fusion.enabled()
  const fusionCount = () => props.fusionCount ?? fusion.count()
  const isPending = () => props.isPending ?? modelPrefs.isPending

  return (
    <section
      class={`flex min-w-0 items-center justify-between gap-3 ${props.compact ? "min-h-11" : "min-h-20 pb-4"}`}
      aria-label={t(msg("Current model"))}
    >
      <Show
        when={!fusionEnabled()}
        fallback={
          <div class="flex min-w-0 items-center gap-3">
            <span class="flex size-11 shrink-0 items-center justify-center rounded-xl bg-muted">
              <Layers class="size-6" />
            </span>
            <div class="min-w-0">
              <strong class="block text-base font-semibold">
                <T>Fusion</T>
              </strong>
              <p class="text-sm text-muted-foreground">
                <T>
                  <Var>{fusionCount()}</Var> of <Var>{MAX_FUSION_MODELS}</Var>{" "}
                  models selected
                </T>
              </p>
            </div>
            <Show when={props.isPending ?? fusion.isPending}>
              <Loader2
                class="size-4 animate-spin text-muted-foreground"
                aria-label={t(msg("Saving Fusion"))}
              />
            </Show>
          </div>
        }
      >
        <div class="flex min-w-0 items-center gap-3">
          <span
            class="flex size-11 shrink-0 items-center justify-center rounded-xl bg-muted"
            aria-hidden="true"
          >
            <Show
              when={selectedModel()}
              fallback={<span class="size-6 rounded bg-muted-foreground/20" />}
            >
              {(model) => (
                <span class="size-6">
                  {getModelIcon(model().displayName, provider())}
                </span>
              )}
            </Show>
          </span>
          <div class="min-w-0">
            <p class="mb-0.5 text-xs text-muted-foreground">
              <T>Current model</T>
            </p>
            <strong
              class="block break-words text-base font-semibold"
              aria-live="polite"
            >
              {selectedModel()?.displayName ||
                props.model ||
                modelPrefs.preferences?.mainModel ||
                t(msg("Loading model…"))}
            </strong>
            <Show when={modelQuery.isError}>
              <p class="text-xs text-muted-foreground" role="status">
                <T>Couldn't load model details</T>
              </p>
            </Show>
            <div
              class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground"
              classList={{ hidden: !!props.compact && !isPending() }}
            >
              <Show when={(selectedModel()?.attachableImageCount ?? 0) > 0}>
                <span
                  class="flex items-center gap-1"
                  title={t(msg("Supports up to {{count}} image attachments"), {
                    count: selectedModel()?.attachableImageCount ?? 0,
                  })}
                >
                  <ImageIcon class="size-3.5" aria-hidden="true" />
                  <T>Image input</T>
                  <span class="tabular-nums">
                    x{selectedModel()?.attachableImageCount}
                  </span>
                </span>
              </Show>
              <Show when={isPending()}>
                <span class="flex items-center gap-1.5" role="status">
                  <Loader2 class="size-3.5 animate-spin" aria-hidden="true" />
                  <T>Switching...</T>
                </span>
              </Show>
            </div>
          </div>
        </div>
        <div class="flex shrink-0 items-center gap-2">
          <Show when={selectedModel()}>
            <Button
              ref={(element) => {
                detailsTrigger = element
              }}
              type="button"
              variant="ghost"
              class="h-11 min-w-11 gap-1 rounded-full px-3"
              aria-label={t(msg("Current model details"))}
              onClick={() => setDetailsOpen(true)}
            >
              <span class="hidden text-sm sm:inline">
                <T>Details</T>
              </span>
              <ChevronRight class="size-4" />
            </Button>
          </Show>
        </div>
        <ModelDetails
          model={selectedModel() ?? null}
          isOpen={detailsOpen()}
          onClose={() => setDetailsOpen(false)}
          returnFocusTo={detailsTrigger}
        />
      </Show>
    </section>
  )
}

export default SelectedModel

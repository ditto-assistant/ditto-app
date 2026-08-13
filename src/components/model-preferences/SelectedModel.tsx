import { ImageIcon, Layers, Loader2 } from "lucide-solid"
import { Component, createMemo, Show } from "solid-js"
import { MAX_FUSION_MODELS } from "@/api/fusion"
import { useFusionModels } from "@/hooks/useFusionModels"
import { useLLMModelDetails } from "@/hooks/useModelDetails"
import { useModelPreferences } from "@/hooks/useModelPreferences"
import { msg, T, useT, Var } from "@/i18n"
import { getModelIcon } from "@/lib/vendor-utils"
import { Model, Vendor } from "@/types/llm"

export const SelectedModel: Component = () => {
  const t = useT()
  // Don't destructure - maintain SolidJS getter reactivity
  const modelPrefs = useModelPreferences()
  const fusion = useFusionModels()

  const selectedModelId = createMemo(() => {
    if (!modelPrefs.preferences) return undefined
    return modelPrefs.preferences.mainModel as Model
  })

  // Pass accessor, not value, for reactivity
  const modelQuery = useLLMModelDetails(selectedModelId)

  const selectedModel = () =>
    modelQuery.isLoading || modelQuery.isPending ? undefined : modelQuery.data

  const provider = () => {
    const model = selectedModel()
    return model
      ? (model.provider.toLowerCase() as Vendor)
      : ("openai" as Vendor)
  }

  // Loading skeleton for the "now playing" bar
  const LoadingSkeleton = () => (
    <div class="w-full h-16 bg-background border-t flex items-center px-4 shadow-2xl z-50 relative animate-pulse">
      {/* Left: Model Info skeleton */}
      <div class="flex min-w-0 items-center gap-3">
        <div class="h-10 w-10 rounded bg-muted" />
        <div class="flex flex-col gap-2 overflow-hidden">
          <div class="h-4 w-24 bg-muted rounded" />
        </div>
      </div>
    </div>
  )

  // Error row for the "now playing" bar — shown when model details fail to load
  const ErrorRow = () => (
    <div class="w-full h-16 bg-background border-t flex items-center px-4 shadow-2xl z-50 relative">
      <div class="flex min-w-0 items-center gap-3">
        <div class="h-10 w-10 rounded bg-muted shrink-0" />
        <div class="min-w-0 overflow-hidden">
          <h4 class="text-sm font-semibold truncate">
            {modelPrefs.preferences?.mainModel ?? t(msg("Model"))}
          </h4>
          <p class="text-xs text-muted-foreground">
            <T>Couldn't load model details</T>
          </p>
        </div>
      </div>
    </div>
  )

  return (
    <Show
      when={fusion.enabled()}
      fallback={
        <Show
          when={selectedModel()}
          fallback={
            <Show when={modelQuery.isError} fallback={<LoadingSkeleton />}>
              <ErrorRow />
            </Show>
          }
        >
          {(model) => (
            <div class="w-full h-16 bg-background border-t flex items-center justify-between gap-4 px-4 shadow-2xl z-50 relative">
              {/* Left: Model Info ("Now Playing") */}
              <div class="flex min-w-0 items-center gap-3">
                <div class="h-10 w-10 rounded bg-muted flex items-center justify-center shrink-0 overflow-hidden relative group">
                  {/* Mini Album Art */}
                  <div class="absolute inset-0 bg-linear-to-br from-muted-foreground/20 to-muted opacity-50" />
                  <div class="h-5 w-5 z-10">
                    {getModelIcon(model().displayName, provider())}
                  </div>
                </div>
                <div class="min-w-0 overflow-hidden">
                  <h4 class="text-sm font-semibold truncate">
                    {model().displayName}
                  </h4>
                </div>
              </div>

              {/* Right: image attachment capability when supported */}
              <div class="ml-auto flex shrink-0 items-center gap-3 pr-2">
                <Show when={modelPrefs.isPending}>
                  <div class="flex items-center gap-2 text-muted-foreground">
                    <Loader2 class="h-4 w-4 animate-spin" />
                    <span class="text-xs font-medium uppercase tracking-widest opacity-70">
                      <T>Switching...</T>
                    </span>
                  </div>
                </Show>
                <Show when={model().attachableImageCount > 0}>
                  <div
                    class="flex flex-col items-end gap-0.5"
                    title={t(
                      msg("Supports up to {{count}} image attachments"),
                      {
                        count: model().attachableImageCount,
                      }
                    )}
                  >
                    <ImageIcon class="w-4 h-4 text-muted-foreground" />
                    <span class="text-[10px] text-muted-foreground font-mono">
                      x{model().attachableImageCount}
                    </span>
                  </div>
                </Show>
              </div>
            </div>
          )}
        </Show>
      }
    >
      <div class="relative z-50 flex h-16 w-full items-center justify-between gap-4 border-t bg-background px-4 shadow-2xl">
        <div class="flex min-w-0 items-center gap-3">
          <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded bg-primary text-primary-foreground">
            <Layers class="h-5 w-5" />
          </div>
          <div class="min-w-0">
            <h4 class="truncate text-sm font-semibold">
              <T>Fusion</T>
            </h4>
            <p class="text-xs text-muted-foreground">
              <T>
                <Var>{fusion.count()}</Var> of <Var>{MAX_FUSION_MODELS}</Var>{" "}
                models selected
              </T>
            </p>
          </div>
        </div>
        <Show when={fusion.isPending}>
          <Loader2 class="h-4 w-4 animate-spin text-muted-foreground" />
        </Show>
      </div>
    </Show>
  )
}

/** @public - Used by ModelPreferencesModal */
export default SelectedModel

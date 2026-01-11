import { Bolt, Brain, Coins, ImageIcon, Loader2, Zap } from "lucide-solid"
import { Component, createMemo, Show } from "solid-js"
import { useLLMModelDetails } from "@/hooks/useModelDetails"
import { useModelPreferences } from "@/hooks/useModelPreferences"
import { SiAnthropic, SiGoogle, SiOpenai, SiX } from "@/lib/brand-icons"
import { cn } from "@/lib/utils"
import { Model, Vendor } from "@/types/llm"

// Helper for provider icons (duplicated from ModelCard to keep components self-contained or could be util)
const getVendorIcon = (vendor: Vendor, className?: string) => {
  const props = { class: cn("w-full h-full text-foreground", className) }
  switch (vendor) {
    case "google":
      return <SiGoogle {...props} />
    case "openai":
      return <SiOpenai {...props} />
    case "anthropic":
      return <SiAnthropic {...props} />
    case "xai":
      return <SiX {...props} />
    case "mistral":
      return <Bolt {...props} />
    default:
      return null
  }
}

export const SelectedModel: Component = () => {
  // Don't destructure - maintain SolidJS getter reactivity
  const modelPrefs = useModelPreferences()

  const selectedModelId = createMemo(() => {
    if (!modelPrefs.preferences) return undefined
    return modelPrefs.preferences.mainModel as Model
  })

  // Pass accessor, not value, for reactivity
  const modelQuery = useLLMModelDetails(selectedModelId)

  const selectedModel = () => modelQuery.data

  const provider = () => {
    const model = selectedModel()
    return model
      ? (model.provider.toLowerCase() as Vendor)
      : ("openai" as Vendor)
  }

  // Loading skeleton for the "now playing" bar
  const LoadingSkeleton = () => (
    <div class="w-full h-[80px] bg-background border-t flex items-center px-4 shadow-2xl z-50 relative animate-pulse">
      {/* Left: Model Info skeleton */}
      <div class="flex items-center gap-3 w-1/3 min-w-[180px]">
        <div class="w-12 h-12 rounded bg-muted" />
        <div class="flex flex-col gap-2 overflow-hidden">
          <div class="h-4 w-24 bg-muted rounded" />
          <div class="h-3 w-32 bg-muted rounded" />
        </div>
      </div>

      {/* Center: Status skeleton */}
      <div class="flex-1 flex flex-col items-center justify-center max-w-xl mx-auto gap-2">
        <div class="h-3 w-20 bg-muted rounded" />
      </div>

      {/* Right: Stats skeleton */}
      <div class="w-1/3 min-w-[180px] flex justify-end items-center gap-4 pr-2">
        <div class="flex flex-col items-end gap-1">
          <div class="w-4 h-4 bg-muted rounded" />
          <div class="h-2 w-12 bg-muted rounded" />
        </div>
        <div class="flex flex-col items-end gap-1">
          <div class="w-4 h-4 bg-muted rounded" />
          <div class="h-2 w-12 bg-muted rounded" />
        </div>
        <div class="flex flex-col items-end gap-1">
          <div class="w-4 h-4 bg-muted rounded" />
          <div class="h-2 w-12 bg-muted rounded" />
        </div>
      </div>
    </div>
  )

  return (
    <Show when={selectedModel()} fallback={<LoadingSkeleton />}>
      {(model) => (
        <div class="w-full h-[80px] bg-background border-t flex items-center px-4 shadow-2xl z-50 relative">
          {/* Left: Model Info ("Now Playing") */}
          <div class="flex items-center gap-3 w-1/3 min-w-[180px]">
            <div class="w-12 h-12 rounded bg-muted flex items-center justify-center shrink-0 overflow-hidden relative group">
              {/* Mini Album Art */}
              <div class="absolute inset-0 bg-linear-to-br from-muted-foreground/20 to-muted opacity-50" />
              <div class="w-6 h-6 z-10">{getVendorIcon(provider())}</div>
            </div>
            <div class="flex flex-col overflow-hidden">
              <h4 class="text-sm font-semibold truncate">
                {model().displayName}
              </h4>
              <span class="text-xs text-muted-foreground truncate hover:underline cursor-pointer">
                {model().provider} • {model().modelFlavor} •{" "}
                {model().characterClass}
              </span>
            </div>
          </div>

          {/* Center: Controls / Status */}
          <div class="flex-1 flex flex-col items-center justify-center max-w-xl mx-auto gap-2">
            <div class="flex items-center gap-2 text-muted-foreground">
              <Show
                when={!modelPrefs.isPending}
                fallback={
                  <>
                    <Loader2 class="w-4 h-4 animate-spin" />
                    <span class="text-xs font-medium uppercase tracking-widest opacity-70">
                      Switching...
                    </span>
                  </>
                }
              >
                <span class="text-xs font-medium uppercase tracking-widest opacity-70">
                  Active Model
                </span>
              </Show>
            </div>
          </div>

          {/* Right: Stats ("Track Info") */}
          <div class="w-1/3 min-w-[180px] flex justify-end items-center gap-4 pr-2">
            <div class="flex flex-col items-end gap-0.5" title="Speed">
              <Zap class="w-4 h-4 text-muted-foreground" />
              <span class="text-[10px] text-muted-foreground font-mono">
                SPD {model().speedLevel}/10
              </span>
            </div>
            <div class="flex flex-col items-end gap-0.5" title="Intelligence">
              <Brain class="w-4 h-4 text-muted-foreground" />
              <span class="text-[10px] text-muted-foreground font-mono">
                INT {model().intelligenceLevel}/10
              </span>
            </div>
            <Show when={model().attachableImageCount > 0}>
              <div
                class="flex flex-col items-end gap-0.5"
                title={`Supports up to ${model().attachableImageCount} image attachments`}
              >
                <ImageIcon class="w-4 h-4 text-muted-foreground" />
                <span class="text-[10px] text-muted-foreground font-mono">
                  x{model().attachableImageCount}
                </span>
              </div>
            </Show>
            <div class="flex flex-col items-end gap-0.5" title="Cost">
              <Coins class="w-4 h-4 text-muted-foreground" />
              <span class="text-[10px] text-muted-foreground font-mono">
                {/* Simple cost indicator logic */}
                {model().costPerMillionInputTokens === 0 ? "FREE" : "$$$"}
              </span>
            </div>
          </div>
        </div>
      )}
    </Show>
  )
}

/** @public - Used by ModelPreferencesModal */
export default SelectedModel

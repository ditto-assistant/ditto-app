import { Bolt, Brain, Loader2, Microchip, Play, Zap } from "lucide-solid"
import { Component, For, JSX, Show } from "solid-js"
import { ImageModel, LLMModel } from "@/api/services"
import { SiAnthropic, SiGoogle, SiOpenai, SiX } from "@/lib/brand-icons"
import { cn } from "@/lib/utils"
import { Vendor } from "@/types/llm"
import "./ModelCard.css"

// Vendor color mappings for gradients
const VENDOR_COLORS: Record<Vendor, string> = {
  google: "#4285F4",
  openai: "#00A67E",
  anthropic: "#5436DA",
  mistral: "#7A88FF",
  meta: "#0668E1",
  cerebras: "#FF4B4B",
  xai: "#000000",
}

const getVendorIcon = (vendor: Vendor, className?: string) => {
  const props = {
    class: cn("w-full h-full text-white opacity-90", className),
  }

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
    case "meta":
      return <Bolt {...props} />
    case "cerebras":
      return <Microchip {...props} />
    default:
      return null
  }
}

interface ModelCardProps {
  model: LLMModel | ImageModel
  isSelected: boolean
  isAccessible: boolean
  isPending?: boolean
  onSelect: () => void
  onShowDetails: () => void
}

export const ModelCard: Component<ModelCardProps> = (props) => {
  const provider = () => props.model.provider.toLowerCase() as Vendor
  const primaryColor = () => VENDOR_COLORS[provider()] || "#666"

  return (
    <div
      class={cn(
        "model-card group relative flex flex-col gap-2 p-2 rounded-md transition-all duration-200 hover:bg-muted/50 cursor-pointer",
        props.isSelected && "bg-muted/50"
      )}
      onClick={() => props.isAccessible && props.onSelect()}
    >
      {/* Album Art Area */}
      <div
        class="relative aspect-square rounded-md overflow-hidden shadow-sm group-hover:shadow-md transition-all"
        style={{
          background: `linear-gradient(135deg, ${primaryColor()}dd 0%, ${primaryColor()} 40%, #1a1a1a 100%)`,
        }}
      >
        {/* Provider Icon */}
        <div class="absolute inset-0 flex items-center justify-center p-8">
          {getVendorIcon(provider())}
        </div>

        {/* Play Overlay */}
        <div
          class={cn(
            "absolute inset-0 bg-black/40 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity duration-200",
            (props.isSelected || props.isPending) && "opacity-100 bg-black/60"
          )}
        >
          <div
            class={cn(
              "rounded-full bg-primary text-primary-foreground p-3 transform scale-90 group-hover:scale-100 transition-transform shadow-lg",
              (props.isSelected || props.isPending) &&
                "bg-primary text-primary-foreground scale-100"
            )}
          >
            <Show
              when={!props.isPending}
              fallback={<Loader2 class="w-5 h-5 animate-spin" />}
            >
              <Show
                when={props.isSelected}
                fallback={<Play class="w-5 h-5 fill-current translate-x-0.5" />}
              >
                <div class="flex gap-0.5 h-5 items-end justify-center w-5">
                  <div class="w-1.5 bg-current rounded-sm h-3 animate-music-bar-1"></div>
                  <div class="w-1.5 bg-current rounded-sm h-5 animate-music-bar-2"></div>
                  <div class="w-1.5 bg-current rounded-sm h-2 animate-music-bar-3"></div>
                </div>
              </Show>
            </Show>
          </div>
        </div>

        {/* Badges/Indicators */}
        <div class="absolute bottom-2 left-2 right-2 flex justify-between items-end">
          <Show when={!props.isAccessible}>
            <div class="bg-black/60 backdrop-blur-sm text-white text-[10px] px-1.5 py-0.5 rounded font-medium uppercase tracking-wider border border-white/10">
              Premium
            </div>
          </Show>
        </div>
      </div>

      {/* Info Area */}
      <div class="flex flex-col min-w-0">
        <h3 class="font-semibold text-sm truncate text-foreground group-hover:text-primary transition-colors">
          {props.model.displayName}
        </h3>
        <p class="text-xs text-muted-foreground truncate">
          {props.model.provider} • {props.model.modelFlavor}
        </p>

        {/* Stats Row */}
        <div class="flex items-center gap-3 mt-1 text-[10px] text-muted-foreground">
          <div class="flex items-center gap-1" title="Speed">
            <Zap class="w-3 h-3" />
            <div class="flex gap-0.5 h-1.5 items-end">
              <For each={Array.from({ length: 10 }, (_, i) => i)}>
                {(i) => (
                  <div
                    class={cn(
                      "w-0.5 rounded-full bg-muted-foreground/30",
                      i < props.model.speedLevel && "bg-muted-foreground h-full"
                    )}
                  />
                )}
              </For>
            </div>
          </div>
          <div class="flex items-center gap-1" title="Intelligence">
            <Brain class="w-3 h-3" />
            <div class="flex gap-0.5 h-1.5 items-end">
              <For each={Array.from({ length: 10 }, (_, i) => i)}>
                {(i) => (
                  <div
                    class={cn(
                      "w-0.5 rounded-full bg-muted-foreground/30",
                      i < props.model.intelligenceLevel &&
                        "bg-muted-foreground h-full"
                    )}
                  />
                )}
              </For>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

/** @public - Used by ModelPreferencesModal */
export default ModelCard

import { ChevronRight, ImageIcon, Sparkles } from "lucide-solid"
import { Component, JSX, Show } from "solid-js"
import { ImageModel, LLMModel } from "@/api/services"
import { Badge } from "@/components/ui/badge"
import {
  Popover,
  PopoverContent,
  PopoverPortal,
  PopoverTrigger,
} from "@/components/ui/popover"
import { getPlatformInfo } from "@/lib/platform"
import { cn } from "@/lib/utils"
import { Vendor } from "@/types/llm"

const VENDOR_COLORS: Record<Vendor, string> = {
  google: "#4285F4",
  openai: "#00A67E",
  anthropic: "#5436DA",
  mistral: "#7A88FF",
  meta: "#0668E1",
  cerebras: "#FF4B4B",
  xai: "#000000",
}

interface ModelQuickPeekProps {
  model: LLMModel | ImageModel
  children: JSX.Element
  onViewDetails: () => void
}

export const ModelQuickPeek: Component<ModelQuickPeekProps> = (props) => {
  const { isMobile } = getPlatformInfo()

  // On mobile, just render children without popover
  if (isMobile) {
    return <>{props.children}</>
  }

  const provider = () => props.model.provider.toLowerCase() as Vendor
  const vendorColor = () => VENDOR_COLORS[provider()] || "#666"

  const isLLMModel = () => "attachableImageCount" in props.model
  const imageCount = () =>
    isLLMModel() ? (props.model as LLMModel).attachableImageCount : 0

  return (
    <Popover>
      <PopoverTrigger as="div" class="w-full">
        {props.children}
      </PopoverTrigger>
      <PopoverPortal>
        <PopoverContent
          class="w-64 p-3 space-y-3"
          onPointerDownOutside={(e) => e.preventDefault()}
        >
          {/* Header: Class badge + Image capability */}
          <div class="flex items-center justify-between gap-2">
            <Badge
              class="text-[10px] uppercase tracking-wider font-semibold"
              style={{
                "background-color": vendorColor(),
                color: "white",
              }}
            >
              {props.model.characterClass}
            </Badge>
            <Show when={imageCount() > 0}>
              <div
                class="flex items-center gap-1 text-xs text-muted-foreground"
                title={`Supports up to ${imageCount()} image attachments`}
              >
                <ImageIcon class="w-3.5 h-3.5" />
                <span class="font-mono">x{imageCount()}</span>
              </div>
            </Show>
          </div>

          {/* Special Ability */}
          <div class="flex items-start gap-2">
            <Sparkles class="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
            <p class="text-sm text-foreground leading-snug">
              {props.model.specialAbility}
            </p>
          </div>

          {/* View Details Link */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              props.onViewDetails()
            }}
            class={cn(
              "flex items-center justify-between w-full",
              "text-xs text-muted-foreground hover:text-foreground",
              "pt-2 border-t border-border transition-colors"
            )}
          >
            <span>View Full Details</span>
            <ChevronRight class="w-4 h-4" />
          </button>
        </PopoverContent>
      </PopoverPortal>
    </Popover>
  )
}

export default ModelQuickPeek

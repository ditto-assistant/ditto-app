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
import { msg, T, useT } from "@/i18n"
import { getPlatformInfo } from "@/lib/platform"
import { VENDOR_COLORS } from "@/lib/vendor-utils"
import { cn } from "@/lib/utils"
import { Vendor } from "@/types/llm"

interface ModelQuickPeekProps {
  model: LLMModel | ImageModel
  children: JSX.Element
  onViewDetails: () => void
}

export const ModelQuickPeek: Component<ModelQuickPeekProps> = (props) => {
  const t = useT()
  const { isMobile } = getPlatformInfo()

  // On mobile, just render children without popover
  if (isMobile) {
    return <>{props.children}</>
  }

  const provider = () => props.model.provider.toLowerCase() as Vendor
  const vendorColor = () => VENDOR_COLORS[provider()] || "var(--primary)"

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
              class="text-[10px] uppercase tracking-wider font-semibold border"
              style={{
                "background-color": "var(--muted)",
                "border-color": vendorColor(),
                color: "var(--foreground)",
              }}
            >
              {props.model.characterClass}
            </Badge>
            <Show when={imageCount() > 0}>
              <div
                class="flex items-center gap-1 text-xs text-muted-foreground"
                title={t(msg("Supports up to {{count}} image attachments"), {
                  count: imageCount(),
                })}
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
            <span>
              <T>View Full Details</T>
            </span>
            <ChevronRight class="w-4 h-4" />
          </button>
        </PopoverContent>
      </PopoverPortal>
    </Popover>
  )
}

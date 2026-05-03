import { Info, Loader2, ZapIcon } from "lucide-solid"
import { Component, Show } from "solid-js"
import { ImageModel, LLMModel } from "@/api/services"
import { Button } from "@/components/ui/button"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { cn } from "@/lib/utils"
import { getModelIcon, VENDOR_COLORS } from "@/lib/vendor-utils"
import { Vendor } from "@/types/llm"
import { getCostMeter, getIntelligenceMeter, getSpeedMeter } from "./meters"
import "./ModelRow.css"

interface ModelRowProps {
  model: LLMModel | ImageModel
  isSelected: boolean
  isPending?: boolean
  userTier: number
  onSelect: () => void
  onShowDetails: () => void
  allModels: LLMModel[]
  redirectToSubscription?: () => void
}

export const ModelRow: Component<ModelRowProps> = (props) => {
  const isAccessible = () => props.model.minimumTier <= props.userTier
  const isLLMModel = () => "costPerMillionInputTokens" in props.model

  const handleRowClick = (e: MouseEvent) => {
    e.stopPropagation()
    triggerHaptic(HapticPattern.Light)
    if (isAccessible()) {
      props.onSelect()
    } else if (props.redirectToSubscription) {
      triggerHaptic(HapticPattern.Warning)
      props.redirectToSubscription()
    }
  }

  return (
    <div
      class={cn(
        "grid grid-cols-[1fr_90px_80px] md:grid-cols-[1fr_90px_110px_80px_80px] gap-3 px-4 py-3 items-center min-h-14 border-b cursor-pointer transition-all",
        "hover:bg-muted/50",
        (props.isSelected || props.isPending) &&
          "bg-primary/15 ring-1 ring-primary/25",
        (props.isSelected || props.isPending) && "dark:bg-primary/25",
        !isAccessible() && "opacity-70"
      )}
      onClick={handleRowClick}
    >
      {/* Model Name Column - NOW FIRST */}
      <div class="col-name">
        <div class="model-name-row">
          <div
            class="provider-icon"
            style={{
              "background-color":
                VENDOR_COLORS[props.model.provider.toLowerCase() as Vendor] ||
                "var(--muted)",
            }}
          >
            <Show
              when={!props.isPending}
              fallback={
                <Loader2 class="w-4 h-4 animate-spin text-primary-foreground" />
              }
            >
              {getModelIcon(
                props.model.displayName,
                props.model.provider.toLowerCase() as Vendor
              )}
            </Show>
          </div>
          <div class="model-text">
            <div class="model-title">{props.model.displayName}</div>
          </div>
        </div>
      </div>

      {/* Speed Column - Hidden on mobile */}
      <div class="col-speed hidden md:block">
        {getSpeedMeter(props.model.speedLevel)}
      </div>

      {/* Intelligence Column - Visible on all screens */}
      <div class="col-intelligence">
        {getIntelligenceMeter(props.model.intelligenceLevel)}
      </div>

      {/* Cost Column - Hidden on mobile */}
      <div class="col-cost hidden md:block">
        <Show when={isLLMModel()}>
          {getCostMeter(
            (props.model as LLMModel).costPerMillionInputTokens,
            (props.model as LLMModel).costPerMillionOutputTokens,
            props.allModels
          )}
        </Show>
      </div>

      {/* Actions Column */}
      <div class="col-actions">
        <Show
          when={isAccessible()}
          fallback={
            <Button
              variant="default"
              size="sm"
              class="upgrade-btn"
              onClick={(e: MouseEvent) => {
                e.stopPropagation()
                triggerHaptic(HapticPattern.Warning)
                props.redirectToSubscription?.()
              }}
            >
              <ZapIcon class="h-3.5 w-3.5 mr-1.5" />
              {props.model.minimumTier >= 3
                ? "Hero"
                : props.model.minimumTier >= 2
                  ? "Strong"
                  : "Spark"}
            </Button>
          }
        >
          <Button
            variant="ghost"
            size="sm"
            class="info-btn"
            onClick={(e: MouseEvent) => {
              e.stopPropagation()
              triggerHaptic(HapticPattern.Light)
              props.onShowDetails()
            }}
          >
            <Info class="h-4 w-4" />
          </Button>
        </Show>
      </div>
    </div>
  )
}

/** @public - Used by ModelPreferencesModal */
export default ModelRow

import {
  CircleAlert,
  Info,
  KeyRound,
  Loader2,
  ShieldCheck,
  Star,
} from "lucide-solid"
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
  isStarred?: boolean
  isPending?: boolean
  userTier: number
  onSelect: () => void
  onToggleStar?: () => void
  onShowDetails: () => void
  allModels: LLMModel[]
  redirectToSubscription?: () => void
}

export const ModelRow: Component<ModelRowProps> = (props) => {
  const isAccessible = () => props.model.minimumTier <= props.userTier
  const isLLMModel = () => "costPerMillionInputTokens" in props.model
  const llmModel = () => props.model as LLMModel
  const isOpenRouterModel = () =>
    isLLMModel() &&
    (llmModel().characterClass === "openrouter" || !!llmModel().openrouterName)
  const isZeroDataRetention = () =>
    isOpenRouterModel() && llmModel().zeroDataRetentionSupported === true
  const showDataPolicyWarning = () =>
    isOpenRouterModel() && !isZeroDataRetention()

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
        "grid grid-cols-[minmax(0,1fr)_72px_76px] md:grid-cols-[minmax(0,1.4fr)_90px_110px_112px_86px_92px] gap-3 px-4 py-2.5 items-center min-h-14 border-b cursor-pointer transition-colors",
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
            <div class="model-subtitle">{props.model.provider}</div>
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

      {/* Data Policy Column - Hidden on mobile */}
      <div class="col-policy hidden md:flex">
        <Show when={isLLMModel()}>
          <Show
            when={isOpenRouterModel()}
            fallback={
              <span class="text-[11px] text-muted-foreground">Ditto</span>
            }
          >
            <span
              class={cn(
                "inline-flex h-6 items-center gap-1 rounded-md border px-2 text-[11px] font-medium",
                showDataPolicyWarning()
                  ? "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                  : "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
              )}
              title={
                showDataPolicyWarning()
                  ? "Provider may retain or train on prompts"
                  : "Zero data retention supported"
              }
            >
              <Show
                when={showDataPolicyWarning()}
                fallback={<ShieldCheck class="h-3 w-3" />}
              >
                <CircleAlert class="h-3 w-3" />
              </Show>
              <span>{showDataPolicyWarning() ? "Review" : "ZDR"}</span>
            </span>
          </Show>
        </Show>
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
        <Show when={props.onToggleStar}>
          <Button
            variant="ghost"
            size="icon"
            class="info-btn text-muted-foreground hover:text-foreground"
            aria-pressed={props.isStarred ?? false}
            aria-label={
              props.isStarred
                ? `Remove ${props.model.displayName} from favorites`
                : `Add ${props.model.displayName} to favorites`
            }
            onClick={(e: MouseEvent) => {
              e.stopPropagation()
              triggerHaptic(HapticPattern.Light)
              props.onToggleStar?.()
            }}
          >
            <Star
              class={cn(
                "h-4 w-4",
                props.isStarred && "fill-current text-amber-500"
              )}
            />
          </Button>
        </Show>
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
              <KeyRound class="h-3.5 w-3.5 mr-1.5" />
              Key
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

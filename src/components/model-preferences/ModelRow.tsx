import { LLMModel, ImageModel } from "@/api/services"
import { Vendor } from "@/types/llm"
import { triggerHaptic, HapticPattern } from "@/lib/haptics"
import { Button } from "@/components/ui/button"
import { SiOpenai, SiGoogle, SiAnthropic } from "@icons-pack/react-simple-icons"
import {
  Bolt,
  Microchip,
  Info,
  ZapIcon,
  ImageIcon,
  Wrench,
  Check,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { getSpeedMeter, getIntelligenceMeter, getCostMeter } from "./meters"
import "./ModelRow.css"

// Vendor color mappings for visual consistency
const VENDOR_COLORS: Record<Vendor, string> = {
  google: "#4285F4",
  openai: "#00A67E",
  anthropic: "#5436DA",
  mistral: "#7A88FF",
  meta: "#0668E1",
  cerebras: "#FF4B4B",
}

const getVendorIcon = (vendor: Vendor) => {
  switch (vendor) {
    case "google":
      return <SiGoogle />
    case "openai":
      return <SiOpenai />
    case "anthropic":
      return <SiAnthropic />
    case "mistral":
      return <Bolt />
    case "meta":
      return <Bolt />
    case "cerebras":
      return <Microchip />
    default:
      return null
  }
}

interface ModelRowProps {
  title?: string
  model: LLMModel | ImageModel
  isSelected: boolean
  userTier: number
  onSelect: () => void
  onShowDetails: () => void
  allModels: LLMModel[]
  redirectToSubscription?: () => void
}

export const ModelRow = ({
  title,
  model,
  isSelected,
  userTier,
  onSelect,
  onShowDetails,
  allModels,
  redirectToSubscription,
}: ModelRowProps) => {
  const isAccessible = model.minimumTier <= userTier
  const isLLMModel = "costPerMillionInputTokens" in model

  const handleRowClick = (e: React.MouseEvent) => {
    e.stopPropagation()
    triggerHaptic(HapticPattern.Light)
    if (isAccessible) {
      onSelect()
    } else if (redirectToSubscription) {
      triggerHaptic(HapticPattern.Warning)
      redirectToSubscription()
    }
  }

  return (
    <div
      className={cn(
        "model-row",
        isSelected && "selected",
        !isAccessible && "locked"
      )}
      onClick={handleRowClick}
    >
      {/* Provider Column */}
      <div className="col-provider">
        <div
          className="provider-icon"
          style={{
            backgroundColor:
              VENDOR_COLORS[model.provider.toLowerCase() as Vendor] || "#999",
          }}
        >
          {getVendorIcon(model.provider.toLowerCase() as Vendor)}
        </div>
        <span className="provider-name">{model.provider}</span>
      </div>

      {/* Model Name Column */}
      <div className="col-name">
        <div className="model-title">{title ?? model.modelFlavor}</div>
        <div className="model-subtitle">{model.modelFamily}</div>
      </div>

      {/* Speed Column */}
      <div className="col-speed">{getSpeedMeter(model.speedLevel)}</div>

      {/* Intelligence Column */}
      <div className="col-intelligence">
        {getIntelligenceMeter(model.intelligenceLevel)}
      </div>

      {/* Cost Column */}
      <div className="col-cost">
        {isLLMModel &&
          getCostMeter(
            (model as LLMModel).costPerMillionInputTokens,
            (model as LLMModel).costPerMillionOutputTokens,
            allModels
          )}
      </div>

      {/* Features/Badges Column */}
      <div className="col-badges">
        {isLLMModel && (model as LLMModel).attachableImageCount > 0 && (
          <ImageIcon className="feature-icon" name="Vision support" />
        )}
        {isLLMModel && (model as LLMModel).supportsTools && (
          <Wrench className="feature-icon" name="Tool support" />
        )}
      </div>

      {/* Actions Column */}
      <div className="col-actions">
        {!isAccessible ? (
          <Button
            variant="default"
            size="sm"
            className="upgrade-btn"
            onClick={(e) => {
              e.stopPropagation()
              triggerHaptic(HapticPattern.Warning)
              redirectToSubscription?.()
            }}
          >
            <ZapIcon className="h-3.5 w-3.5 mr-1.5" />
            {model.minimumTier >= 3
              ? "Hero"
              : model.minimumTier >= 2
                ? "Strong"
                : "Spark"}
          </Button>
        ) : (
          <>
            <Button
              variant="ghost"
              size="sm"
              className="info-btn"
              onClick={(e) => {
                e.stopPropagation()
                triggerHaptic(HapticPattern.Light)
                onShowDetails()
              }}
            >
              <Info className="h-4 w-4" />
            </Button>
            {isSelected && <Check className="checkmark" />}
          </>
        )}
      </div>
    </div>
  )
}

export default ModelRow

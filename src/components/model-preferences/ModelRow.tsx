import {
  SiAnthropic,
  SiGoogle,
  SiOpenai,
  SiX,
} from "@icons-pack/react-simple-icons"
import { Bolt, Info, Microchip, ZapIcon } from "lucide-react"
import { ImageModel, LLMModel } from "@/api/services"
import { Button } from "@/components/ui/button"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { cn } from "@/lib/utils"
import { Vendor } from "@/types/llm"
import { getCostMeter, getIntelligenceMeter, getSpeedMeter } from "./meters"
import "./ModelRow.css"

// Vendor color mappings for visual consistency
const VENDOR_COLORS: Record<Vendor, string> = {
  google: "#4285F4",
  openai: "#00A67E",
  anthropic: "#5436DA",
  mistral: "#7A88FF",
  meta: "#0668E1",
  cerebras: "#FF4B4B",
  xai: "#000000",
}

const getVendorIcon = (vendor: Vendor) => {
  switch (vendor) {
    case "google":
      return <SiGoogle />
    case "openai":
      return <SiOpenai />
    case "anthropic":
      return <SiAnthropic />
    case "xai":
      return <SiX />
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
  model: LLMModel | ImageModel
  isSelected: boolean
  userTier: number
  onSelect: () => void
  onShowDetails: () => void
  allModels: LLMModel[]
  redirectToSubscription?: () => void
}

export const ModelRow = ({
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
        "grid grid-cols-[1fr_90px_80px] md:grid-cols-[1fr_90px_110px_80px_80px] gap-3 px-4 py-3 items-center min-h-14 border-b cursor-pointer transition-all",
        "hover:bg-muted/50",
        isSelected &&
          "bg-primary/15 border-l-4 border-l-primary pl-[calc(1rem-4px)]",
        isSelected && "dark:bg-primary/25",
        !isAccessible && "opacity-70"
      )}
      onClick={handleRowClick}
    >
      {/* Model Name Column - NOW FIRST */}
      <div className="col-name">
        <div className="model-name-row">
          <div
            className="provider-icon"
            style={{
              backgroundColor:
                VENDOR_COLORS[model.provider.toLowerCase() as Vendor] || "#999",
            }}
          >
            {getVendorIcon(model.provider.toLowerCase() as Vendor)}
          </div>
          <div className="model-text">
            <div className="model-title">{model.displayName}</div>
          </div>
        </div>
      </div>

      {/* Speed Column - Hidden on mobile */}
      <div className="col-speed hidden md:block">
        {getSpeedMeter(model.speedLevel)}
      </div>

      {/* Intelligence Column - Visible on all screens */}
      <div className="col-intelligence">
        {getIntelligenceMeter(model.intelligenceLevel)}
      </div>

      {/* Cost Column - Hidden on mobile */}
      <div className="col-cost hidden md:block">
        {isLLMModel &&
          getCostMeter(
            (model as LLMModel).costPerMillionInputTokens,
            (model as LLMModel).costPerMillionOutputTokens,
            allModels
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
        )}
      </div>
    </div>
  )
}

export default ModelRow

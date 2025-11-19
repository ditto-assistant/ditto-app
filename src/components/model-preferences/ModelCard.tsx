import React from "react"
import { LLMModel, ImageModel } from "@/api/services"
import { Vendor } from "@/types/llm"
import {
  SiOpenai,
  SiGoogle,
  SiAnthropic,
  SiX,
} from "@icons-pack/react-simple-icons"
import { Bolt, Microchip, Play, Brain, Zap } from "lucide-react"
import { cn } from "@/lib/utils"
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
    className: cn("w-full h-full text-white opacity-90", className),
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
  onSelect: () => void
  onShowDetails: (e: React.MouseEvent) => void
}

export const ModelCard: React.FC<ModelCardProps> = ({
  model,
  isSelected,
  isAccessible,
  onSelect,
  onShowDetails,
}) => {
  const provider = model.provider.toLowerCase() as Vendor
  const primaryColor = VENDOR_COLORS[provider] || "#666"

  return (
    <div
      className={cn(
        "model-card group relative flex flex-col gap-2 p-2 rounded-md transition-all duration-200 hover:bg-muted/50 cursor-pointer",
        isSelected && "bg-muted/50"
      )}
      onClick={isAccessible ? onSelect : undefined}
    >
      {/* Album Art Area */}
      <div
        className="relative aspect-square rounded-md overflow-hidden shadow-sm group-hover:shadow-md transition-all"
        style={{
          background: `linear-gradient(135deg, ${primaryColor}dd 0%, ${primaryColor} 40%, #1a1a1a 100%)`,
        }}
      >
        {/* Provider Icon */}
        <div className="absolute inset-0 flex items-center justify-center p-8">
          {getVendorIcon(provider)}
        </div>

        {/* Play Overlay */}
        <div
          className={cn(
            "absolute inset-0 bg-black/40 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity duration-200",
            isSelected && "opacity-100 bg-black/60"
          )}
        >
          <div
            className={cn(
              "rounded-full bg-primary text-primary-foreground p-3 transform scale-90 group-hover:scale-100 transition-transform shadow-lg",
              isSelected && "bg-primary text-primary-foreground scale-100"
            )}
          >
            {isSelected ? (
              <div className="flex gap-0.5 h-5 items-end justify-center w-5">
                <div className="w-1.5 bg-current rounded-sm h-3 animate-music-bar-1"></div>
                <div className="w-1.5 bg-current rounded-sm h-5 animate-music-bar-2"></div>
                <div className="w-1.5 bg-current rounded-sm h-2 animate-music-bar-3"></div>
              </div>
            ) : (
              <Play className="w-5 h-5 fill-current translate-x-0.5" />
            )}
          </div>
        </div>

        {/* Badges/Indicators */}
        <div className="absolute bottom-2 left-2 right-2 flex justify-between items-end">
          {!isAccessible && (
            <div className="bg-black/60 backdrop-blur-sm text-white text-[10px] px-1.5 py-0.5 rounded font-medium uppercase tracking-wider border border-white/10">
              Premium
            </div>
          )}
        </div>
      </div>

      {/* Info Area */}
      <div className="flex flex-col min-w-0">
        <h3 className="font-semibold text-sm truncate text-foreground group-hover:text-primary transition-colors">
          {model.displayName}
        </h3>
        <p className="text-xs text-muted-foreground truncate">
          {model.provider} • {model.modelFlavor}
        </p>

        {/* Stats Row */}
        <div className="flex items-center gap-3 mt-1 text-[10px] text-muted-foreground">
          <div className="flex items-center gap-1" title="Speed">
            <Zap className="w-3 h-3" />
            <div className="flex gap-0.5 h-1.5 items-end">
              {[...Array(3)].map((_, i) => (
                <div
                  key={i}
                  className={cn(
                    "w-0.5 rounded-full bg-muted-foreground/30",
                    i < Math.ceil(model.speedLevel / 3.33) &&
                      "bg-muted-foreground h-full",
                    i >= Math.ceil(model.speedLevel / 3.33) && "h-1/2"
                  )}
                />
              ))}
            </div>
          </div>
          <div className="flex items-center gap-1" title="Intelligence">
            <Brain className="w-3 h-3" />
            <div className="flex gap-0.5 h-1.5 items-end">
              {[...Array(3)].map((_, i) => (
                <div
                  key={i}
                  className={cn(
                    "w-0.5 rounded-full bg-muted-foreground/30",
                    i < Math.ceil(model.intelligenceLevel / 3.33) &&
                      "bg-muted-foreground h-full",
                    i >= Math.ceil(model.intelligenceLevel / 3.33) && "h-1/2"
                  )}
                />
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

export default ModelCard

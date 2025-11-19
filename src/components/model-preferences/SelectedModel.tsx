import React, { useMemo } from "react"
import { useModelPreferences } from "@/hooks/useModelPreferences"
import { useModelDetails } from "@/hooks/useModelDetails"
import { Model } from "@/types/llm"
import { Vendor } from "@/types/llm"
import {
  SiOpenai,
  SiGoogle,
  SiAnthropic,
  SiX,
} from "@icons-pack/react-simple-icons"
import { Bolt, Microchip, Zap, Brain, Coins } from "lucide-react"
import { Progress } from "@/components/ui/progress"
import { cn } from "@/lib/utils"

// Helper for provider icons (duplicated from ModelCard to keep components self-contained or could be util)
const getVendorIcon = (vendor: Vendor, className?: string) => {
  const props = { className: cn("w-full h-full text-foreground", className) }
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

export function SelectedModel() {
  const { preferences } = useModelPreferences()

  const selectedModelId = useMemo(() => {
    if (!preferences) return undefined
    return preferences.mainModel as Model
  }, [preferences])

  const { data: selectedModel, isLoading } = useModelDetails(
    selectedModelId,
    false
  )

  if (isLoading || !selectedModel) {
    return null // Or a skeleton state
  }

  const provider = selectedModel.provider.toLowerCase() as Vendor

  return (
    <div className="w-full h-[80px] bg-background border-t flex items-center px-4 shadow-2xl z-50 relative">
      {/* Left: Model Info ("Now Playing") */}
      <div className="flex items-center gap-3 w-1/3 min-w-[180px]">
        <div className="w-12 h-12 rounded bg-muted flex items-center justify-center shrink-0 overflow-hidden relative group">
          {/* Mini Album Art */}
          <div className="absolute inset-0 bg-gradient-to-br from-muted-foreground/20 to-muted opacity-50" />
          <div className="w-6 h-6 z-10">{getVendorIcon(provider)}</div>
        </div>
        <div className="flex flex-col overflow-hidden">
          <h4 className="text-sm font-semibold truncate">
            {selectedModel.displayName}
          </h4>
          <span className="text-xs text-muted-foreground truncate hover:underline cursor-pointer">
            {selectedModel.provider} • {selectedModel.modelFlavor}
          </span>
        </div>
      </div>

      {/* Center: Controls / Context Usage (Placeholder for actual playback controls) */}
      <div className="flex-1 flex flex-col items-center justify-center max-w-xl mx-auto gap-2">
        <div className="flex items-center gap-4 text-muted-foreground">
          <span className="text-xs font-medium uppercase tracking-widest opacity-70">
            Active Model
          </span>
        </div>
        <div className="w-full flex items-center gap-2 text-[10px] text-muted-foreground">
          <span>0</span>
          <Progress value={0} className="h-1 w-full" />
          <span title="Context Window">
            {selectedModel.contextWindow
              ? Math.round(selectedModel.contextWindow / 1000)
              : 0}
            k
          </span>
        </div>
      </div>

      {/* Right: Stats ("Track Info") */}
      <div className="w-1/3 min-w-[180px] flex justify-end items-center gap-4 pr-2">
        <div className="flex flex-col items-end gap-0.5" title="Speed">
          <Zap className="w-4 h-4 text-muted-foreground" />
          <span className="text-[10px] text-muted-foreground font-mono">
            SPD {selectedModel.speedLevel}/10
          </span>
        </div>
        <div className="flex flex-col items-end gap-0.5" title="Intelligence">
          <Brain className="w-4 h-4 text-muted-foreground" />
          <span className="text-[10px] text-muted-foreground font-mono">
            INT {selectedModel.intelligenceLevel}/5
          </span>
        </div>
        <div className="flex flex-col items-end gap-0.5" title="Cost">
          <Coins className="w-4 h-4 text-muted-foreground" />
          <span className="text-[10px] text-muted-foreground font-mono">
            {/* Simple cost indicator logic */}
            {"costPerMillionInputTokens" in selectedModel &&
              (selectedModel.costPerMillionInputTokens === 0 ? "FREE" : "$$$")}
          </span>
        </div>
      </div>
    </div>
  )
}

export default SelectedModel

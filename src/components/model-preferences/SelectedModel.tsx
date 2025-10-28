import React, { useMemo } from "react"
import { useModelPreferences } from "@/hooks/useModelPreferences"
import { Badge } from "../ui/badge"
import { useModelDetails } from "@/hooks/useModelDetails"
import { Model } from "@/types/llm"

export function SelectedModel() {
  const { preferences } = useModelPreferences()

  // Get the selected model ID
  const selectedModelId = useMemo(() => {
    if (!preferences) return undefined
    return preferences.mainModel as Model
  }, [preferences])

  const { data: selectedModel, isLoading } = useModelDetails(
    selectedModelId,
    false
  )

  if (isLoading) {
    // Render invisible placeholders matching the real content structure to prevent layout shift
    return (
      <div className="flex flex-col gap-1">
        {/* Title placeholder */}
        <div className="font-medium text-transparent select-none">
          Loading...
        </div>
        {/* Badges placeholder row */}
        <div className="flex items-center gap-1 mt-1">
          {/* Flavor badge placeholder */}
          <Badge variant="outline" className="invisible text-xs">
            placeholder
          </Badge>
          {/* Provider badge placeholder */}
          <Badge variant="secondary" className="invisible text-xs">
            placeholder
          </Badge>
        </div>
      </div>
    )
  }

  if (!selectedModel) {
    return (
      <div className="border-b p-4 bg-muted/5">
        <h3 className="text-sm text-muted-foreground font-medium mb-1">
          Selected Model
        </h3>
        <div className="text-lg font-semibold text-muted-foreground">
          No model selected
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="font-medium">{selectedModel.displayName}</div>

      <div className="flex items-center gap-1 mt-1">
        <Badge variant="outline" className="text-xs">
          {selectedModel.modelFlavor}
        </Badge>

        {/* Always show provider badge */}
        {selectedModel.provider && (
          <Badge variant="secondary" className="text-xs">
            {selectedModel.provider}
          </Badge>
        )}
      </div>
    </div>
  )
}

export default SelectedModel

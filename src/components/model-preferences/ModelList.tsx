import { useUser } from "@/hooks/useUser"
import { LLMModel, ImageModel } from "@/api/services"
import { ModelRow } from "./ModelRow"
import { useModal } from "@/hooks/useModal"
import { useModelPreferences } from "@/hooks/useModelPreferences"
import { useState, useMemo } from "react"
import { ModelDetails } from "./ModelDetails"
import { triggerHaptic, VibrationPatterns } from "@/lib/haptics"
import { ChevronUp, ChevronDown } from "lucide-react"

interface ModelListProps {
  models: (LLMModel | ImageModel)[]
  activeTab: "main"
  groupedModels: Record<string, unknown>
}

export const ModelList = ({
  models,
  activeTab: _activeTab,
  groupedModels: _groupedModels,
}: ModelListProps) => {
  const { data: user } = useUser()
  const { createOpenHandler } = useModal()
  const { preferences, updatePreferences } = useModelPreferences()
  const [selectedModelDetails, setSelectedModelDetails] = useState<
    LLMModel | ImageModel | null
  >(null)
  const [sortBy, setSortBy] = useState<
    "speed" | "intelligence" | "cost" | null
  >(null)
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("desc")

  const isLLMGroup =
    models.length > 0 && "costPerMillionInputTokens" in models[0]

  // Sort models based on active sort - must be before early returns
  const sortedModels = useMemo(() => {
    if (!sortBy) return models

    const sorted = [...models]
    sorted.sort((a, b) => {
      let aValue = 0
      let bValue = 0

      if (sortBy === "speed") {
        aValue = a.speedLevel
        bValue = b.speedLevel
      } else if (sortBy === "intelligence") {
        aValue = a.intelligenceLevel
        bValue = b.intelligenceLevel
      } else if (sortBy === "cost" && isLLMGroup) {
        const aModel = a as LLMModel
        const bModel = b as LLMModel
        aValue =
          (aModel.costPerMillionInputTokens +
            aModel.costPerMillionOutputTokens) /
          2
        bValue =
          (bModel.costPerMillionInputTokens +
            bModel.costPerMillionOutputTokens) /
          2
      }

      return sortDirection === "asc" ? aValue - bValue : bValue - aValue
    })

    return sorted
  }, [models, sortBy, sortDirection, isLLMGroup])

  // Early returns after all hooks
  if (!user || !preferences) return null

  if (models.length === 0) {
    return (
      <div className="flex justify-center items-center h-32 text-muted-foreground">
        No models match your filter criteria
      </div>
    )
  }

  // Open Settings modal with initial tab "general" (Subscription)
  const openSettingsGeneral = createOpenHandler("settings", "general")
  const redirectToGeneralTab = () => {
    openSettingsGeneral()
  }

  // Determines if an item is selected
  const isModelSelected = (item: LLMModel | ImageModel) => {
    if (isLLMGroup) {
      return item.name === preferences.mainModel
    }
    return false
  }

  // Handle column header click for sorting
  const handleSort = (column: "speed" | "intelligence" | "cost") => {
    if (sortBy === column) {
      // Toggle direction if same column
      setSortDirection(sortDirection === "asc" ? "desc" : "asc")
    } else {
      // New column, default to descending (highest first)
      setSortBy(column)
      setSortDirection("desc")
    }
  }

  // Handle keyboard events for sortable headers
  const handleKeyDown = (
    e: React.KeyboardEvent,
    column: "speed" | "intelligence" | "cost"
  ) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault()
      handleSort(column)
    }
  }

  // Render sort indicator
  const SortIndicator = ({
    column,
  }: {
    column: "speed" | "intelligence" | "cost"
  }) => {
    if (sortBy !== column) return null
    return sortDirection === "asc" ? (
      <ChevronUp className="inline h-3 w-3 ml-1" />
    ) : (
      <ChevronDown className="inline h-3 w-3 ml-1" />
    )
  }

  return (
    <div className="w-full h-full overflow-auto">
      <div className="px-2 sm:px-4">
        <div>
          {/* Single Column Header for All Models */}
          <div className="grid grid-cols-[1fr_90px_80px] md:grid-cols-[1fr_90px_110px_80px_80px] gap-3 px-4 py-2 items-center min-h-10 bg-muted/30 border-b-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            <div>Model</div>
            <div
              className="hidden md:block cursor-pointer select-none transition-colors hover:text-foreground text-center"
              onClick={() => handleSort("speed")}
              onKeyDown={(e) => handleKeyDown(e, "speed")}
              role="button"
              tabIndex={0}
            >
              Speed
              <SortIndicator column="speed" />
            </div>
            <div
              className="cursor-pointer select-none transition-colors hover:text-foreground text-center"
              onClick={() => handleSort("intelligence")}
              onKeyDown={(e) => handleKeyDown(e, "intelligence")}
              role="button"
              tabIndex={0}
            >
              <span className="hidden md:inline">Intelligence</span>
              <span className="md:hidden">IQ</span>
              <SortIndicator column="intelligence" />
            </div>
            <div
              className="hidden md:block cursor-pointer select-none transition-colors hover:text-foreground text-center"
              onClick={() => handleSort("cost")}
              onKeyDown={(e) => handleKeyDown(e, "cost")}
              role="button"
              tabIndex={0}
            >
              Cost
              <SortIndicator column="cost" />
            </div>
            <div></div>
          </div>

          {/* All Model Rows */}
          {sortedModels.map((item) => (
            <ModelRow
              key={item.name}
              model={item}
              isSelected={isModelSelected(item)}
              userTier={user?.planTier || 0}
              allModels={isLLMGroup ? (sortedModels as LLMModel[]) : []}
              onSelect={() => {
                triggerHaptic(VibrationPatterns.Success)
                updatePreferences({ mainModel: item.name })
              }}
              onShowDetails={() => setSelectedModelDetails(item)}
              redirectToSubscription={redirectToGeneralTab}
            />
          ))}
        </div>

        <ModelDetails
          model={selectedModelDetails}
          isOpen={!!selectedModelDetails}
          onClose={() => setSelectedModelDetails(null)}
        />
      </div>
    </div>
  )
}

export default ModelList

import { ChevronDown, ChevronUp } from "lucide-solid"
import { createMemo, createSignal } from "solid-js"
import { ImageModel, LLMModel } from "@/api/services"
import { useModelPreferences } from "@/hooks/useModelPreferences"
import { triggerHaptic, VibrationPatterns } from "@/lib/haptics"
import { ModelDetails } from "./ModelDetails"
import { ModelRow } from "./ModelRow"

interface ModelGroupProps {
  title: string
  models: (LLMModel | ImageModel)[]
  userTier: number
  activeTab: "main"
  redirectToSubscription?: () => void
  orientationFilter?: string
}

export const ModelGroup = ({
  title,
  models,
  userTier,
  activeTab: _activeTab,
  redirectToSubscription,
  orientationFilter,
}: ModelGroupProps) => {
  // Hooks: must be at top
  const { preferences, updatePreferences } = useModelPreferences()
  const [selectedModelDetails, setSelectedModelDetails] = createSignal<
    LLMModel | ImageModel | null
  >(null)
  const [sortBy, setSortBy] = createSignal<
    "speed" | "intelligence" | "cost" | null
  >(null)
  const [sortDirection, setSortDirection] = createSignal<"asc" | "desc">("desc")

  const isLLMGroup =
    models && models.length > 0 && "costPerMillionInputTokens" in models[0]

  // Filter by orientation if specified (for image API response grouping)
  const filteredModels =
    orientationFilter && models
      ? models.filter(
          (model) =>
            "imageOrientation" in model &&
            model.imageOrientation.toLowerCase() === orientationFilter
        )
      : models

  // Sort models based on active sort - must be before early returns
  const sortedModels = createMemo(() => {
    if (!sortBy) return filteredModels

    const sorted = [...filteredModels]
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
  }, [filteredModels, sortBy, sortDirection, isLLMGroup])

  // Guard until preferences are loaded - after all hooks
  if (!preferences) return null

  if (!models || models.length === 0) return null

  if (!filteredModels || filteredModels.length === 0) return null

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

  return (
    <div className="mb-8">
      <h3 className="text-lg font-semibold mb-3 px-4">{title}</h3>

      <div className="model-table">
        {/* Column Headers */}
        <div className="model-row header-row">
          <div>Model</div>
          <div
            className="sortable-header"
            onClick={() => handleSort("speed")}
            onKeyDown={(e) => handleKeyDown(e, "speed")}
            role="button"
            tabIndex={0}
          >
            Speed
            <SortIndicator
              column="speed"
              sortBy={sortBy}
              sortDirection={sortDirection}
            />
          </div>
          <div
            className="sortable-header"
            onClick={() => handleSort("intelligence")}
            onKeyDown={(e) => handleKeyDown(e, "intelligence")}
            role="button"
            tabIndex={0}
          >
            Intelligence
            <SortIndicator
              column="intelligence"
              sortBy={sortBy}
              sortDirection={sortDirection}
            />
          </div>
          <div
            className="sortable-header"
            onClick={() => handleSort("cost")}
            onKeyDown={(e) => handleKeyDown(e, "cost")}
            role="button"
            tabIndex={0}
          >
            Cost
            <SortIndicator
              column="cost"
              sortBy={sortBy}
              sortDirection={sortDirection}
            />
          </div>
          <div></div>
        </div>

        {/* Model Rows */}
        {sortedModels.map((item) => (
          <ModelRow
            key={item.name}
            model={item}
            isSelected={isModelSelected(item)}
            userTier={userTier}
            allModels={isLLMGroup ? (sortedModels as LLMModel[]) : []}
            onSelect={() => {
              triggerHaptic(VibrationPatterns.Success)
              updatePreferences({ mainModel: item.name })
            }}
            onShowDetails={() => setSelectedModelDetails(item)}
            redirectToSubscription={redirectToSubscription}
          />
        ))}
      </div>

      <ModelDetails
        model={selectedModelDetails}
        isOpen={!!selectedModelDetails}
        onClose={() => setSelectedModelDetails(null)}
      />
    </div>
  )
}

export default ModelGroup

// Render sort indicator
const SortIndicator = ({
  column,
  sortBy,
  sortDirection,
}: {
  column: "speed" | "intelligence" | "cost"
  sortBy: "speed" | "intelligence" | "cost" | null
  sortDirection: "asc" | "desc"
}) => {
  if (sortBy !== column) return null
  return sortDirection === "asc" ? (
    <ChevronUp className="inline h-3 w-3 ml-1" />
  ) : (
    <ChevronDown className="inline h-3 w-3 ml-1" />
  )
}

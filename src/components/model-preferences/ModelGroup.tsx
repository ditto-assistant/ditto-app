import { ChevronDown, ChevronUp } from "lucide-solid"
import { Component, createMemo, createSignal, For, JSX, Show } from "solid-js"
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

export const ModelGroup: Component<ModelGroupProps> = (props) => {
  // Hooks: must be at top
  // Don't destructure preferences - access via object to maintain getter reactivity
  const modelPrefs = useModelPreferences()
  const { updatePreferences } = modelPrefs
  const [selectedModelDetails, setSelectedModelDetails] = createSignal<
    LLMModel | ImageModel | null
  >(null)
  const [sortBy, setSortBy] = createSignal<
    "speed" | "intelligence" | "cost" | null
  >(null)
  const [sortDirection, setSortDirection] = createSignal<"asc" | "desc">("desc")

  const isLLMGroup = () =>
    props.models &&
    props.models.length > 0 &&
    "costPerMillionInputTokens" in props.models[0]

  // Filter by orientation if specified (for image API response grouping)
  const filteredModels = () =>
    props.orientationFilter && props.models
      ? props.models.filter(
          (model) =>
            "imageOrientation" in model &&
            model.imageOrientation.toLowerCase() === props.orientationFilter
        )
      : props.models

  // Sort models based on active sort - must be before early returns
  const sortedModels = createMemo(() => {
    const filtered = filteredModels()
    if (!sortBy()) return filtered

    const sorted = [...filtered]
    sorted.sort((a, b) => {
      let aValue = 0
      let bValue = 0

      if (sortBy() === "speed") {
        aValue = a.speedLevel
        bValue = b.speedLevel
      } else if (sortBy() === "intelligence") {
        aValue = a.intelligenceLevel
        bValue = b.intelligenceLevel
      } else if (sortBy() === "cost" && isLLMGroup()) {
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

      return sortDirection() === "asc" ? aValue - bValue : bValue - aValue
    })

    return sorted
  })

  // Determines if an item is selected
  const isModelSelected = (item: LLMModel | ImageModel) => {
    if (isLLMGroup()) {
      return item.name === modelPrefs.preferences?.mainModel
    }
    return false
  }

  // Handle column header click for sorting
  const handleSort = (column: "speed" | "intelligence" | "cost") => {
    if (sortBy() === column) {
      // Toggle direction if same column
      setSortDirection(sortDirection() === "asc" ? "desc" : "asc")
    } else {
      // New column, default to descending (highest first)
      setSortBy(column)
      setSortDirection("desc")
    }
  }

  // Handle keyboard events for sortable headers
  const handleKeyDown = (
    e: KeyboardEvent,
    column: "speed" | "intelligence" | "cost"
  ) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault()
      handleSort(column)
    }
  }

  return (
    <Show
      when={
        modelPrefs.preferences &&
        props.models &&
        props.models.length > 0 &&
        filteredModels().length > 0
      }
    >
      <div class="mb-8">
        <h3 class="text-lg font-semibold mb-3 px-4">{props.title}</h3>

        <div class="model-table">
          {/* Column Headers */}
          <div class="model-row header-row">
            <div>Model</div>
            <div
              class="sortable-header"
              onClick={() => handleSort("speed")}
              onKeyDown={(e) => handleKeyDown(e, "speed")}
              role="button"
              tabIndex={0}
            >
              Speed
              <SortIndicator
                column="speed"
                sortBy={sortBy()}
                sortDirection={sortDirection()}
              />
            </div>
            <div
              class="sortable-header"
              onClick={() => handleSort("intelligence")}
              onKeyDown={(e) => handleKeyDown(e, "intelligence")}
              role="button"
              tabIndex={0}
            >
              Intelligence
              <SortIndicator
                column="intelligence"
                sortBy={sortBy()}
                sortDirection={sortDirection()}
              />
            </div>
            <div
              class="sortable-header"
              onClick={() => handleSort("cost")}
              onKeyDown={(e) => handleKeyDown(e, "cost")}
              role="button"
              tabIndex={0}
            >
              Cost
              <SortIndicator
                column="cost"
                sortBy={sortBy()}
                sortDirection={sortDirection()}
              />
            </div>
            <div></div>
          </div>

          {/* Model Rows */}
          <For each={sortedModels()}>
            {(item) => (
              <ModelRow
                model={item}
                isSelected={isModelSelected(item)}
                userTier={props.userTier}
                allModels={isLLMGroup() ? (sortedModels() as LLMModel[]) : []}
                onSelect={() => {
                  triggerHaptic(VibrationPatterns.Success)
                  updatePreferences({ mainModel: item.name })
                }}
                onShowDetails={() => setSelectedModelDetails(item)}
                redirectToSubscription={props.redirectToSubscription}
              />
            )}
          </For>
        </div>

        <ModelDetails
          model={selectedModelDetails()}
          isOpen={!!selectedModelDetails()}
          onClose={() => setSelectedModelDetails(null)}
        />
      </div>
    </Show>
  )
}

export default ModelGroup

// Render sort indicator
const SortIndicator: Component<{
  column: "speed" | "intelligence" | "cost"
  sortBy: "speed" | "intelligence" | "cost" | null
  sortDirection: "asc" | "desc"
}> = (props) => {
  return (
    <Show when={props.sortBy === props.column}>
      <Show
        when={props.sortDirection === "asc"}
        fallback={<ChevronDown class="inline h-3 w-3 ml-1" />}
      >
        <ChevronUp class="inline h-3 w-3 ml-1" />
      </Show>
    </Show>
  )
}

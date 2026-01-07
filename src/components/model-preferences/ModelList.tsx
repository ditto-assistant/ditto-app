import { ArrowUpDown, Check } from "lucide-solid"
import { createMemo, createSignal } from "solid-js"
import { ImageModel, LLMModel } from "@/api/services"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useModal } from "@/hooks/useModal"
import { useModelPreferences } from "@/hooks/useModelPreferences"
import { useUser } from "@/hooks/useUser"
import { triggerHaptic, VibrationPatterns } from "@/lib/haptics"
import { cn } from "@/lib/utils"
import { ModelCard } from "./ModelCard"
import { ModelDetails } from "./ModelDetails"
import { ModelRow } from "./ModelRow" // Keeping for list view if needed or fallback

interface ModelListProps {
  models: (LLMModel | ImageModel)[]
  activeTab: "main"
  groupedModels: Record<string, unknown>
  viewMode?: "grid" | "list"
  onResetFilters?: () => void
}

export const ModelList = ({
  models,
  activeTab: _activeTab,
  groupedModels: _groupedModels,
  viewMode = "grid",
  onResetFilters,
}: ModelListProps) => {
  const { data: user } = useUser()
  const { createOpenHandler } = useModal()
  const { preferences, updatePreferences } = useModelPreferences()
  const [selectedModelDetails, setSelectedModelDetails] = createSignal<
    LLMModel | ImageModel | null
  >(null)
  const [sortBy, setSortBy] = createSignal<
    "speed" | "intelligence" | "cost" | null
  >(null)
  const [sortDirection, setSortDirection] = createSignal<"asc" | "desc">("desc")

  const isLLMGroup =
    models.length > 0 && "costPerMillionInputTokens" in models[0]

  // Sort models based on active sort - must be before early returns
  const sortedModels = createMemo(() => {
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
      <div className="flex flex-col justify-center items-center h-64 text-muted-foreground">
        <div className="text-4xl mb-4">👻</div>
        <p>No models found in this crate.</p>
        <Button
          variant="link"
          onClick={onResetFilters || (() => window.location.reload())}
          className="mt-2"
        >
          Reset filters
        </Button>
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

  const handleSort = (column: "speed" | "intelligence" | "cost") => {
    if (sortBy === column) {
      setSortDirection(sortDirection === "asc" ? "desc" : "asc")
    } else {
      setSortBy(column)
      setSortDirection("desc")
    }
  }

  return (
    <div className="w-full h-full flex flex-col">
      {/* Header with Sort Controls */}
      <div className="flex justify-between items-center px-6 py-4 sticky top-0 z-10 bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60">
        <h2 className="text-lg font-semibold tracking-tight">
          {sortBy ? `Sorted by ${sortBy}` : "Recently Added"}
        </h2>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" className="h-8 gap-1">
              <ArrowUpDown className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Sort by</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuItem onClick={() => handleSort("speed")}>
              Speed
              {sortBy === "speed" && <Check className="ml-auto h-4 w-4" />}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => handleSort("intelligence")}>
              Intelligence
              {sortBy === "intelligence" && (
                <Check className="ml-auto h-4 w-4" />
              )}
            </DropdownMenuItem>
            {isLLMGroup && (
              <DropdownMenuItem onClick={() => handleSort("cost")}>
                Cost
                {sortBy === "cost" && <Check className="ml-auto h-4 w-4" />}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* Grid Content */}
      <div className="flex-1 overflow-y-auto px-6 pb-24">
        {viewMode === "grid" ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4 pb-8">
            {sortedModels.map((item) => (
              <ModelCard
                key={item.name}
                model={item}
                isSelected={isModelSelected(item)}
                isAccessible={item.minimumTier <= (user?.planTier || 0)}
                onSelect={() => {
                  triggerHaptic(VibrationPatterns.Success)
                  updatePreferences({ mainModel: item.name })
                }}
                onShowDetails={() => setSelectedModelDetails(item)}
              />
            ))}
          </div>
        ) : (
          /* Fallback/Mobile List View if enforced */
          <div className="flex flex-col pb-8">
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
        )}
      </div>

      <ModelDetails
        model={selectedModelDetails}
        isOpen={!!selectedModelDetails}
        onClose={() => setSelectedModelDetails(null)}
      />
    </div>
  )
}

export default ModelList

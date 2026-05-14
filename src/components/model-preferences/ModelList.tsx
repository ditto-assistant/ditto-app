import { ArrowUpDown, Check, SearchX } from "lucide-solid"
import { createMemo, createSignal, For, Show } from "solid-js"
import { ImageModel, LLMModel } from "@/api/services"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { ModalId, useModal } from "@/hooks/useModal"
import {
  useModelCuration,
  useStarModel,
  useUnstarModel,
} from "@/hooks/useModelCuration"
import { useModelDataPolicyWarning } from "@/hooks/useModelDataPolicyWarning"
import { useModelPreferences } from "@/hooks/useModelPreferences"
import { useUser } from "@/hooks/useUser"
import { track } from "@/lib/analytics"
import { effectivePlanTier } from "@/lib/effective-plan-tier"
import { triggerHaptic, VibrationPatterns } from "@/lib/haptics"
import { getBestFlavor, groupIntoFamilies } from "@/lib/model-families"
import { FamilyCard } from "./FamilyCard"
import { ModelDetails } from "./ModelDetails"
import { ModelRow } from "./ModelRow"

interface ModelListProps {
  models: (LLMModel | ImageModel)[]
  activeTab: "main"
  groupedModels: Record<string, unknown>
  viewMode?: "grid" | "list"
  onResetFilters?: () => void
}

export const ModelList = (props: ModelListProps) => {
  const userQuery = useUser()
  const { createOpenHandler } = useModal()
  const modelPrefs = useModelPreferences()
  const modelCuration = useModelCuration()
  const starModel = useStarModel()
  const unstarModel = useUnstarModel()
  const { maybeWarnBeforeModelSelect } = useModelDataPolicyWarning()
  const [selectedModelDetails, setSelectedModelDetails] = createSignal<
    LLMModel | ImageModel | null
  >(null)
  const [sortBy, setSortBy] = createSignal<
    "speed" | "intelligence" | "cost" | null
  >(null)
  const [sortDirection, setSortDirection] = createSignal<"asc" | "desc">("desc")

  const user = () => userQuery.data

  const isLLMGroup = () =>
    props.models.length > 0 && "costPerMillionInputTokens" in props.models[0]

  // Group models into families for the grid view
  const sortedFamilies = createMemo(() => {
    if (!isLLMGroup()) return []

    const families = groupIntoFamilies(props.models as LLMModel[])

    if (!sortBy()) return families

    // Sort families by their best flavor's stats
    return [...families].sort((a, b) => {
      const aModel = getBestFlavor(a, effectivePlanTier(user()))
      const bModel = getBestFlavor(b, effectivePlanTier(user()))
      let aValue = 0
      let bValue = 0

      if (sortBy() === "speed") {
        aValue = aModel.speedLevel
        bValue = bModel.speedLevel
      } else if (sortBy() === "intelligence") {
        aValue = aModel.intelligenceLevel
        bValue = bModel.intelligenceLevel
      } else if (sortBy() === "cost") {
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
  })

  // Keep sorted models for list view fallback
  const sortedModels = createMemo(() => {
    if (!sortBy()) return props.models

    const sorted = [...props.models]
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

  const openSettingsAPIKeys = createOpenHandler(ModalId.settings, "api-keys")
  const redirectToAPIKeysTab = () => {
    openSettingsAPIKeys()
  }
  const accessTier = () => effectivePlanTier(user())
  const starredModelIdSet = createMemo(
    () => new Set(modelCuration.data?.starredModelIds ?? [])
  )

  const isModelStarred = (model: LLMModel) =>
    starredModelIdSet().has(model.openrouterName || model.name)

  const toggleStar = (model: LLMModel) => {
    const modelId = model.openrouterName || model.name
    if (isModelStarred(model)) {
      unstarModel.mutate(modelId)
      return
    }
    starModel.mutate(modelId)
  }

  const selectLLMModel = (model: LLMModel) => {
    track("model_preferences", {
      action: "select",
      context: model.name,
    })
    triggerHaptic(VibrationPatterns.Success)
    maybeWarnBeforeModelSelect(model, () =>
      modelPrefs.updatePreferences({ mainModel: model.name })
    )
  }

  const isModelSelected = (item: LLMModel | ImageModel) => {
    if (isLLMGroup()) {
      return item.name === modelPrefs.preferences?.mainModel
    }
    return false
  }

  const handleSort = (column: "speed" | "intelligence" | "cost") => {
    if (sortBy() === column) {
      setSortDirection(sortDirection() === "asc" ? "desc" : "asc")
    } else {
      setSortBy(column)
      setSortDirection("desc")
    }
  }

  const viewMode = () => props.viewMode ?? "grid"

  return (
    <Show when={modelPrefs.preferences} fallback={null}>
      <Show
        when={props.models.length > 0}
        fallback={
          <div class="flex flex-col justify-center items-center h-64 text-center gap-3">
            <div class="flex items-center justify-center h-12 w-12 rounded-full bg-muted">
              <SearchX class="h-6 w-6 text-muted-foreground opacity-60" />
            </div>
            <div>
              <p class="text-sm font-medium text-foreground">No models found</p>
              <p class="text-xs text-muted-foreground mt-1">
                Try adjusting your filters or search.
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={props.onResetFilters || (() => window.location.reload())}
            >
              Reset filters
            </Button>
          </div>
        }
      >
        <div class="w-full h-full flex flex-col">
          {/* Header with Sort Controls */}
          <div class="flex justify-between items-center px-6 py-4 sticky top-0 z-10 bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60">
            <h2 class="text-lg font-semibold tracking-tight">
              {sortBy() ? `Sorted by ${sortBy()}` : "Models"}
            </h2>

            <DropdownMenu>
              <DropdownMenuTrigger
                as={Button}
                variant="ghost"
                size="sm"
                class="h-8 gap-1"
              >
                <ArrowUpDown class="h-3.5 w-3.5" />
                <span class="hidden sm:inline">Sort by</span>
              </DropdownMenuTrigger>
              <DropdownMenuContent class="w-48">
                <DropdownMenuItem onSelect={() => handleSort("speed")}>
                  Speed
                  <Show when={sortBy() === "speed"}>
                    <Check class="ml-auto h-4 w-4" />
                  </Show>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => handleSort("intelligence")}>
                  Intelligence
                  <Show when={sortBy() === "intelligence"}>
                    <Check class="ml-auto h-4 w-4" />
                  </Show>
                </DropdownMenuItem>
                <Show when={isLLMGroup()}>
                  <DropdownMenuItem onSelect={() => handleSort("cost")}>
                    Cost
                    <Show when={sortBy() === "cost"}>
                      <Check class="ml-auto h-4 w-4" />
                    </Show>
                  </DropdownMenuItem>
                </Show>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          {/* Grid Content */}
          <div class="flex-1 overflow-y-auto px-6 pb-24">
            <Show
              when={viewMode() === "grid"}
              fallback={
                /* List View fallback — still shows individual models */
                <div class="flex flex-col pb-8">
                  <For each={sortedModels()}>
                    {(item) => (
                      <ModelRow
                        model={item}
                        isSelected={isModelSelected(item)}
                        isStarred={
                          isLLMGroup()
                            ? isModelStarred(item as LLMModel)
                            : false
                        }
                        isPending={
                          modelPrefs.isPending &&
                          modelPrefs.pendingModel === item.name
                        }
                        userTier={accessTier()}
                        allModels={
                          isLLMGroup() ? (sortedModels() as LLMModel[]) : []
                        }
                        onSelect={() => {
                          if (isModelSelected(item)) return
                          selectLLMModel(item as LLMModel)
                        }}
                        onToggleStar={
                          isLLMGroup()
                            ? () => toggleStar(item as LLMModel)
                            : undefined
                        }
                        onShowDetails={() => setSelectedModelDetails(item)}
                        redirectToSubscription={redirectToAPIKeysTab}
                      />
                    )}
                  </For>
                </div>
              }
            >
              {/* Family-based grid — fewer, richer cards */}
              <div class="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-3 xl:grid-cols-4 gap-4 pb-8">
                <For each={sortedFamilies()}>
                  {(family) => (
                    <FamilyCard
                      family={family}
                      currentModelName={modelPrefs.preferences?.mainModel}
                      userTier={accessTier()}
                      isPending={modelPrefs.isPending}
                      pendingModel={modelPrefs.pendingModel}
                      onSelectModel={(name) => {
                        if (name === modelPrefs.preferences?.mainModel) return
                        const model = family.flavors.find(
                          (f) => f.name === name
                        )
                        if (model && model.minimumTier > accessTier()) {
                          redirectToAPIKeysTab()
                          return
                        }
                        if (model) selectLLMModel(model)
                      }}
                      onSelectDefault={() => {
                        const tier = accessTier()
                        const best = getBestFlavor(family, tier)
                        if (best.minimumTier > tier) {
                          redirectToAPIKeysTab()
                          return
                        }
                        if (best.name === modelPrefs.preferences?.mainModel)
                          return
                        selectLLMModel(best)
                      }}
                      onInaccessibleSelect={() => {
                        track("model_preferences", {
                          action: "upgrade_prompt",
                          context: family.name,
                        })
                        triggerHaptic(VibrationPatterns.Warning)
                        redirectToAPIKeysTab()
                      }}
                      onShowDetails={(model) => {
                        track("model_preferences", {
                          action: "view_details",
                          context: model.name,
                        })
                        setSelectedModelDetails(model)
                      }}
                      isStarred={isModelStarred}
                      onToggleStar={toggleStar}
                    />
                  )}
                </For>
              </div>
            </Show>
          </div>

          <ModelDetails
            model={selectedModelDetails()}
            isOpen={!!selectedModelDetails()}
            onClose={() => setSelectedModelDetails(null)}
          />
        </div>
      </Show>
    </Show>
  )
}

/** @public - Used by ModelPreferencesModal */
export default ModelList

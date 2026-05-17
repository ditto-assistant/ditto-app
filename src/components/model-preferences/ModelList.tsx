import { ChevronDown, Loader2, SearchX } from "lucide-solid"
import { createMemo, createSignal, For, Show } from "solid-js"
import { ImageModel, LLMModel } from "@/api/services"
import { Button } from "@/components/ui/button"
import { ModalId, useModal } from "@/hooks/useModal"
import {
  useModelCuration,
  useStarModel,
  useUnstarModel,
} from "@/hooks/useModelCuration"
import { useModelDataPolicyWarning } from "@/hooks/useModelDataPolicyWarning"
import { useModelPreferences } from "@/hooks/useModelPreferences"
import { useUser } from "@/hooks/useUser"
import { useUserKeyStorage } from "@/hooks/useKeyStorage"
import { track } from "@/lib/analytics"
import { effectivePlanTier } from "@/lib/effective-plan-tier"
import { triggerHaptic, VibrationPatterns } from "@/lib/haptics"
import { getBestFlavor, groupIntoFamilies } from "@/lib/model-families"
import { requiresOpenRouterAPIKey } from "@/lib/openrouter-models"
import { FamilyCard } from "./FamilyCard"
import { ModelDetails } from "./ModelDetails"
import { ModelRow } from "./ModelRow"

interface ModelListProps {
  models: (LLMModel | ImageModel)[]
  activeTab: "main"
  groupedModels: Record<string, unknown>
  viewMode?: "grid" | "list"
  hasMore?: boolean
  isFetchingMore?: boolean
  onLoadMore?: () => void
  legacyModelsVisible?: boolean
  onShowLegacyModels?: () => void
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

  const user = () => (userQuery.isLoading ? undefined : userQuery.data)
  const openRouterKeyQuery = useUserKeyStorage("openrouter")
  const hasEnabledOpenRouterKey = () =>
    !!user()?.openRouterKey?.enabled ||
    (openRouterKeyQuery.isLoading
      ? []
      : (openRouterKeyQuery.data?.keys ?? [])
    ).some(
      (key) => key.provider === "openrouter" && key.configured && key.enabled
    )

  const isLLMGroup = () =>
    props.models.length > 0 && "costPerMillionInputTokens" in props.models[0]

  // Group models into families for the grid view
  const sortedFamilies = createMemo(() => {
    if (!isLLMGroup()) return []

    return groupIntoFamilies(props.models as LLMModel[])
  })

  // Keep sorted models for list view fallback
  const sortedModels = createMemo(() => {
    return props.models
  })

  const openSettingsAPIKeys = createOpenHandler(ModalId.settings, "general")
  const redirectToAPIKeysTab = () => {
    openSettingsAPIKeys()
  }
  const accessTier = () => effectivePlanTier(user())
  const flavorTierLimit = () =>
    hasEnabledOpenRouterKey() ? Number.MAX_SAFE_INTEGER : accessTier()
  const isLLMModelAccessible = (model: LLMModel) => {
    if (requiresOpenRouterAPIKey(model)) {
      return hasEnabledOpenRouterKey()
    }
    return hasEnabledOpenRouterKey() || model.minimumTier <= accessTier()
  }
  const starredModelIdSet = createMemo(
    () =>
      new Set(
        modelCuration.isLoading
          ? []
          : (modelCuration.data?.starredModelIds ?? [])
      )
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
          <div class="flex justify-between items-center px-6 py-4 sticky top-0 z-10 bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60">
            <h2 class="text-lg font-semibold tracking-tight">Models</h2>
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
                        openRouterBYOK={hasEnabledOpenRouterKey()}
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
                  <LoadMoreModelsButton
                    legacyModelsVisible={props.legacyModelsVisible}
                    onShowLegacyModels={props.onShowLegacyModels}
                    hasMore={props.hasMore}
                    isFetchingMore={props.isFetchingMore}
                    onLoadMore={props.onLoadMore}
                  />
                </div>
              }
            >
              {/* Family-based grid — fewer, richer cards */}
              <div class="pb-8">
                <div class="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                  <For each={sortedFamilies()}>
                    {(family) => (
                      <FamilyCard
                        family={family}
                        currentModelName={modelPrefs.preferences?.mainModel}
                        userTier={accessTier()}
                        openRouterBYOK={hasEnabledOpenRouterKey()}
                        isPending={modelPrefs.isPending}
                        pendingModel={modelPrefs.pendingModel}
                        onSelectModel={(name) => {
                          if (name === modelPrefs.preferences?.mainModel) return
                          const model = family.flavors.find(
                            (f) => f.name === name
                          )
                          if (model && !isLLMModelAccessible(model)) {
                            redirectToAPIKeysTab()
                            return
                          }
                          if (model) selectLLMModel(model)
                        }}
                        onSelectDefault={() => {
                          const tier = flavorTierLimit()
                          const accessibleFlavors =
                            family.flavors.filter(isLLMModelAccessible)
                          if (accessibleFlavors.length === 0) {
                            redirectToAPIKeysTab()
                            return
                          }
                          const best = getBestFlavor(
                            { ...family, flavors: accessibleFlavors },
                            tier
                          )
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
                <LoadMoreModelsButton
                  legacyModelsVisible={props.legacyModelsVisible}
                  onShowLegacyModels={props.onShowLegacyModels}
                  hasMore={props.hasMore}
                  isFetchingMore={props.isFetchingMore}
                  onLoadMore={props.onLoadMore}
                />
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

function LoadMoreModelsButton(props: {
  hasMore?: boolean
  isFetchingMore?: boolean
  onLoadMore?: () => void
  legacyModelsVisible?: boolean
  onShowLegacyModels?: () => void
}) {
  return (
    <div class="flex justify-center pt-6">
      <Show
        when={props.legacyModelsVisible}
        fallback={
          <Show
            when={props.hasMore}
            fallback={
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => props.onShowLegacyModels?.()}
                class="text-muted-foreground hover:text-foreground"
              >
                <ChevronDown class="h-4 w-4" />
                Show older models
              </Button>
            }
          >
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={props.isFetchingMore}
              onClick={() => props.onLoadMore?.()}
            >
              <Show
                when={props.isFetchingMore}
                fallback="Load more recent models"
              >
                <Loader2 class="h-4 w-4 animate-spin" />
                Loading
              </Show>
            </Button>
          </Show>
        }
      >
        <Show when={props.hasMore}>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={props.isFetchingMore}
            onClick={() => props.onLoadMore?.()}
          >
            <Show when={props.isFetchingMore} fallback="Load more older models">
              <Loader2 class="h-4 w-4 animate-spin" />
              Loading
            </Show>
          </Button>
        </Show>
      </Show>
    </div>
  )
}

/** @public - Used by ModelPreferencesModal */
export default ModelList

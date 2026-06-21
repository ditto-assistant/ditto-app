import { Loader2, SearchX } from "lucide-solid"
import { createMemo, createSignal, For, Show } from "solid-js"
import { ImageModel, LLMModel } from "@/api/services"
import { Button } from "@/components/ui/button"
import { VirtualizedList } from "@/components/ui/VirtualizedList"
import { requestSettings, setSettingsSurfaceTab } from "@/hooks/useHomeScreen"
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
import { isOpenRouterRoutedModel } from "@/lib/openrouter-models"
import { FamilyCard } from "./FamilyCard"
import { ModelDetails } from "./ModelDetails"
import { ModelRow } from "./ModelRow"

interface ModelListProps {
  models: (LLMModel | ImageModel)[]
  activeTab: "main"
  groupedModels: Record<string, unknown>
  viewMode?: "grid" | "list"
  isCatalogLoading?: boolean
  hasMore?: boolean
  isFetchingMore?: boolean
  onLoadMore?: () => void
  onResetFilters?: () => void
}

export const ModelList = (props: ModelListProps) => {
  const userQuery = useUser()
  const modelPrefs = useModelPreferences()
  const modelCuration = useModelCuration()
  const starModel = useStarModel()
  const unstarModel = useUnstarModel()
  const { maybeWarnBeforeModelSelect } = useModelDataPolicyWarning()
  const [selectedModelDetails, setSelectedModelDetails] = createSignal<
    LLMModel | ImageModel | null
  >(null)

  const user = () => (userQuery.isPending ? undefined : userQuery.data)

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

  const redirectToAPIKeysTab = () => {
    setSettingsSurfaceTab("usage")
    requestSettings()
  }
  const accessTier = () => effectivePlanTier(user())
  const isLLMModelAccessible = (model: LLMModel) => {
    if (isOpenRouterRoutedModel(model)) {
      return true
    }
    return model.minimumTier <= accessTier()
  }
  const starredModelIdSet = createMemo(
    () =>
      new Set(
        modelCuration.isLoading || modelCuration.isPending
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

  let scrollRef: HTMLDivElement | undefined
  // Track the scrollHeight at which we last asked for another page. The
  // handler only re-fires once content has actually grown — without this
  // guard, sitting at the bottom while a page streams in keeps tripping the
  // distance-from-bottom check (especially while the invisible catalog
  // query is paging in the background) and the list races through all
  // remaining pages.
  let lastTriggeredHeight = 0
  const handleScroll = (event?: Event) => {
    const el = (event?.currentTarget as HTMLDivElement | null) ?? scrollRef
    if (!el) return
    if (!props.hasMore || props.isFetchingMore) return
    if (el.scrollHeight <= lastTriggeredHeight) return
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
    if (distanceFromBottom < 240) {
      lastTriggeredHeight = el.scrollHeight
      props.onLoadMore?.()
    }
  }

  return (
    <Show when={modelPrefs.preferences} fallback={null}>
      <Show
        when={props.models.length > 0}
        fallback={
          <Show
            when={props.isCatalogLoading}
            fallback={
              <div class="flex flex-col justify-center items-center h-64 text-center gap-3">
                <div class="flex items-center justify-center h-12 w-12 rounded-full bg-muted">
                  <SearchX class="h-6 w-6 text-muted-foreground opacity-60" />
                </div>
                <div>
                  <p class="text-sm font-medium text-foreground">
                    No models found
                  </p>
                  <p class="text-xs text-muted-foreground mt-1">
                    Try adjusting your filters or search.
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={
                    props.onResetFilters || (() => window.location.reload())
                  }
                >
                  Reset filters
                </Button>
              </div>
            }
          >
            <div
              class="flex flex-col justify-center items-center h-64 text-center gap-3"
              role="status"
            >
              <Loader2 class="h-8 w-8 animate-spin text-muted-foreground" />
              <p class="text-sm text-muted-foreground">Loading models…</p>
            </div>
          </Show>
        }
      >
        <div class="w-full h-full flex flex-col">
          <div class="flex justify-between items-center px-6 py-4 sticky top-0 z-10 bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60">
            <h2 class="text-lg font-semibold tracking-tight">Models</h2>
          </div>

          {/* Grid Content */}
          <div
            ref={(el) => (scrollRef = el)}
            onScroll={handleScroll}
            class="flex-1 overflow-y-auto px-6 pb-24"
            data-scroll-reset-guard
          >
            <Show
              when={viewMode() === "grid"}
              fallback={
                /* List View with virtualization for optimized scrolling */
                <div class="flex flex-col pb-8 h-full">
                  <VirtualizedList
                    items={sortedModels()}
                    itemHeight={72}
                    overscan={10}
                    class="flex-1 overflow-y-auto"
                    data-scroll-reset-guard
                    onScroll={handleScroll}
                    renderItem={(item) => (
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
                  />
                  <ModelListFooter isFetchingMore={props.isFetchingMore} />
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
                          const accessibleFlavors =
                            family.flavors.filter(isLLMModelAccessible)
                          if (accessibleFlavors.length === 0) {
                            redirectToAPIKeysTab()
                            return
                          }
                          const best = getBestFlavor(
                            { ...family, flavors: accessibleFlavors },
                            accessTier()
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
                <ModelListFooter isFetchingMore={props.isFetchingMore} />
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

function ModelListFooter(props: { isFetchingMore?: boolean }) {
  return (
    <div class="flex justify-center items-center pt-6 min-h-12">
      <Show when={props.isFetchingMore}>
        <div
          class="flex items-center gap-2 text-sm text-muted-foreground"
          role="status"
          aria-live="polite"
        >
          <Loader2 class="h-4 w-4 animate-spin" />
          <span>Loading more models</span>
        </div>
      </Show>
    </div>
  )
}

/** @public - Used by ModelPreferencesModal */
export default ModelList

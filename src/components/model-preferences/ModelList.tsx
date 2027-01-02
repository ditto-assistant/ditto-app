import { CircleAlert, Loader2, SearchX } from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  deep,
  For,
  Show,
  snapshot,
} from "solid-js"
import { createStore, reconcile } from "solid-js"
import { toast } from "@/lib/toast"
import { MAX_FUSION_MODELS } from "@/api/fusion"
import { ImageModel, LLMModel } from "@/api/services"
import { DittoLoader } from "@/components/brand"
import { Button } from "@/components/ui/button"
import { createDeferredRows } from "@/components/ui/DeferredRows"
import { DEFAULT_MANUAL_REASONING } from "@/constants"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { openProviderKeys } from "@/lib/providerKeys"
import {
  useModelCuration,
  useStarModel,
  useUnstarModel,
} from "@/hooks/useModelCuration"
import { useModelDataPolicyWarning } from "@/hooks/useModelDataPolicyWarning"
import { useModelPreferences } from "@/hooks/useModelPreferences"
import { useUser } from "@/hooks/useUser"
import { msg, T, useT, Var } from "@/i18n"
import { track } from "@/lib/analytics"
import { autoLevelOf } from "@/lib/autoModel"
import { effectivePlanTier } from "@/lib/effective-plan-tier"
import { triggerHaptic, VibrationPatterns } from "@/lib/haptics"
import { groupIntoFamilies, type ModelFamily } from "@/lib/model-families"
import { normalizeReasoningEffortForModel } from "@/lib/model-reasoning"
import { isOpenRouterRoutedModel } from "@/lib/openrouter-models"
import { FamilyCard } from "./FamilyCard"
import { isExpensiveModel, ModelFamilyRow } from "./ModelFamilyRow"
import { ModelDetails } from "./ModelDetails"

interface ModelListProps {
  workspaceMissing?: boolean
  billingError?: boolean
  billingReady?: boolean
  canWrite: boolean
  billingKGID?: string
  models: (LLMModel | ImageModel)[]
  activeTab: "main"
  groupedModels: Record<string, unknown>
  viewMode?: "grid" | "list"
  isCatalogLoading?: boolean
  hasMore?: boolean
  isFetchingMore?: boolean
  onLoadMore?: () => void
  /** Catalog/filter/search identity; result refetches must keep this stable. */
  paginationKey?: string
  fusionEnabled: boolean
  isInFusion: (model: LLMModel) => boolean
  onToggleFusionModel: (model: LLMModel) => boolean | undefined
  onResetFilters?: () => void
  onToggleCompare?: (model: LLMModel) => void
  isCompared?: (model: LLMModel) => boolean
  comparisonFull?: boolean
}

// Solid's <For> keys object rows by reference. Catalog responses allocate fresh
// family objects, so keep a store keyed by the durable provider/family pair.
// `reconcile` updates metadata through the same proxy instead of replacing the
// row/card owner that may currently hold a menu or focus.
const modelFamilyKey = (family: ModelFamily) =>
  `${family.provider}\u0000${family.name}`

export const ModelList = (props: ModelListProps) => {
  const t = useT()
  const userQuery = useUser()
  const modelPrefs = useModelPreferences(() => props.billingKGID)
  const modelCuration = useModelCuration()
  const starModel = useStarModel()
  const unstarModel = useUnstarModel()
  const { maybeWarnBeforeModelSelect } = useModelDataPolicyWarning()
  const { showConfirmationDialog } = useConfirmationDialog()
  const [selectedModelDetailsId, setSelectedModelDetailsId] = createSignal<
    string | null
  >(null)
  const [justSelected, setJustSelected] = createSignal<string | null>(null)
  const [detailReturnFocusTo, setDetailReturnFocusTo] =
    createSignal<HTMLElement | null>(null)

  const user = () => (userQuery.isPending ? undefined : userQuery.data)

  const isLLMGroup = () =>
    props.models.length > 0 && "costPerMillionInputTokens" in props.models[0]

  const [familyRecords, setFamilyRecords] = createStore<
    Record<string, ModelFamily>
  >({})
  const [familyKeys, setFamilyKeys] = createSignal<string[]>([])
  createEffect(
    () => (isLLMGroup() ? groupIntoFamilies(props.models as LLMModel[]) : []),
    (families) => {
      setFamilyKeys(families.map(modelFamilyKey))
      setFamilyRecords((records) => {
        reconcile(
          Object.fromEntries(
            families.map((family) => [modelFamilyKey(family), family] as const)
          ),
          "name"
        )(records)
      })
    }
  )
  const sortedFamilies = createMemo(() =>
    familyKeys()
      .map((key) => familyRecords[key])
      .filter((family): family is ModelFamily => !!family)
  )

  const modelById = createMemo(() => {
    const byId = new Map<string, LLMModel | ImageModel>()
    for (const model of props.models) {
      byId.set(model.name, model)
      if ("openrouterName" in model && model.openrouterName)
        byId.set(model.openrouterName, model)
    }
    return byId
  })

  // Keep an open dialog through a temporary empty loading result. Its durable
  // id still selects fresh metadata as soon as the catalog recovers.
  const [selectedModelDetailsSnapshot, setSelectedModelDetailsSnapshot] =
    createSignal<LLMModel | ImageModel | null>(null)
  createEffect(
    () => {
      const selectedId = selectedModelDetailsId()
      const current = selectedId ? modelById().get(selectedId) : undefined
      return {
        selectedId,
        current: current ? snapshot(deep(current)) : undefined,
        loading: props.isCatalogLoading,
      }
    },
    ({ selectedId, current, loading }) => {
      if (!selectedId) {
        setSelectedModelDetailsSnapshot(null)
        return
      }
      if (current) setSelectedModelDetailsSnapshot(current)
      else if (!loading) setSelectedModelDetailsSnapshot(null)
    }
  )
  const selectedModelDetails = selectedModelDetailsSnapshot

  const recommendedModelName = createMemo(() => {
    if (modelCuration.isPending) return undefined
    const picks = [...(modelCuration.data?.dittoPicks ?? [])].sort(
      (a, b) => a.rank - b.rank
    )
    for (const pick of picks) {
      const model = modelById().get(pick.modelId)
      if (model) return model.name
    }
    return undefined
  })

  const redirectToAPIKeysTab = () => openProviderKeys()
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
        modelCuration.isPending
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
    if (!props.canWrite) return
    maybeWarnBeforeModelSelect(model, () => {
      if (!props.canWrite) return
      track("model_preferences", {
        action: "select",
        context: model.name,
      })
      triggerHaptic(VibrationPatterns.Success)
      modelPrefs.updatePreferences({
        mainModel: model.name,
        reasoningEffort: normalizeReasoningEffortForModel(
          model,
          !modelPrefs.preferences ||
            autoLevelOf(modelPrefs.preferences.mainModel)
            ? DEFAULT_MANUAL_REASONING
            : (modelPrefs.preferences?.reasoningEffort ?? "")
        ),
      })
      setJustSelected(model.name)
      setTimeout(() => setJustSelected(null), 600)
    })
  }

  const confirmExpensiveModel = (model: LLMModel, onConfirm: () => void) => {
    showConfirmationDialog({
      title: t(msg("Expensive model")),
      content: () => (
        <div class="space-y-3">
          <div class="flex items-center gap-2 text-[var(--app-ink)]">
            <CircleAlert class="h-5 w-5 shrink-0 text-[var(--app-muted)]" />
            <span class="font-semibold">
              <T>
                <Var>{model.displayName}</Var> is extremely expensive
              </T>
            </span>
          </div>
          <div class="space-y-1 text-sm text-[var(--app-muted)]">
            <div>
              <T>
                Input: $<Var>{model.costPerMillionInputTokens.toFixed(2)}</Var>{" "}
                / million tokens
              </T>
            </div>
            <div>
              <T>
                Output: $
                <Var>{model.costPerMillionOutputTokens.toFixed(2)}</Var> /
                million tokens
              </T>
            </div>
          </div>
        </div>
      ),
      confirmLabel: t(msg("Switch anyway")),
      cancelLabel: t(msg("Cancel")),
      variant: "destructive",
      onConfirm,
    })
  }

  const requestLLMModelSelection = (model: LLMModel) => {
    if (isExpensiveModel(model)) {
      confirmExpensiveModel(model, () => selectLLMModel(model))
      return
    }
    selectLLMModel(model)
  }

  const toggleFusionModel = (model: LLMModel) => {
    if (!props.canWrite) return
    const applied = props.onToggleFusionModel(model)
    if (applied === false) {
      toast.error(
        t(msg("You can fuse up to {{max}} models"), { max: MAX_FUSION_MODELS })
      )
    } else if (applied) triggerHaptic(VibrationPatterns.Success)
  }

  const viewMode = () => props.viewMode ?? "grid"

  let scrollRef: HTMLDivElement | undefined
  const DeferredRow = createDeferredRows({
    scroller: () => scrollRef,
    rowHeight: 85,
  })
  // Track the scrollHeight at which we last asked for another page. The
  // handler only re-fires once content has actually grown — without this
  // guard, sitting at the bottom while a page streams in keeps tripping the
  // distance-from-bottom check (especially while the invisible catalog
  // query is paging in the background) and the list races through all
  // remaining pages.
  let lastTriggeredHeight = 0
  createEffect(
    () => props.paginationKey,
    () => {
      lastTriggeredHeight = 0
    }
  )
  const handleScroll = (event?: Event) => {
    const el = (event?.currentTarget as HTMLDivElement | null) ?? scrollRef
    if (!el) return
    if (!props.hasMore || props.isFetchingMore || props.isCatalogLoading) return
    if (el.scrollHeight <= lastTriggeredHeight) return
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
    if (distanceFromBottom < 240) {
      lastTriggeredHeight = el.scrollHeight
      props.onLoadMore?.()
    }
  }

  return (
    <Show
      when={props.billingReady !== false && modelPrefs.preferences}
      fallback={
        props.billingReady === false ? (
          <p class="p-4 text-sm text-muted-foreground" role="status">
            <Show
              when={props.workspaceMissing}
              fallback={
                <Show
                  when={props.billingError}
                  fallback={<T>Checking model access…</T>}
                >
                  <T>Could not check model access. Please try again.</T>
                </Show>
              }
            >
              <T>This workspace is unavailable. Choose another workspace.</T>
            </Show>
          </p>
        ) : null
      }
    >
      <div class="flex h-full min-h-0 w-full flex-col">
        {/* Keep the nested scroller mounted while a cold catalog resets. */}
        <div
          ref={(el) => (scrollRef = el)}
          onScroll={handleScroll}
          class="min-h-0 flex-1 overflow-y-auto px-4 py-3 min-[701px]:px-8"
          data-model-list-scroll="true"
          data-scroll-reset-guard
          data-scroll-reset-key="model-list"
          style={{ "-webkit-overflow-scrolling": "touch" }}
        >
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
                        {props.hasMore ? (
                          <T>No matching models loaded yet</T>
                        ) : (
                          <T>No models found</T>
                        )}
                      </p>
                      <p class="text-xs text-muted-foreground mt-1">
                        {props.hasMore ? (
                          <T>More may be available on later pages.</T>
                        ) : (
                          <T>Try adjusting your filters or search.</T>
                        )}
                      </p>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        if (props.hasMore) props.onLoadMore?.()
                        else if (props.onResetFilters) props.onResetFilters()
                        else window.location.reload()
                      }}
                    >
                      {props.hasMore ? (
                        <T>Load more models</T>
                      ) : (
                        <T>Reset filters</T>
                      )}
                    </Button>
                  </div>
                }
              >
                <div
                  class="flex flex-col justify-center items-center h-64 text-center gap-3"
                  role="status"
                >
                  <DittoLoader
                    size={48}
                    label={t(msg("Loading models…"))}
                    delayedLabel
                  />
                </div>
              </Show>
            }
          >
            <Show
              when={viewMode() === "grid"}
              fallback={
                <div class="flex min-h-full flex-col gap-1 pb-4">
                  <For each={sortedFamilies()}>
                    {(family, index) => (
                      <DeferredRow index={index()}>
                        <ModelFamilyRow
                          family={family}
                          currentModelName={modelPrefs.preferences?.mainModel}
                          recommendedModelName={recommendedModelName()}
                          recommendationLabel={
                            modelCuration.isPending
                              ? undefined
                              : modelCuration.data?.dittoPicks.find((pick) =>
                                  family.flavors.some(
                                    (model) =>
                                      (model.openrouterName || model.name) ===
                                      pick.modelId
                                  )
                                )?.label
                          }
                          userTier={accessTier()}
                          disabled={!props.canWrite}
                          isModelAccessible={isLLMModelAccessible}
                          isPending={modelPrefs.isPending}
                          pendingModel={modelPrefs.pendingModel}
                          justSelected={justSelected()}
                          fusionEnabled={props.fusionEnabled}
                          isInFusion={props.isInFusion}
                          reasoningEffort={
                            modelPrefs.preferences?.reasoningEffort ?? ""
                          }
                          isStarred={isModelStarred}
                          onToggleStar={toggleStar}
                          onToggleCompare={props.onToggleCompare}
                          isCompared={props.isCompared}
                          comparisonFull={props.comparisonFull}
                          onReasoningChange={(effort) => {
                            if (!props.canWrite) return
                            modelPrefs.updatePreferences({
                              reasoningEffort: effort as any,
                            })
                          }}
                          onSelectPill={(name) => {
                            const model = family.flavors.find(
                              (flavor) => flavor.name === name
                            )
                            if (!model) return
                            if (!isLLMModelAccessible(model)) {
                              redirectToAPIKeysTab()
                              return
                            }
                            if (props.fusionEnabled) {
                              toggleFusionModel(model)
                              return
                            }
                            if (
                              model.name === modelPrefs.preferences?.mainModel
                            )
                              return
                            requestLLMModelSelection(model)
                          }}
                          onLongPress={(model, target) => {
                            setDetailReturnFocusTo(target)
                            setSelectedModelDetailsId(
                              model.openrouterName || model.name
                            )
                          }}
                          onShowDetails={(model, target) => {
                            setDetailReturnFocusTo(target)
                            track("model_preferences", {
                              action: "view_details",
                              context: model.name,
                            })
                            setSelectedModelDetailsId(
                              model.openrouterName || model.name
                            )
                          }}
                        />
                      </DeferredRow>
                    )}
                  </For>
                  <ModelListFooter isFetchingMore={props.isFetchingMore} />
                </div>
              }
            >
              {/* Family-based grid — fewer, richer cards */}
              <div class="pb-8">
                <div class="grid grid-cols-[repeat(auto-fit,minmax(min(100%,300px),1fr))] gap-4">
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
                          if (model) requestLLMModelSelection(model)
                        }}
                        onInaccessibleSelect={() => {
                          track("model_preferences", {
                            action: "upgrade_prompt",
                            context: family.name,
                          })
                          triggerHaptic(VibrationPatterns.Warning)
                          redirectToAPIKeysTab()
                        }}
                        onShowDetails={(model, target) => {
                          setDetailReturnFocusTo(target ?? null)
                          track("model_preferences", {
                            action: "view_details",
                            context: model.name,
                          })
                          setSelectedModelDetailsId(
                            model.openrouterName || model.name
                          )
                        }}
                        isStarred={isModelStarred}
                        onToggleStar={toggleStar}
                        onToggleCompare={props.onToggleCompare}
                        isCompared={props.isCompared}
                        comparisonFull={props.comparisonFull}
                      />
                    )}
                  </For>
                </div>
                <ModelListFooter isFetchingMore={props.isFetchingMore} />
              </div>
            </Show>
          </Show>
        </div>

        <ModelDetails
          model={selectedModelDetails()}
          isOpen={!!selectedModelDetails()}
          onClose={() => setSelectedModelDetailsId(null)}
          returnFocusTo={detailReturnFocusTo()}
          fusionEnabled={props.fusionEnabled}
        />
      </div>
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
          <span>
            <T>Loading more models</T>
          </span>
        </div>
      </Show>
    </div>
  )
}

/** @public - Used by ModelPreferencesModal */
export default ModelList

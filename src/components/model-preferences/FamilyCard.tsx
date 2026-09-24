import { Component, createSignal } from "solid-js"
import { LLMModel } from "@/api/services"
import { ModelDetailSheet } from "@/components/model-preferences/ModelDetailSheet"
import { ModelFamilyRow } from "@/components/model-preferences/ModelFamilyRow"
import { msg, useT } from "@/i18n"
import {
  getBestFlavor,
  ModelFamily,
  modelFamilyFlavorMatches,
} from "@/lib/model-families"
import { isOpenRouterRoutedModel } from "@/lib/openrouter-models"

interface FamilyCardProps {
  family: ModelFamily
  currentModelName: string | undefined
  userTier: number
  isPending: boolean
  pendingModel: string | undefined
  onSelectModel: (name: string) => void
  onInaccessibleSelect: () => void
  onShowDetails: (model: LLMModel, returnFocusTo?: HTMLElement | null) => void
  onToggleCompare?: (model: LLMModel) => void
  isCompared?: (model: LLMModel) => boolean
  comparisonFull?: boolean
  isStarred?: (model: LLMModel) => boolean
  onToggleStar?: (model: LLMModel) => void
}

/** The secondary model gallery shares the directory's identity and controls. */
export const FamilyCard: Component<FamilyCardProps> = (props) => {
  const t = useT()
  const [isSheetOpen, setIsSheetOpen] = createSignal(false)
  const [returnFocusTo, setReturnFocusTo] = createSignal<HTMLElement | null>(
    null
  )
  const activeFlavor = () =>
    props.family.flavors.find((flavor) =>
      modelFamilyFlavorMatches(props.family, flavor, props.currentModelName)
    )
  // Retain the gallery's established default choice rather than adopting the
  // directory's affordability preference as a side effect of visual reuse.
  const displayModel = () =>
    activeFlavor() || getBestFlavor(props.family, props.userTier)
  const isFlavorAccessible = (flavor: LLMModel) =>
    isOpenRouterRoutedModel(flavor) || flavor.minimumTier <= props.userTier
  const selectFlavor = (name: string) => {
    const flavor = props.family.flavors.find(
      (candidate) => candidate.name === name
    )
    if (!flavor) return
    if (isFlavorAccessible(flavor)) props.onSelectModel(name)
    else props.onInaccessibleSelect()
  }

  return (
    <>
      <div class="model-card">
        <ModelFamilyRow
          family={props.family}
          presentation="card"
          currentModelName={props.currentModelName}
          recommendedModelName={undefined}
          displayModelOverride={displayModel()}
          userTier={props.userTier}
          isModelAccessible={isFlavorAccessible}
          isPending={props.isPending}
          pendingModel={props.pendingModel}
          justSelected={null}
          fusionEnabled={false}
          isInFusion={() => false}
          reasoningEffort=""
          showReasoningControls={false}
          inaccessibleHint={t(msg("API key"))}
          isStarred={(model) => props.isStarred?.(model) ?? false}
          onToggleStar={(model) => props.onToggleStar?.(model)}
          onToggleCompare={props.onToggleCompare}
          isCompared={props.isCompared}
          comparisonFull={props.comparisonFull}
          onReasoningChange={() => undefined}
          onSelectPill={selectFlavor}
          onShowDetails={props.onShowDetails}
          onLongPress={(_model, target) => {
            setReturnFocusTo(target)
            setIsSheetOpen(true)
          }}
        />
      </div>
      <ModelDetailSheet
        model={displayModel()}
        isOpen={isSheetOpen()}
        onClose={() => setIsSheetOpen(false)}
        onViewDetails={() =>
          props.onShowDetails(displayModel(), returnFocusTo())
        }
        returnFocusTo={returnFocusTo()}
      />
    </>
  )
}

import { CircleAlert } from "lucide-solid"
import { LLMModel } from "@/api/services"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import {
  useSaveUserAcknowledgement,
  useUserAcknowledgements,
} from "@/hooks/useModelCuration"

export function modelDataPolicyAcknowledgementKey(model: LLMModel) {
  return `model-data-policy:${model.openrouterName || model.name}`
}

export function shouldWarnForModelDataPolicy(model: LLMModel) {
  const isOpenRouterCatalog = model.catalogProvider
    ? model.catalogProvider === "openrouter"
    : model.characterClass === "openrouter" || !!model.openrouterName
  return isOpenRouterCatalog && model.zeroDataRetentionSupported === false
}

export function useModelDataPolicyWarning() {
  const acknowledgements = useUserAcknowledgements()
  const saveAcknowledgement = useSaveUserAcknowledgement()
  const { showConfirmationDialog } = useConfirmationDialog()

  const hasAcknowledgement = (model: LLMModel) => {
    const key = modelDataPolicyAcknowledgementKey(model)
    if (acknowledgements.isLoading || acknowledgements.isPending) return false
    return (acknowledgements.data?.acknowledgements ?? []).some(
      (item) => item.acknowledgementKey === key
    )
  }

  const maybeWarnBeforeModelSelect = (
    model: LLMModel,
    onConfirm: () => void
  ) => {
    if (!shouldWarnForModelDataPolicy(model) || hasAcknowledgement(model)) {
      onConfirm()
      return
    }

    let dontShowAgain = false
    const acknowledgementKey = modelDataPolicyAcknowledgementKey(model)

    showConfirmationDialog({
      title: "Model Data Policy",
      content: (
        <div class="space-y-3">
          <div class="flex items-start gap-2 text-amber-600 dark:text-amber-400">
            <CircleAlert class="mt-0.5 h-5 w-5 shrink-0" />
            <div class="space-y-1">
              <p class="text-sm font-medium text-foreground">
                {model.displayName} is not marked Zero Data Retention.
              </p>
              <p class="text-sm text-muted-foreground">
                Its provider may retain prompts, review them, or use them for
                model training according to its own data policy. Use it only for
                content you are comfortable sharing with that provider.
              </p>
            </div>
          </div>
          <label class="flex items-center gap-2 text-sm text-muted-foreground">
            <input
              type="checkbox"
              class="h-4 w-4 rounded border-border"
              onChange={(event) => {
                dontShowAgain = event.currentTarget.checked
              }}
            />
            Do not show this again for this model
          </label>
        </div>
      ),
      confirmLabel: "Use Model",
      cancelLabel: "Cancel",
      onConfirm: () => {
        if (dontShowAgain) {
          saveAcknowledgement.mutate({
            acknowledgementKey,
            metadata: {
              modelId: model.name,
              openrouterName: model.openrouterName,
              provider: model.provider,
            },
          })
        }
        onConfirm()
      },
    })
  }

  return {
    maybeWarnBeforeModelSelect,
  }
}

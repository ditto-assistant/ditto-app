import { CircleAlert } from "lucide-solid"
import { LLMModel } from "@/api/services"
import { routedWithDittoPrivacy } from "@/components/model-preferences/modelDataPolicy"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import {
  useSaveUserAcknowledgement,
  useUserAcknowledgements,
} from "@/hooks/useModelCuration"

export function modelDataPolicyAcknowledgementKey(model: LLMModel) {
  return `model-data-policy:${model.openrouterName || model.name}`
}

/**
 * The warning's explanation. Ditto's no-training routing (DITTO-2772) covers
 * only models it sends itself; a provider picked by prefix keeps its own
 * terms, so it keeps the original caution.
 */
export function dataPolicyWarningDetail(model: LLMModel) {
  return routedWithDittoPrivacy(model)
    ? "Ditto sends it only to providers that don't train on your prompts, but they may keep prompts for a limited time, for example to monitor abuse. With your own or your organization's OpenRouter key, that account's privacy settings apply to the answer. Other features may still use Ditto's providers."
    : "Its provider may retain prompts, review them, or use them for model training according to its own data policy. Use it only for content you are comfortable sharing with that provider."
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
      drawerPriority: true,
      title: "Model Data Policy",
      content: () => (
        <div class="space-y-3">
          <div class="flex items-start gap-2 text-[var(--app-ink)]">
            <CircleAlert class="mt-0.5 h-5 w-5 shrink-0 text-[var(--app-muted)]" />
            <div class="space-y-1">
              <p class="text-sm font-medium text-[var(--app-ink)]">
                {model.displayName} is not marked Zero Data Retention.
              </p>
              <p class="text-sm text-[var(--app-muted)]">
                {dataPolicyWarningDetail(model)}
              </p>
            </div>
          </div>
          <label class="flex items-center gap-2 text-sm text-[var(--app-muted)]">
            <input
              type="checkbox"
              class="h-4 w-4 rounded border-[var(--app-line)]"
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

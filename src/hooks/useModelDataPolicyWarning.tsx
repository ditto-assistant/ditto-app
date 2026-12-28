import { CircleAlert } from "lucide-solid"
import { LLMModel } from "@/api/services"
import { routedWithDittoPrivacy } from "@/components/model-preferences/modelDataPolicy"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import {
  useAcknowledgementCheck,
  useSaveUserAcknowledgement,
} from "@/hooks/useModelCuration"
import { msg, useT } from "@/i18n"

export function modelDataPolicyAcknowledgementKey(model: LLMModel) {
  return `model-data-policy:${model.openrouterName || model.name}`
}

/**
 * The warning's explanation, for `t()`. Ditto's no-training routing (DITTO-2772) covers
 * only models it sends itself; a provider picked by prefix keeps its own
 * terms, so it keeps the original caution.
 */
export function dataPolicyWarningDetail(model: LLMModel) {
  return routedWithDittoPrivacy(model)
    ? msg(
        "Ditto sends it only to providers that don't train on your prompts, but they may keep prompts for a limited time, for example to monitor abuse. With your own or your organization's OpenRouter key, that account's privacy settings apply to the answer. Other features may still use Ditto's providers."
      )
    : msg(
        "Its provider may retain prompts, review them, or use them for model training according to its own data policy. Use it only for content you are comfortable sharing with that provider."
      )
}

export function shouldWarnForModelDataPolicy(model: LLMModel) {
  const isOpenRouterCatalog = model.catalogProvider
    ? model.catalogProvider === "openrouter"
    : model.characterClass === "openrouter" || !!model.openrouterName
  return isOpenRouterCatalog && model.zeroDataRetentionSupported === false
}

export function useModelDataPolicyWarning() {
  const t = useT()
  const acknowledged = useAcknowledgementCheck()
  const saveAcknowledgement = useSaveUserAcknowledgement()
  const { showConfirmationDialog } = useConfirmationDialog()

  const maybeWarnBeforeModelSelect = (
    model: LLMModel,
    onConfirm: () => void
  ) => {
    const acknowledgementKey = modelDataPolicyAcknowledgementKey(model)
    // Asked only when it's known that there is no answer. While the answers load, or
    // when that failed, someone may have answered already. Nothing is saved then, so
    // the question still comes the next time.
    if (
      !shouldWarnForModelDataPolicy(model) ||
      acknowledged(acknowledgementKey) !== false
    ) {
      onConfirm()
      return
    }

    showConfirmationDialog({
      drawerPriority: true,
      title: t(msg("Model Data Policy")),
      content: () => (
        <div class="space-y-3">
          <div class="flex items-start gap-2 text-[var(--app-ink)]">
            <CircleAlert class="mt-0.5 h-5 w-5 shrink-0 text-[var(--app-muted)]" />
            <div class="space-y-1">
              <p class="text-sm font-medium text-[var(--app-ink)]">
                {t(msg("{{model}} is not marked Zero Data Retention."), {
                  model: model.displayName,
                })}
              </p>
              <p class="text-sm text-[var(--app-muted)]">
                {t(dataPolicyWarningDetail(model))}
              </p>
            </div>
          </div>
        </div>
      ),
      confirmLabel: t(msg("Use Model")),
      cancelLabel: t(msg("Cancel")),
      onConfirm: () => {
        // Asked once per model: choosing it is the answer. It doesn't wait for the
        // save; if that fails, the question comes again.
        void saveAcknowledgement({
          acknowledgementKey,
          metadata: {
            modelId: model.name,
            openrouterName: model.openrouterName,
            provider: model.provider,
          },
        }).catch(() => {})
        onConfirm()
      },
    })
  }

  return {
    maybeWarnBeforeModelSelect,
  }
}

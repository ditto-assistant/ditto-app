import type { LLMModel } from "@/api/services"
import {
  mayKeepPrompts,
  routedWithDittoPrivacy,
} from "@/components/model-preferences/modelDataPolicy"
import { useAuth } from "@/hooks/useAuth"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useAcknowledgements } from "@/hooks/useModelCuration"
import { msg, useT } from "@/i18n"

/** Earlier answers are stored under this key, so it must not change. */
export function modelDataPolicyAcknowledgementKey(model: LLMModel) {
  return `model-data-policy:${model.openrouterName || model.name}`
}

/**
 * Who may keep prompts and what for, for `t()`. Ditto rules out training only for
 * models it routes itself. A provider picked by prefix has its own terms, which may
 * allow more.
 */
export function promptKeepingNote(model: LLMModel) {
  return routedWithDittoPrivacy(model)
    ? msg(
        "The company that runs this model may keep your prompts to check for abuse, but not to train on them."
      )
    : msg(
        "The company that runs this model may keep and use your prompts under its own terms."
      )
}

/**
 * Asks once per model whether its provider may keep prompts, before the model is
 * chosen. Every place where a person picks a model goes through this.
 */
export function useModelDataPolicyWarning() {
  const t = useT()
  const { user } = useAuth()
  const { answered, save } = useAcknowledgements()
  const { showConfirmationDialog } = useConfirmationDialog()

  /** `inUse`: the model is the one already chosen here, so there is nothing to ask. */
  const maybeWarnBeforeModelSelect = (
    model: LLMModel,
    onConfirm: () => void,
    { inUse = false }: { inUse?: boolean } = {}
  ) => {
    // The account at the moment of the click, also if another one signs in meanwhile.
    const actor = user()
    if (!actor || inUse || !mayKeepPrompts(model)) {
      onConfirm()
      return
    }

    // Copied now: the row can be gone when the question is answered.
    const acknowledgementKey = modelDataPolicyAcknowledgementKey(model)
    const metadata = {
      modelId: model.name,
      openrouterName: model.openrouterName,
      provider: model.provider,
    }
    // Nothing waits for the save, and a failed one is tried again with the next pick.
    const remember = () =>
      void save(actor, { acknowledgementKey, metadata }).catch(() => {})

    // Asked only when it's known that there is no answer. While the answers load, or
    // when that failed, someone may have answered already. Nothing is saved then, so
    // the question still comes the next time.
    const answer = answered(actor, acknowledgementKey)
    if (answer !== false) {
      if (answer === "unsaved") remember()
      onConfirm()
      return
    }

    showConfirmationDialog({
      drawerPriority: true,
      title: t(msg("Allow {{name}}?"), { name: model.displayName }),
      content: t(promptKeepingNote(model)),
      confirmLabel: t(msg("Allow")),
      cancelLabel: t(msg("Cancel")),
      onConfirm: () => {
        // The question was for the account that clicked.
        if (user()?.uid !== actor.uid) return
        remember()
        onConfirm()
      },
    })
  }

  return {
    maybeWarnBeforeModelSelect,
  }
}

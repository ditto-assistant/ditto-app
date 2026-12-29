import { type QueryClient, useQueryClient } from "@tanstack/solid-query"
import type { KeyStorageListResponse } from "@/api/keyStorage"
import type { LLMModel } from "@/api/services"
import {
  mayKeepPrompts,
  noTrainingOnDittoKey,
  ownKeyServes,
} from "@/components/model-preferences/modelDataPolicy"
import { useAuth } from "@/hooks/useAuth"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useUserKeyStorage } from "@/hooks/useKeyStorage"
import { useAcknowledgements } from "@/hooks/useModelCuration"
import { msg, useT } from "@/i18n"

/** Earlier answers are stored under this key, so it must not change. */
export function modelDataPolicyAcknowledgementKey(model: LLMModel) {
  return `model-data-policy:${model.openrouterName || model.name}`
}

/**
 * Who may keep prompts and what for, for `t()`. "Not to train" is said only when it is
 * certain that Ditto's key answers through OpenRouter. Everything else is under the
 * company's own terms.
 */
export function promptKeepingNote(model: LLMModel, dittoKeyAnswers: boolean) {
  return dittoKeyAnswers && noTrainingOnDittoKey(model)
    ? msg(
        "The company that runs this model may keep your prompts to check for abuse, but not to train on them."
      )
    : msg(
        "The company that runs this model may keep and use your prompts under its own terms."
      )
}

/** Clients with a question open or waiting. A second tap doesn't add another one. */
const asking = new WeakSet<QueryClient>()

/**
 * Asks once per model whether its provider may keep prompts, before the model is
 * chosen. Every place where a person picks a model goes through this.
 */
export function useModelDataPolicyWarning() {
  const t = useT()
  const { user } = useAuth()
  const { answered, save } = useAcknowledgements()
  const { requestConfirmation } = useConfirmationDialog()
  const queryClient = useQueryClient()
  useUserKeyStorage()

  /**
   * The account's keys, or `undefined` while they aren't known: not loaded, or changed
   * and not loaded again yet. Read from the cache, as in `useAcknowledgements`.
   */
  const savedKeys = (uid: string) => {
    const state = queryClient.getQueryState<KeyStorageListResponse>([
      "keyStorage",
      uid,
    ])
    return state?.isInvalidated ? undefined : state?.data?.keys
  }

  /** `inUse`: the model is the one already chosen here, so there is nothing to ask. */
  const maybeWarnBeforeModelSelect = (
    model: LLMModel,
    onConfirm: () => void,
    { inUse = false }: { inUse?: boolean } = {}
  ) => {
    // The account at the moment of the click, also if another one signs in meanwhile.
    const actor = user()
    const keys = actor && savedKeys(actor.uid)
    if (
      !actor ||
      inUse ||
      !mayKeepPrompts(model) ||
      // On their own key the person's agreement with that company applies.
      (keys && ownKeyServes(model, keys))
    ) {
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

    if (asking.has(queryClient)) return
    asking.add(queryClient)
    void requestConfirmation({
      drawerPriority: true,
      title: t(msg("Allow {{name}}?"), { name: model.displayName }),
      content: t(promptKeepingNote(model, !!keys)),
      confirmLabel: t(msg("Allow")),
      cancelLabel: t(msg("Cancel")),
      // It may have waited behind another dialog.
      alreadyConfirmed: () => !!answered(actor, acknowledgementKey),
    })
      .finally(() => asking.delete(queryClient))
      .then((allowed) => {
        // The question was for the account that clicked.
        if (!allowed || user()?.uid !== actor.uid) return
        if (answered(actor, acknowledgementKey) !== true) remember()
        onConfirm()
      })
  }

  return {
    maybeWarnBeforeModelSelect,
  }
}

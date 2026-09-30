import { type Accessor, createSignal, onCleanup } from "solid-js"
import { synthesizeRecipeFromThread } from "@/api/recipes"
import { synthesisToWorkflowDraft } from "@/components/workflows/workflowDraft"
import { openWorkflowTarget } from "@/components/workflows/workflowNavigation"
import { useAuth } from "@/hooks/useAuth"
import { msg, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import type { SaveAsWorkflowSource } from "@/lib/workflowSuggestions"

export type { SaveAsWorkflowSource } from "@/lib/workflowSuggestions"

export interface SaveAsWorkflow {
  /** A draft is being compiled. */
  working: Accessor<boolean>
  /**
   * Compile the turn into a workflow draft and open the Workflows editor on
   * it, unsaved. Resolves true once the editor has the draft; false when
   * nothing opened (failure already shown, signed out, or already working).
   */
  save: (source: SaveAsWorkflowSource) => Promise<boolean>
}

/**
 * "Save as workflow": Ditto compiles what it just did in this chat into a
 * workflow draft and opens the Workflows editor on it, the same way "Describe
 * it" fills the editor. Nothing is created until the person presses Create
 * there. Shared by the Details-row button and the end-of-turn suggestion.
 */
export function useSaveAsWorkflow(): SaveAsWorkflow {
  const t = useT()
  const { user } = useAuth()
  const [working, setWorking] = createSignal(false)
  let disposed = false
  onCleanup(() => {
    disposed = true
  })

  const operation = () => t(msg("Couldn't draft a workflow from this chat"))
  const where = () => t(msg("Chat › Save as workflow"))

  const save = async (source: SaveAsWorkflowSource): Promise<boolean> => {
    const uid = user()?.uid
    if (!uid || working()) return false
    setWorking(true)
    try {
      const res = await synthesizeRecipeFromThread(uid, {
        sessionId: source.sessionId,
        anchorPairId: source.pairId,
      })
      // Signed out or switched accounts while drafting: the draft is not theirs.
      if (user()?.uid !== uid) return false
      if (res.err) {
        notifyError(res.err, t, { operation: operation(), where: where() })
        return false
      }
      if (!res.ok.steps.length) {
        notifyError(new Error("synthesize-from-thread: empty draft"), t, {
          operation: operation(),
          where: where(),
        })
        return false
      }
      openWorkflowTarget({
        draft: {
          draft: synthesisToWorkflowDraft(res.ok, t(msg("New workflow"))),
          source: res.ok.source,
          toolsNotInTrace: res.ok.toolsNotInTrace,
        },
      })
      return true
    } catch (err) {
      notifyError(err, t, { operation: operation(), where: where() })
      return false
    } finally {
      if (!disposed) setWorking(false)
    }
  }

  return { working, save }
}

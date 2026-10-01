import { type Accessor, createSignal, onCleanup } from "solid-js"
import { toast } from "sonner-solid"
import {
  type RecipeThreadSynthesis,
  synthesizeRecipeFromThread,
} from "@/api/recipes"
import {
  type PendingWorkflowDraft,
  synthesisToWorkflowDraft,
} from "@/components/workflows/workflowDraft"
import {
  openWorkflowTarget,
  type WorkflowTarget,
} from "@/components/workflows/workflowNavigation"
import { useAuth } from "@/hooks/useAuth"
import { mainSurface } from "@/hooks/useHomeScreen"
import { msg, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import type { SaveAsWorkflowSource } from "@/lib/workflowSuggestions"

export type { SaveAsWorkflowSource } from "@/lib/workflowSuggestions"

/**
 * What to draft from: one turn (the Details-row button and the end-of-turn
 * offer), or the whole chat ("Make a workflow from this chat" in the chat's
 * menu), which also works for chats without tools and imported chats.
 */
export type SaveAsWorkflowRequest =
  | SaveAsWorkflowSource
  | { sessionId: string; wholeChat: true }

/**
 * A compiled draft as the Workflows editor takes it: the same hand-over for
 * "Save as workflow" and a suggested workflow's Create.
 */
export function pendingDraftFromSynthesis(
  synthesis: RecipeThreadSynthesis,
  fallbackName: string,
  fallbackSchedule?: RecipeThreadSynthesis["suggestedSchedule"]
): PendingWorkflowDraft {
  return {
    draft: synthesisToWorkflowDraft(synthesis, fallbackName),
    source: synthesis.source,
    toolsNotInTrace: synthesis.toolsNotInTrace,
    suggestedSchedule: synthesis.suggestedSchedule ?? fallbackSchedule,
  }
}

/** How long the "draft is ready" toast stays: long enough to notice later. */
const READY_TOAST_MS = 12_000

// Where the person is, for "did they move on while it drafted". A new chat
// turning into a saved one is the same place.
const currentPlace = () => {
  const surface = mainSurface()
  return surface === "new-chat" ? "chat" : surface
}

export interface SaveAsWorkflow {
  /** A draft is being compiled. */
  working: Accessor<boolean>
  /**
   * Compile the turn into a workflow draft and hand it over: the Workflows
   * editor opens on it, unsaved, if the person is still where they asked;
   * if they moved on, a toast offers to open it. Resolves true once the draft
   * is handed over; false when there is none (failure already shown, signed
   * out, or already working).
   */
  save: (source: SaveAsWorkflowRequest) => Promise<boolean>
}

/**
 * "Save as workflow": Ditto compiles what it just did in this chat into a
 * workflow draft and opens the Workflows editor on it, the same way "Describe
 * it" fills the editor. Nothing is created until the person presses Create
 * there. Shared by the Details-row button and the end-of-turn suggestion.
 *
 * Drafting takes a while (often 10–20 s). If the person leaves the chat in the
 * meantime (another surface, or another chat, which unmounts the turn) the
 * finished draft does not pull them away from what they are doing; a toast
 * says it is ready and opens it on request.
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

  const handOver = (target: WorkflowTarget, stayed: boolean) => {
    if (stayed) {
      openWorkflowTarget(target)
      return
    }
    toast(t(msg("Your workflow draft is ready")), {
      description: t(msg("Nothing is saved until you create it.")),
      duration: READY_TOAST_MS,
      action: {
        label: t(msg("Open")),
        onClick: () => openWorkflowTarget(target),
      },
    })
  }

  const save = async (source: SaveAsWorkflowRequest): Promise<boolean> => {
    const uid = user()?.uid
    if (!uid || working()) return false
    const startedOn = currentPlace()
    setWorking(true)
    try {
      const res = await synthesizeRecipeFromThread(
        uid,
        "wholeChat" in source
          ? { sessionId: source.sessionId, wholeChat: true }
          : { sessionId: source.sessionId, anchorPairId: source.pairId }
      )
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
      handOver(
        { draft: pendingDraftFromSynthesis(res.ok, t(msg("New workflow"))) },
        !disposed && currentPlace() === startedOn
      )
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

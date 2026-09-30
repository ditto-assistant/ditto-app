import { Loader2, Workflow } from "@/components/v2/V2AppIcons"
import { type Component, createSignal, onCleanup, Show } from "solid-js"
import { synthesizeRecipeFromThread } from "@/api/recipes"
import { synthesisToWorkflowDraft } from "@/components/workflows/workflowDraft"
import { openWorkflowTarget } from "@/components/workflows/workflowNavigation"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"

/** The chat turn a "Save as workflow" drafts from. */
export interface SaveAsWorkflowSource {
  sessionId: string
  pairId: string
}

/**
 * "Save as workflow" on a finished turn's Details row: Ditto compiles what it
 * just did in this chat into a workflow draft and opens the Workflows editor on
 * it, unsaved, the same way "Describe it" fills the editor. Nothing is created
 * until the person presses Create there.
 */
export const SaveAsWorkflowButton: Component<SaveAsWorkflowSource> = (
  props
) => {
  const t = useT()
  const { user } = useAuth()
  const [working, setWorking] = createSignal(false)
  let disposed = false
  onCleanup(() => {
    disposed = true
  })

  const operation = () => t(msg("Couldn't draft a workflow from this chat"))
  const where = () => t(msg("Chat › Save as workflow"))

  const save = async () => {
    const uid = user()?.uid
    if (!uid || working()) return
    setWorking(true)
    try {
      const res = await synthesizeRecipeFromThread(uid, {
        sessionId: props.sessionId,
        anchorPairId: props.pairId,
      })
      // Signed out or switched accounts while drafting: the draft is not theirs.
      if (user()?.uid !== uid) return
      if (res.err) {
        notifyError(res.err, t, { operation: operation(), where: where() })
        return
      }
      if (!res.ok.steps.length) {
        notifyError(new Error("synthesize-from-thread: empty draft"), t, {
          operation: operation(),
          where: where(),
        })
        return
      }
      openWorkflowTarget({
        draft: {
          draft: synthesisToWorkflowDraft(res.ok, t(msg("New workflow"))),
          source: res.ok.source,
          toolsNotInTrace: res.ok.toolsNotInTrace,
        },
      })
    } catch (err) {
      notifyError(err, t, { operation: operation(), where: where() })
    } finally {
      if (!disposed) setWorking(false)
    }
  }

  return (
    <button
      type="button"
      data-save-as-workflow
      class="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/35 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 disabled:cursor-default disabled:hover:bg-transparent"
      aria-busy={working()}
      disabled={working()}
      onClick={() => void save()}
    >
      <Show
        when={working()}
        fallback={<Workflow size={14} aria-hidden="true" />}
      >
        <Loader2 size={14} class="animate-spin" aria-hidden="true" />
      </Show>
      <Show when={working()} fallback={<T>Save as workflow</T>}>
        <T>Drafting…</T>
      </Show>
    </button>
  )
}

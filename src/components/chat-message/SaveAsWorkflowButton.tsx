import { Loader2, Workflow } from "@/components/v2/V2AppIcons"
import { type Component, Show } from "solid-js"
import { T } from "@/i18n"
import {
  type SaveAsWorkflowSource,
  useSaveAsWorkflow,
} from "./useSaveAsWorkflow"

export type { SaveAsWorkflowSource } from "./useSaveAsWorkflow"

/**
 * "Save as workflow" on a finished turn's Details row: Ditto compiles what it
 * just did in this chat into a workflow draft and opens the Workflows editor on
 * it, unsaved, the same way "Describe it" fills the editor. Nothing is created
 * until the person presses Create there.
 */
export const SaveAsWorkflowButton: Component<SaveAsWorkflowSource> = (
  props
) => {
  const { working, save } = useSaveAsWorkflow()

  return (
    <button
      type="button"
      data-save-as-workflow
      class="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/35 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 disabled:cursor-default disabled:hover:bg-transparent"
      aria-busy={working()}
      disabled={working()}
      onClick={() =>
        void save({ sessionId: props.sessionId, pairId: props.pairId })
      }
    >
      <Show
        when={working()}
        fallback={<Workflow size={14} aria-hidden="true" />}
      >
        <Loader2
          size={14}
          class="animate-spin motion-reduce:animate-none"
          aria-hidden="true"
        />
      </Show>
      <Show when={working()} fallback={<T>Save as workflow</T>}>
        <T>Drafting your workflow…</T>
      </Show>
    </button>
  )
}

import { Loader2 } from "@/components/v2/V2AppIcons"
import { type Component, Show } from "solid-js"
import { TextAction } from "@/components/workflows/WorkflowActions"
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
    <TextAction
      data-save-as-workflow
      aria-busy={working()}
      disabled={working()}
      onClick={() =>
        void save({ sessionId: props.sessionId, pairId: props.pairId })
      }
    >
      <Show when={working()}>
        <Loader2
          size={14}
          class="mr-1 animate-spin motion-reduce:animate-none"
          aria-hidden="true"
        />
      </Show>
      <Show when={working()} fallback={<T>Save as workflow</T>}>
        <T>Drafting…</T>
      </Show>
    </TextAction>
  )
}

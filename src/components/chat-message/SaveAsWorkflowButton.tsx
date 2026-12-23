import { Loader2 } from "@/components/shell/AppIcons"
import { type Component, Show } from "solid-js"
import { FLAG_WORKFLOW_FROM_CHAT } from "@/api/features"
import { TextAction } from "@/components/workflows/WorkflowActions"
import { useFeature } from "@/hooks/useFeatures"
import { T } from "@/i18n"
import {
  type SaveAsWorkflowSource,
  useSaveAsWorkflow,
} from "./useSaveAsWorkflow"

export type { SaveAsWorkflowSource } from "./useSaveAsWorkflow"

/**
 * "Save as workflow" on a finished turn: Ditto compiles what it just did in
 * this chat into a workflow draft and opens the Workflows editor on it, the
 * same way "Describe it" fills the editor. Nothing runs until the person
 * presses Create there. While it drafts it can be cancelled.
 *
 * `entry` is where it sits: the turn's Details row, or under the reply in
 * place of an answered chip. Renders nothing when saving from chat is
 * switched off for this person.
 */
export const SaveAsWorkflowButton: Component<
  SaveAsWorkflowSource & { entry?: "chip" | "details_row" }
> = (props) => {
  const available = useFeature(FLAG_WORKFLOW_FROM_CHAT)
  const { working, save, cancel } = useSaveAsWorkflow()

  return (
    <Show when={available()}>
      <span
        class="inline-flex items-center gap-x-3"
        data-save-as-workflow-slot
        aria-busy={working() ? "true" : "false"}
      >
        <TextAction
          data-save-as-workflow
          aria-busy={working() ? "true" : "false"}
          disabled={working()}
          onClick={() =>
            void save({
              sessionId: props.sessionId,
              pairId: props.pairId,
              suggested: props.suggested,
              entry: props.entry ?? "details_row",
            })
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
        <Show when={working()}>
          <TextAction data-save-as-workflow-cancel onClick={cancel}>
            <T>Cancel</T>
          </TextAction>
        </Show>
      </span>
    </Show>
  )
}

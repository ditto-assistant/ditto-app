import { Show } from "solid-js"
import { CircleAlert } from "lucide-solid"
import { RotateCcw, Workflow } from "@/components/shell/AppIcons"
import { useOptionalComposeContext } from "@/contexts/ComposeContext"
import { requestAutomations } from "@/hooks/useHomeScreen"
import { msg, T, useT } from "@/i18n"

/**
 * Recovery actions shown beneath a finished workflow-authoring turn whose
 * server event reported a failure or interruption. Prefills the composer (never
 * auto-sends) so the user can retry or adjust their request, or jump straight
 * to Workflows to edit steps directly.
 */
export default function WorkflowAuthoringRetryNotice(props: {
  marker: string
}) {
  const compose = useOptionalComposeContext()
  const t = useT()

  const handleTryAgain = () => {
    if (!compose) return
    const prompt = t(msg("Try that workflow change again."))
    const existing = compose.message()
    if (!existing.trim()) {
      compose.setMessage(prompt)
    } else if (!existing.split("\n").some((line) => line.trim() === prompt)) {
      compose.appendToMessage(`\n${prompt}`)
    }
    compose.focusMainInput()
  }

  return (
    <div
      class="chat-reply-interrupted flex-wrap"
      role="status"
      data-workflow-authoring-retry
    >
      <CircleAlert size={16} aria-hidden="true" />
      <span>
        <Show
          when={props.marker === "Workflow authoring was interrupted"}
          fallback={
            <T>Authoring could not start. Nothing was saved or changed.</T>
          }
        >
          <T>Authoring was interrupted before a draft card was ready.</T>
        </Show>
      </span>
      <Show when={compose}>
        <button
          type="button"
          class="chat-reply-interrupted__retry min-h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onClick={handleTryAgain}
        >
          <RotateCcw size={14} aria-hidden="true" />
          <T>Try again</T>
        </button>
      </Show>
      <button
        type="button"
        class="chat-reply-interrupted__retry min-h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => requestAutomations()}
      >
        <Workflow size={14} aria-hidden="true" />
        <T>Open Workflows</T>
      </button>
    </div>
  )
}

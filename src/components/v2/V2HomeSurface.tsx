import { Show, Suspense } from "solid-js"
import { V2Glyph, V2Icon } from "@/components/v2/V2Brand"
import V2WorkspaceStrip from "@/components/v2/V2WorkspaceStrip"
import { useRunningJobCount } from "@/hooks/useAgentJobs"
import { requestAgentTasks } from "@/hooks/useHomeScreen"

export default function V2HomeSurface() {
  const { count: runningJobCount } = useRunningJobCount()

  return (
    <section class="v2-home-surface" aria-label="Chats home">
      <Suspense
        fallback={<div class="v2-workspace-skeleton" aria-hidden="true" />}
      >
        <V2WorkspaceStrip />
      </Suspense>

      <Show
        when={runningJobCount() > 0}
        fallback={
          <div class="v2-home-zero">
            <span aria-hidden="true">
              <V2Icon name="plus" />
            </span>
            <h1>Your first chat starts here</h1>
            <p>
              Send the prompt below. Chats and useful follow-ups will appear
              here as you use Ditto.
            </p>
          </div>
        }
      >
        <button type="button" class="v2-whats-next" onClick={requestAgentTasks}>
          <span>What’s next</span>
          <strong>
            {runningJobCount()}{" "}
            {runningJobCount() === 1 ? "task is" : "tasks are"} in progress
          </strong>
          <small>
            Open the real task queue without leaving this workspace behind.
          </small>
        </button>
      </Show>

      <div class="v2-home-brand" aria-hidden="true">
        <V2Glyph />
      </div>
    </section>
  )
}

export function V2ThreadEmptyState() {
  return (
    <section class="v2-thread-zero">
      <V2Glyph />
      <h1>What should Ditto work on?</h1>
      <p>
        Your conversation will appear here after you send the first message.
      </p>
    </section>
  )
}

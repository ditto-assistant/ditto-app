import { Show, Suspense } from "solid-js"
import { V2Glyph } from "@/components/v2/V2Brand"
import V2WorkspaceStrip from "@/components/v2/V2WorkspaceStrip"
import { useRunningJobCount } from "@/hooks/useAgentJobs"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"

export default function V2HomeSurface() {
  const { count: runningJobCount } = useRunningJobCount()
  const isDesktop = useMediaQuery("(min-width: 960px)")
  const surfaces = useSurfaceCoordinator()

  return (
    <section class="v2-home-surface" aria-label="Chats home">
      <Show when={!isDesktop()}>
        <Suspense
          fallback={<div class="v2-workspace-skeleton" aria-hidden="true" />}
        >
          <V2WorkspaceStrip />
        </Suspense>
      </Show>

      <Show when={runningJobCount() > 0} fallback={<V2ThreadEmptyState />}>
        <button
          type="button"
          class="v2-whats-next"
          onClick={surfaces.openAgentTasks}
        >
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
    </section>
  )
}

export function V2ThreadEmptyState() {
  return (
    <section class="v2-thread-zero" aria-label="Start a conversation">
      <div class="v2-thread-zero-compact">
        <div class="v2-thread-zero-copy">
          <V2Glyph />
          <h2>What should Ditto work on?</h2>
          <p>
            Your conversation will appear here after you send the first message.
          </p>
        </div>
      </div>
    </section>
  )
}

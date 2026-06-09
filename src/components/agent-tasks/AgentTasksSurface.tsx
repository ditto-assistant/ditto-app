import { Terminal } from "lucide-solid"
import { Show } from "solid-js"
import { AgentJobsList } from "./AgentJobsList"

export function AgentTasksSurface(props: { embedded?: boolean }) {
  return (
    <section
      class="main-surface-shell"
      aria-label="Agent Tasks"
      data-main-surface="agent-tasks"
      data-embedded-surface={props.embedded ? "true" : undefined}
    >
      <Show when={!props.embedded}>
        <div class="main-surface-header">
          <div class="main-surface-title flex items-center gap-2.5 min-w-0">
            <Terminal class="h-4 w-4 shrink-0 text-primary" />
            <h1 class="truncate font-serif text-lg font-bold leading-tight text-foreground">
              Agent Tasks
            </h1>
          </div>
        </div>
      </Show>
      <div class="main-surface-body">
        {/* AgentJobsList renders its own "+ New Agent Task" CTA so the
            button appears in both layouts (right-pane tab mounts the list
            directly; center-pane wraps it with this surface). */}
        <AgentJobsList />
      </div>
    </section>
  )
}

import { Show } from "solid-js"
import { Terminal } from "lucide-solid"
import { V2Icon } from "@/components/v2/V2Brand"
import {
  agentTasksReturnSurface,
  returnFromAgentTasks,
} from "@/hooks/useHomeScreen"
import { msg, T, useT } from "@/i18n"
import { AgentJobsList } from "./AgentJobsList"

export function AgentTasksSurface() {
  const t = useT()
  return (
    <section
      class="main-surface-shell"
      aria-label={t(msg("Tasks"))}
      data-main-surface="agent-tasks"
    >
      <div class="main-surface-header">
        <div class="flex min-w-0 items-center gap-2">
          <Show when={agentTasksReturnSurface() === "files"}>
            <button
              type="button"
              class="v2-surface-return-button"
              onClick={returnFromAgentTasks}
              aria-label="Back to folders"
            >
              <V2Icon name="back" />
              <span>Back to folders</span>
            </button>
          </Show>
          <div class="main-surface-title flex min-w-0 items-center gap-2.5">
            <Terminal class="h-4 w-4 shrink-0 text-primary" />
            <h1 class="truncate font-serif text-lg font-bold leading-tight text-foreground">
              <T>Tasks</T>
            </h1>
          </div>
        </div>
      </div>
      <div class="main-surface-body native-bottom-reachability-scroll">
        {/* AgentJobsList renders its own "+ New Agent Task" CTA so the
            button appears in both layouts (right-pane tab mounts the list
            directly; center-pane wraps it with this surface). */}
        <AgentJobsList />
      </div>
    </section>
  )
}

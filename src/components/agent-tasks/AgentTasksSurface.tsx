import { Plus, Terminal } from "lucide-solid"
import { ModalId, useModal } from "@/hooks/useModal"
import { AgentJobsList } from "./AgentJobsList"

export function AgentTasksSurface() {
  const modal = useModal()
  const openNewAgent = modal.createOpenHandler(ModalId.newAgent)

  return (
    <section
      class="main-surface-shell"
      aria-label="Agent Tasks"
      data-main-surface="agent-tasks"
    >
      <div class="main-surface-header">
        <div class="main-surface-title flex items-center gap-2.5 min-w-0">
          <Terminal class="h-4 w-4 shrink-0 text-primary" />
          <h1 class="truncate font-serif text-lg font-bold leading-tight text-foreground">
            Agent Tasks
          </h1>
        </div>
        <button
          type="button"
          onClick={openNewAgent}
          class="ml-auto flex items-center gap-1.5 rounded-md border border-primary/40 bg-primary/10 px-2.5 py-1 text-[12px] font-medium text-primary transition-colors hover:bg-primary/20"
          title="Start a new agent or workflow"
        >
          <Plus class="h-3.5 w-3.5" />
          New Agent
        </button>
      </div>
      <div class="main-surface-body">
        <AgentJobsList />
      </div>
    </section>
  )
}

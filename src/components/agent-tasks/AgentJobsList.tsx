import { createSignal, For, Show } from "solid-js"
import { Terminal } from "lucide-solid"
import type { AgentJob } from "@/api/agentJobs"
import { useAgentJobDetail, useAgentJobsList } from "@/hooks/useAgentJobs"
import { AgentJobCard } from "./AgentJobCard"
import { AgentJobDetail } from "./AgentJobDetail"

export function AgentJobsList() {
  const query = useAgentJobsList()
  const [selectedJobId, setSelectedJobId] = createSignal<string | undefined>()
  const detailQuery = useAgentJobDetail(selectedJobId)

  const selectedJob = (): AgentJob | undefined =>
    detailQuery.data as AgentJob | undefined

  return (
    <Show
      when={selectedJobId() && selectedJob()}
      fallback={
        <JobListView
          query={query}
          onSelect={setSelectedJobId}
          selectedId={selectedJobId()}
        />
      }
    >
      <AgentJobDetail
        job={selectedJob()!}
        onBack={() => setSelectedJobId(undefined)}
      />
    </Show>
  )
}

function JobListView(props: {
  query: ReturnType<typeof useAgentJobsList>
  onSelect: (id: string) => void
  selectedId?: string
}) {
  return (
    <div class="flex flex-col gap-3 p-4">
      {/* Loading skeleton */}
      <Show when={props.query.isPending}>
        <div class="flex flex-col gap-3">
          <For each={[1, 2, 3]}>
            {() => (
              <div class="h-24 animate-pulse rounded-xl border border-border bg-muted/30" />
            )}
          </For>
        </div>
      </Show>

      {/* Empty state */}
      <Show
        when={
          !props.query.isPending && (props.query.data?.jobs.length ?? 0) === 0
        }
      >
        <div class="flex flex-col items-center justify-center gap-3 py-16 text-center">
          <Terminal class="h-8 w-8 text-muted-foreground/50" />
          <p class="text-sm text-muted-foreground">No agent tasks yet</p>
          <p class="max-w-xs text-[12px] text-muted-foreground/70">
            Agent tasks will appear here when you use the execute_agent_job tool
            via MCP.
          </p>
        </div>
      </Show>

      {/* Job cards */}
      <For each={props.query.data?.jobs ?? []}>
        {(job) => (
          <AgentJobCard
            job={job}
            selected={props.selectedId === job.id}
            onClick={() => props.onSelect(job.id)}
          />
        )}
      </For>
    </div>
  )
}

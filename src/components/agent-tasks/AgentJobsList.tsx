import { createEffect, createSignal, For, on, Show } from "solid-js"
import { Terminal } from "lucide-solid"
import type { AgentJob } from "@/api/agentJobs"
import {
  useAgentJobActions,
  useAgentJobDetail,
  useAgentJobsList,
} from "@/hooks/useAgentJobs"
import { AgentJobCard } from "./AgentJobCard"
import { AgentJobDetail } from "./AgentJobDetail"

export function AgentJobsList() {
  const query = useAgentJobsList()
  const [selectedJobId, setSelectedJobId] = createSignal<string | undefined>()
  const detailQuery = useAgentJobDetail(selectedJobId)
  const { deleteJob, cancelJob } = useAgentJobActions()

  // Auto-select the latest running/pending job when one starts
  createEffect(
    on(
      () => query.data?.jobs,
      (jobs) => {
        if (!jobs) return
        const running = jobs.find(
          (j) => j.status === "running" || j.status === "pending"
        )
        if (running && running.id !== selectedJobId()) {
          setSelectedJobId(running.id)
        }
      }
    )
  )

  const selectedJob = (): AgentJob | undefined =>
    detailQuery.data as AgentJob | undefined

  const handleDelete = async (jobId: string) => {
    await deleteJob(jobId)
    if (selectedJobId() === jobId) setSelectedJobId(undefined)
  }

  // Keyed by job ID so the detail view fully remounts when switching jobs
  // (prevents stale events from previous job showing briefly)
  const selectedJobKey = () => {
    const id = selectedJobId()
    const job = selectedJob()
    return id && job && job.id === id ? job : undefined
  }

  return (
    <Show
      keyed
      when={selectedJobKey()}
      fallback={
        <JobListView
          query={query}
          onSelect={setSelectedJobId}
          onDelete={handleDelete}
          onCancel={cancelJob}
          selectedId={selectedJobId()}
        />
      }
    >
      {(job) => (
        <AgentJobDetail
          job={job}
          onBack={() => setSelectedJobId(undefined)}
          onDelete={handleDelete}
          onCancel={cancelJob}
        />
      )}
    </Show>
  )
}

function JobListView(props: {
  query: ReturnType<typeof useAgentJobsList>
  onSelect: (id: string) => void
  onDelete: (jobId: string) => Promise<void>
  onCancel: (jobId: string) => Promise<void>
  selectedId?: string
}) {
  return (
    <div class="flex flex-col gap-3 p-4">
      {/* Loading skeleton */}
      <Show when={props.query.isPending}>
        <div class="flex flex-col gap-3">
          <For each={[1, 2, 3]}>
            {() => (
              <div class="h-24 animate-pulse rounded-xl border border-border/50 bg-muted/10" />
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
            Agent tasks will appear here when Ditto runs a coding or research
            task for you.
          </p>
        </div>
      </Show>

      {/* Job cards */}
      <For each={props.query.data?.jobs}>
        {(job) => (
          <AgentJobCard
            job={job}
            selected={props.selectedId === job.id}
            onClick={() => props.onSelect(job.id)}
            onDelete={props.onDelete}
            onCancel={props.onCancel}
          />
        )}
      </For>
    </div>
  )
}

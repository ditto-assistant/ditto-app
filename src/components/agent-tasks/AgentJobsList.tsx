import { createEffect, createSignal, For, on, Show } from "solid-js"
import { Terminal } from "lucide-solid"
import type { AgentJob } from "@/api/agentJobs"
import {
  useAgentJobActions,
  useAgentJobDetail,
  useAgentJobsList,
} from "@/hooks/useAgentJobs"
import { withScrollPreservationSync } from "@/lib/scroll-preservation"
import { AgentJobCard } from "./AgentJobCard"
import { AgentJobDetail } from "./AgentJobDetail"

export function AgentJobsList() {
  const query = useAgentJobsList()
  const [selectedJobId, setSelectedJobId] = createSignal<string | undefined>()
  const detailQuery = useAgentJobDetail(selectedJobId)
  const { deleteJob, cancelJob } = useAgentJobActions()
  let containerRef: HTMLDivElement | undefined

  const scrollSidebarToTop = () => {
    requestAnimationFrame(() => {
      const scrollParent = containerRef?.closest("[class*='overflow-y-auto']")
      scrollParent?.scrollTo({ top: 0, behavior: "smooth" })
    })
  }

  const selectJob = (id: string) => {
    withScrollPreservationSync(() => setSelectedJobId(id))
    scrollSidebarToTop()
  }

  const deselectJob = () => {
    withScrollPreservationSync(() => setSelectedJobId(undefined))
    scrollSidebarToTop()
  }

  // Auto-select a running job only when one first appears (not on every poll)
  let lastAutoSelectedId: string | undefined
  createEffect(
    on(
      () => query.data?.jobs,
      (jobs) => {
        if (!jobs) return
        const running = jobs.find(
          (j) => j.status === "running" || j.status === "pending"
        )
        if (
          running &&
          running.id !== selectedJobId() &&
          running.id !== lastAutoSelectedId
        ) {
          lastAutoSelectedId = running.id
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

  return (
    <div ref={containerRef}>
      <Show
        when={selectedJobId() && selectedJob()}
        fallback={
          <JobListView
            query={query}
            onSelect={selectJob}
            onDelete={handleDelete}
            onCancel={cancelJob}
            selectedId={selectedJobId()}
          />
        }
      >
        <AgentJobDetail
          job={selectedJob()!}
          onBack={deselectJob}
          onDelete={handleDelete}
          onCancel={cancelJob}
        />
      </Show>
    </div>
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

import {
  createEffect,
  createSignal,
  For,
  Match,
  on,
  Show,
  Switch,
} from "solid-js"
import { Layers, Plus, Terminal } from "lucide-solid"
import { toast } from "sonner-solid"
import type { AgentJob } from "@/api/agentJobs"
import type { AgentWorkflow } from "@/api/agentWorkflows"
import {
  useAgentJobActions,
  useAgentJobDetail,
  useAgentJobsList,
} from "@/hooks/useAgentJobs"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { withScrollPreservationSync } from "@/lib/scroll-preservation"
import {
  useAgentWorkflowActions,
  useAgentWorkflowDetail,
  useAgentWorkflowsList,
} from "@/hooks/useAgentWorkflows"
import { ModalId, useModal } from "@/hooks/useModal"
import ErrorState from "@/components/ui/ErrorState"
import { AgentJobCard } from "./AgentJobCard"
import { AgentJobDetail } from "./AgentJobDetail"
import { AgentWorkflowCard } from "./AgentWorkflowCard"
import { AgentWorkflowDetail } from "./AgentWorkflowDetail"
import { cn } from "@/lib/utils"

type AgentJobsDensity = "default" | "compact"

export function AgentJobsList(props: { density?: AgentJobsDensity }) {
  const query = useAgentJobsList()
  const workflowsQuery = useAgentWorkflowsList()
  const [selectedJobId, setSelectedJobId] = createSignal<string | undefined>()
  const [selectedWorkflowId, setSelectedWorkflowId] = createSignal<
    string | undefined
  >()
  const detailQuery = useAgentJobDetail(selectedJobId)
  const workflowDetailQuery = useAgentWorkflowDetail(selectedWorkflowId)
  const { approveJob, deleteJob, cancelJob } = useAgentJobActions()
  const { approveWorkflow, cancelWorkflow } = useAgentWorkflowActions()
  const { showConfirmationDialog } = useConfirmationDialog()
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

  const selectWorkflow = (id: string) => {
    withScrollPreservationSync(() => setSelectedWorkflowId(id))
    scrollSidebarToTop()
  }

  const deselectWorkflow = () => {
    withScrollPreservationSync(() => {
      setSelectedWorkflowId(undefined)
      // Clear any background job selection too — both auto-select effects can
      // fire independently, so a running standalone job may have set
      // selectedJobId while the workflow was open. Without this, leaving the
      // workflow detail would drop onto a job detail instead of the list.
      setSelectedJobId(undefined)
    })
    scrollSidebarToTop()
  }

  // Auto-select a running workflow when one first appears — beats auto-selecting
  // a child job because the workflow view encompasses its children.
  let lastAutoSelectedWorkflowId: string | undefined
  createEffect(
    on(
      () => workflowsQuery.data?.workflows,
      (workflows) => {
        if (!workflows) return
        const running = workflows.find(
          (w) =>
            w.status === "running" ||
            w.status === "fanning_out" ||
            w.status === "synthesizing"
        )
        if (
          running &&
          running.id !== selectedWorkflowId() &&
          running.id !== lastAutoSelectedWorkflowId
        ) {
          lastAutoSelectedWorkflowId = running.id
          // Fires from a background poll (e.g. a workflow approved on another
          // device), so the user may be mid-read in chat — the list→detail
          // <Show> swap must not reset the chat scroll (same guard as the
          // manual selectWorkflow path).
          withScrollPreservationSync(() => setSelectedWorkflowId(running.id))
        }
      }
    )
  )

  // Auto-select a running standalone job only when one first appears. Skip
  // jobs that belong to a workflow — the workflow auto-select handles those.
  let lastAutoSelectedId: string | undefined
  createEffect(
    on(
      () => [query.data?.jobs, workflowsQuery.data?.workflows] as const,
      ([jobs]) => {
        if (!jobs) return
        // Re-runs when workflows change too, so a job newly absorbed into a
        // workflow is excluded from standalone auto-selection.
        const exclude = workflowJobIds()
        const running = jobs.find(
          (j) =>
            !exclude.has(j.id) &&
            (j.status === "running" || j.status === "pending")
        )
        if (
          running &&
          running.id !== selectedJobId() &&
          running.id !== lastAutoSelectedId
        ) {
          lastAutoSelectedId = running.id
          // Same background-poll guard as the workflow auto-select above.
          withScrollPreservationSync(() => setSelectedJobId(running.id))
        }
      }
    )
  )

  const selectedJob = (): AgentJob | undefined =>
    detailQuery.isPending
      ? undefined
      : (detailQuery.data as AgentJob | undefined)
  const selectedWorkflow = (): AgentWorkflow | undefined =>
    workflowDetailQuery.isPending
      ? undefined
      : (workflowDetailQuery.data as AgentWorkflow | undefined)

  // Hide jobs that belong to a workflow from the top-level standalone list —
  // they're presented inside the workflow's detail view instead, so the panel
  // stays grouped by user-visible task (one workflow, not N child jobs).
  const workflowJobIds = () => {
    const ids = new Set<string>()
    if (workflowsQuery.isPending) return ids
    for (const wf of workflowsQuery.data?.workflows ?? []) {
      for (const id of wf.jobIds) ids.add(id)
    }
    return ids
  }
  const standaloneJobs = () => {
    if (query.isPending) return []
    const exclude = workflowJobIds()
    return (query.data?.jobs ?? []).filter((j) => !exclude.has(j.id))
  }

  // Deletion is irreversible, so gate it behind the app-wide confirmation
  // dialog — a misclick on the hover trash icon would otherwise nuke the task
  // instantly. The promise resolves once the dialog is SHOWN (not decided):
  // the dialog can also be dismissed via Esc/overlay-click, which fires
  // neither callback, so a promise held open for the decision would leak the
  // caller's acting state. The actual delete (and closing the detail view)
  // happens inside onConfirm.
  const handleDelete = async (jobId: string): Promise<void> => {
    const prompt =
      (query.isPending ? undefined : query.data?.jobs)?.find(
        (j) => j.id === jobId
      )?.prompt ?? (selectedJobId() === jobId ? selectedJob()?.prompt : "")
    showConfirmationDialog({
      title: "Delete agent task?",
      content: (
        <div>
          <div>
            This permanently removes the task and its run history. This action
            cannot be undone.
          </div>
          <Show when={prompt}>
            {/* Padding lives on the wrapper: line-clamp's overflow:hidden clips
                at the padding edge, so a padded clamped element lets the next
                line bleed into the bottom padding. */}
            <div class="mt-2.5 rounded-md bg-black/20 px-2.5 py-1.5">
              <div class="line-clamp-2 text-[13px] leading-snug opacity-70">
                {prompt}
              </div>
            </div>
          </Show>
        </div>
      ),
      confirmLabel: "Delete",
      variant: "destructive",
      onConfirm: () => {
        void (async () => {
          try {
            await deleteJob(jobId)
            // Close the detail view if the deleted job was open in it.
            if (selectedJobId() === jobId) deselectJob()
          } catch (err) {
            toast.error(
              err instanceof Error ? err.message : "Failed to delete task"
            )
          }
        })()
      },
    })
  }

  // When a workflow's sub-agent row is clicked, jump to that job's detail view.
  // Workflow stays open implicitly (back button on job detail returns to list,
  // user can re-open the workflow from there).
  const openJobFromWorkflow = (jobId: string) => {
    setSelectedWorkflowId(undefined)
    setSelectedJobId(jobId)
  }
  const isCompact = () => props.density === "compact"

  return (
    <div
      ref={containerRef}
      class={cn(
        isCompact() && "agent-jobs-list-compact h-full min-h-0 overflow-hidden"
      )}
    >
      <Show
        when={
          (selectedJobId() && selectedJob()) ||
          (selectedWorkflowId() && selectedWorkflow())
        }
        fallback={
          <CombinedListView
            jobsQuery={query}
            workflowsQuery={workflowsQuery}
            standaloneJobs={standaloneJobs()}
            onSelectJob={selectJob}
            onSelectWorkflow={selectWorkflow}
            onDeleteJob={handleDelete}
            onCancelJob={cancelJob}
            onCancelWorkflow={cancelWorkflow}
            selectedJobId={selectedJobId()}
            selectedWorkflowId={selectedWorkflowId()}
            density={props.density ?? "default"}
          />
        }
      >
        <div
          class={cn(
            isCompact() && "h-full min-h-0 overflow-y-auto overscroll-contain"
          )}
        >
          <Show
            when={selectedWorkflowId() && selectedWorkflow()}
            fallback={
              <AgentJobDetail
                job={selectedJob()!}
                onBack={deselectJob}
                onApprove={approveJob}
                onDelete={handleDelete}
                onCancel={cancelJob}
              />
            }
          >
            <AgentWorkflowDetail
              workflow={selectedWorkflow()!}
              onBack={deselectWorkflow}
              onApprove={approveWorkflow}
              onCancel={cancelWorkflow}
              onSelectJob={openJobFromWorkflow}
            />
          </Show>
        </div>
      </Show>
    </div>
  )
}

function CombinedListView(props: {
  jobsQuery: ReturnType<typeof useAgentJobsList>
  workflowsQuery: ReturnType<typeof useAgentWorkflowsList>
  standaloneJobs: AgentJob[]
  onSelectJob: (id: string) => void
  onSelectWorkflow: (id: string) => void
  onDeleteJob: (jobId: string) => Promise<void>
  onCancelJob: (jobId: string) => Promise<void>
  onCancelWorkflow: (workflowId: string) => Promise<void>
  selectedJobId?: string
  selectedWorkflowId?: string
  density: AgentJobsDensity
}) {
  const modal = useModal()
  const openNewAgent = modal.createOpenHandler(ModalId.newAgent)
  const isCompact = () => props.density === "compact"
  const workflows = () =>
    props.workflowsQuery.isPending
      ? []
      : (props.workflowsQuery.data?.workflows ?? [])
  const bothEmpty = () =>
    workflows().length === 0 && props.standaloneJobs.length === 0
  const listPending = () =>
    props.jobsQuery.isPending || props.workflowsQuery.isPending
  // Only a hard error when there's nothing to show. A failed background poll
  // must not blow away an already-rendered list — react-query keeps the last
  // successful data, so we keep displaying it and let polling recover.
  const listError = () =>
    (props.jobsQuery.isError || props.workflowsQuery.isError) && bothEmpty()
  const retry = () => {
    void props.jobsQuery.refetch()
    void props.workflowsQuery.refetch()
  }

  return (
    <div
      class={cn(
        "flex flex-col",
        isCompact() ? "h-full min-h-0 gap-2 overflow-hidden p-2" : "gap-3 p-4"
      )}
    >
      {/* New Agent Task CTA — visible in every layout that mounts the list.
          Phrased "Agent Task" specifically to disambiguate from the chat
          "Agent" concept (threads / persistent companions) elsewhere in the
          UI; this button starts a single-shot job or multi-agent workflow. */}
      <button
        type="button"
        onClick={openNewAgent}
        class={cn(
          "flex w-full items-center justify-center gap-2 border border-primary/40 bg-primary/10 font-medium text-primary transition-colors hover:bg-primary/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/35",
          isCompact()
            ? "h-8 rounded-md px-2 text-xs"
            : "rounded-xl px-3 py-2.5 text-sm"
        )}
      >
        <Plus class="h-4 w-4" />
        New Agent Task
      </button>

      {/* Task state. Ordered error → loading → empty → content: a failed fetch
          surfaces a retry affordance instead of silently falling through to the
          "no tasks yet" empty state. */}
      <div
        class={cn(
          isCompact() && "min-h-0 flex-1 overflow-y-auto overscroll-contain"
        )}
      >
        <Switch
          fallback={
            <>
              {/* Workflows section */}
              <Show when={workflows().length > 0}>
                <div class="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                  <Layers class="h-3 w-3" />
                  Workflows
                </div>
                <For each={workflows()}>
                  {(workflow) => (
                    <AgentWorkflowCard
                      workflow={workflow}
                      selected={props.selectedWorkflowId === workflow.id}
                      onClick={() => props.onSelectWorkflow(workflow.id)}
                      onCancel={props.onCancelWorkflow}
                      density={props.density}
                    />
                  )}
                </For>
              </Show>

              {/* Standalone jobs section */}
              <Show when={props.standaloneJobs.length > 0}>
                <div class="mt-2 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                  <Terminal class="h-3 w-3" />
                  Jobs
                </div>
                <For each={props.standaloneJobs}>
                  {(job) => (
                    <AgentJobCard
                      job={job}
                      selected={props.selectedJobId === job.id}
                      onClick={() => props.onSelectJob(job.id)}
                      onDelete={props.onDeleteJob}
                      onCancel={props.onCancelJob}
                      density={props.density}
                    />
                  )}
                </For>
              </Show>
            </>
          }
        >
          <Match when={listError()}>
            <ErrorState
              title="Couldn't load agent tasks"
              message="Something went wrong fetching your tasks. Check your connection and try again."
              onRetry={retry}
            />
          </Match>

          {/* Loading skeleton (cover the slower of the two queries) */}
          <Match when={listPending()}>
            <div class={cn("flex flex-col", isCompact() ? "gap-2" : "gap-3")}>
              <For each={[1, 2, 3]}>
                {() => (
                  <div
                    class={cn(
                      "animate-pulse border border-border/50 bg-muted/10",
                      isCompact() ? "h-12 rounded-md" : "h-24 rounded-xl"
                    )}
                  />
                )}
              </For>
            </div>
          </Match>

          {/* Empty state */}
          <Match when={bothEmpty()}>
            <div
              class={cn(
                "flex flex-col items-center justify-center gap-3 text-center",
                isCompact() ? "py-5" : "py-12"
              )}
            >
              <Terminal
                class={cn(
                  "text-muted-foreground/50",
                  isCompact() ? "h-5 w-5" : "h-8 w-8"
                )}
              />
              <p class="text-sm text-muted-foreground">No agent tasks yet</p>
              <Show when={!isCompact()}>
                <p class="max-w-xs text-[12px] text-muted-foreground/70">
                  Click{" "}
                  <span class="font-medium text-foreground">
                    + New Agent Task
                  </span>{" "}
                  above, or ask Ditto in chat to run a coding, research, or
                  multi-agent task.
                </p>
              </Show>
            </div>
          </Match>
        </Switch>
      </div>
    </div>
  )
}

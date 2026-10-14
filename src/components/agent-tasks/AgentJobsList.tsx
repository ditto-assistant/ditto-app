import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  on,
  onCleanup,
  onMount,
  Show,
  Switch,
} from "solid-js"
import { Layers, Plus, Search, Terminal, X } from "lucide-solid"
import { Portal } from "solid-js/web"
import { toast } from "sonner-solid"
import type { AgentJob } from "@/api/agentJobs"
import type { AgentWorkflow } from "@/api/agentWorkflows"
import {
  useAgentJobActions,
  useAgentJobDetail,
  useAgentJobsList,
} from "@/hooks/useAgentJobs"
import { useSelectedKgWritable } from "@/hooks/useAccessibleKnowledgeGraphs"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import {
  dismissAgentTaskSelection,
  rememberSelectedAgentTask,
  requestedAgentTask,
  selectedAgentTaskForScope,
  shouldAutoSelectAgentTask,
} from "@/hooks/useAgentTaskNavigation"
import { withScrollPreservationSync } from "@/lib/scroll-preservation"
import {
  useAgentWorkflowActions,
  useAgentWorkflowDetail,
  useAgentWorkflowsList,
} from "@/hooks/useAgentWorkflows"
import { ModalId, useModal } from "@/hooks/useModal"
import { msg, T, useT } from "@/i18n"
import ErrorState from "@/components/ui/ErrorState"
import { ThemedSelect } from "@/components/ui/themed-select"
import { AgentJobCard } from "./AgentJobCard"
import { AgentJobDetail } from "./AgentJobDetail"
import { AgentWorkflowCard } from "./AgentWorkflowCard"
import { AgentWorkflowDetail } from "./AgentWorkflowDetail"

export function AgentJobsList(
  props: {
    createActionTarget?: HTMLElement
    statusActionTarget?: HTMLElement
  } = {}
) {
  const t = useT()
  const { user } = useAuth()
  const activeGraph = useActiveGraphState()
  const query = useAgentJobsList()
  const workflowsQuery = useAgentWorkflowsList()
  const [selectedJobId, setSelectedJobId] = createSignal<string | undefined>()
  const [selectedWorkflowId, setSelectedWorkflowId] = createSignal<
    string | undefined
  >()
  // Keep the chosen list view when opening a task and returning to the queue.
  const [search, setSearch] = createSignal("")
  const [statusFilter, setStatusFilter] = createSignal("all")
  const detailQuery = useAgentJobDetail(selectedJobId)
  const workflowDetailQuery = useAgentWorkflowDetail(selectedWorkflowId)
  const { approveJob, deleteJob, cancelJob } = useAgentJobActions()
  const { approveWorkflow, cancelWorkflow } = useAgentWorkflowActions()
  const { showConfirmationDialog } = useConfirmationDialog()
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let containerRef: HTMLDivElement | undefined

  const scrollSidebarToTop = () => {
    requestAnimationFrame(() => {
      const scrollParent = containerRef?.closest("[class*='overflow-y-auto']")
      scrollParent?.scrollTo({ top: 0, behavior: "smooth" })
    })
  }

  const selectJob = (id: string) => {
    withScrollPreservationSync(() => setSelectedJobId(id))
    if (!activeGraph().ready) return
    rememberSelectedAgentTask(user()?.uid ?? "", activeGraph().kgID, id)
    scrollSidebarToTop()
  }

  const deselectJob = () => {
    const jobId = selectedJobId()
    withScrollPreservationSync(() => setSelectedJobId(undefined))
    if (activeGraph().ready) {
      dismissAgentTaskSelection(user()?.uid ?? "", activeGraph().kgID, {
        jobId,
      })
    }
    scrollSidebarToTop()
  }

  // Exact-task navigation is scoped by authenticated account + canonical KG.
  // This consumes approval-card requests immediately (before the list refetch)
  // and restores only the selection saved for the current scope on reload.
  createEffect(
    on(
      () => [user()?.uid ?? "", activeGraph(), requestedAgentTask()] as const,
      ([uid, graph, requested]) => {
        if (!uid || !graph.ready) {
          setSelectedWorkflowId(undefined)
          setSelectedJobId(undefined)
          return
        }
        const kgID = graph.kgID
        if (
          requested?.workflowId &&
          requested.userId === uid &&
          requested.kgID === kgID
        ) {
          setSelectedJobId(undefined)
          setSelectedWorkflowId(requested.workflowId)
          return
        }
        const jobId = selectedAgentTaskForScope(uid, kgID)
        setSelectedWorkflowId(undefined)
        setSelectedJobId(jobId)
      }
    )
  )

  const selectWorkflow = (id: string) => {
    withScrollPreservationSync(() => setSelectedWorkflowId(id))
    scrollSidebarToTop()
  }

  const deselectWorkflow = () => {
    const workflowId = selectedWorkflowId()
    const jobId = selectedJobId()
    withScrollPreservationSync(() => {
      setSelectedWorkflowId(undefined)
      // Clear any background job selection too — both auto-select effects can
      // fire independently, so a running standalone job may have set
      // selectedJobId while the workflow was open. Without this, leaving the
      // workflow detail would drop onto a job detail instead of the list.
      setSelectedJobId(undefined)
    })
    if (activeGraph().ready) {
      dismissAgentTaskSelection(user()?.uid ?? "", activeGraph().kgID, {
        workflowId,
        jobId,
      })
    }
    scrollSidebarToTop()
  }

  // Auto-select a running workflow when one first appears — beats auto-selecting
  // a child job because the workflow view encompasses its children.
  let lastAutoSelectedWorkflowId: string | undefined
  createEffect(
    on(
      () =>
        !workflowsQuery.isLoading &&
        !workflowsQuery.isPending &&
        workflowsQuery.status === "success"
          ? workflowsQuery.data?.workflows
          : undefined,
      (workflows) => {
        if (!workflows) return
        const uid = user()?.uid ?? ""
        const graph = activeGraph()
        if (!shouldAutoSelectAgentTask(uid, graph.kgID, graph.ready)) return
        const running = workflows.find(
          (w) =>
            (w.status === "running" ||
              w.status === "fanning_out" ||
              w.status === "synthesizing") &&
            shouldAutoSelectAgentTask(uid, graph.kgID, graph.ready, {
              workflowId: w.id,
            })
        )
        if (search().trim() || statusFilter() !== "all") {
          // Seen while filtered: count it as handled so clearing the filters
          // does not open it on a later poll.
          if (running) lastAutoSelectedWorkflowId = running.id
          return
        }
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
      () =>
        [
          !query.isLoading && !query.isPending && query.status === "success"
            ? query.data?.jobs
            : undefined,
          !workflowsQuery.isLoading &&
          !workflowsQuery.isPending &&
          workflowsQuery.status === "success"
            ? workflowsQuery.data?.workflows
            : undefined,
        ] as const,
      ([jobs]) => {
        if (!jobs) return
        const uid = user()?.uid ?? ""
        const graph = activeGraph()
        if (!shouldAutoSelectAgentTask(uid, graph.kgID, graph.ready)) return
        // Re-runs when workflows change too, so a job newly absorbed into a
        // workflow is excluded from standalone auto-selection.
        const exclude = workflowJobIds()
        const running = jobs.find(
          (j) =>
            !exclude.has(j.id) &&
            (j.status === "running" || j.status === "pending") &&
            shouldAutoSelectAgentTask(uid, graph.kgID, graph.ready, {
              jobId: j.id,
            })
        )
        if (search().trim() || statusFilter() !== "all") {
          // Same deferred-open guard as the workflow auto-select above.
          if (running) lastAutoSelectedId = running.id
          return
        }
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
    detailQuery.isLoading ||
    detailQuery.isPending ||
    detailQuery.status !== "success"
      ? undefined
      : (detailQuery.data as AgentJob | undefined)
  const selectedWorkflow = (): AgentWorkflow | undefined =>
    workflowDetailQuery.isLoading ||
    workflowDetailQuery.isPending ||
    workflowDetailQuery.status !== "success"
      ? undefined
      : (workflowDetailQuery.data as AgentWorkflow | undefined)

  // Hide jobs that belong to a workflow from the top-level standalone list —
  // they're presented inside the workflow's detail view instead, so the panel
  // stays grouped by user-visible task (one workflow, not N child jobs).
  const workflowJobIds = () => {
    const ids = new Set<string>()
    if (
      workflowsQuery.isLoading ||
      workflowsQuery.isPending ||
      workflowsQuery.status !== "success"
    )
      return ids
    for (const wf of workflowsQuery.data?.workflows ?? []) {
      for (const id of wf.jobIds) ids.add(id)
    }
    return ids
  }
  const standaloneJobs = () => {
    if (query.isLoading || query.isPending || query.status !== "success")
      return []
    const exclude = workflowJobIds()
    return (query.data?.jobs ?? []).filter((j) => !exclude.has(j.id))
  }

  const canMutateJob = (job: AgentJob | undefined) => {
    const graph = activeGraph()
    return !!job && graph.ready && graph.canWrite && job.kgId === graph.kgID
  }
  const canMutateWorkflow = (workflow: AgentWorkflow | undefined) => {
    const graph = activeGraph()
    return (
      !!workflow &&
      graph.ready &&
      graph.canWrite &&
      workflow.kgId === graph.kgID
    )
  }

  const findJob = (jobId: string): AgentJob | undefined =>
    (!query.isLoading && !query.isPending && query.status === "success"
      ? query.data?.jobs
      : undefined
    )?.find((job) => job.id === jobId) ??
    (selectedJobId() === jobId ? selectedJob() : undefined)

  const findWorkflow = (workflowId: string): AgentWorkflow | undefined =>
    (!workflowsQuery.isLoading &&
    !workflowsQuery.isPending &&
    workflowsQuery.status === "success"
      ? workflowsQuery.data?.workflows
      : undefined
    )?.find((workflow) => workflow.id === workflowId) ??
    (selectedWorkflowId() === workflowId ? selectedWorkflow() : undefined)

  const guardedApproveJob = async (jobId: string) => {
    if (!canMutateJob(findJob(jobId))) return
    await approveJob(jobId)
  }
  const guardedCancelJob = async (jobId: string) => {
    if (!canMutateJob(findJob(jobId))) return
    await cancelJob(jobId)
  }
  const guardedApproveWorkflow = async (workflowId: string) => {
    if (!canMutateWorkflow(findWorkflow(workflowId))) return
    await approveWorkflow(workflowId)
  }
  const guardedCancelWorkflow = async (workflowId: string) => {
    if (!canMutateWorkflow(findWorkflow(workflowId))) return
    await cancelWorkflow(workflowId)
  }

  // Deletion is irreversible, so gate it behind the app-wide confirmation
  // dialog — a misclick on the hover trash icon would otherwise nuke the task
  // instantly. The promise resolves once the dialog is SHOWN (not decided):
  // the dialog can also be dismissed via Esc/overlay-click, which fires
  // neither callback, so a promise held open for the decision would leak the
  // caller's acting state. The actual delete (and closing the detail view)
  // happens inside onConfirm.
  const handleDelete = async (jobId: string): Promise<void> => {
    const job = findJob(jobId)
    if (!canMutateJob(job)) return
    const prompt =
      (!query.isLoading && !query.isPending && query.status === "success"
        ? query.data?.jobs
        : undefined
      )?.find((j) => j.id === jobId)?.prompt ??
      (selectedJobId() === jobId ? selectedJob()?.prompt : "")
    showConfirmationDialog({
      title: t(msg("Delete task?")),
      content: (
        <div>
          <div>
            <T>
              This permanently removes the task and its run history. This action
              cannot be undone.
            </T>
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
      confirmLabel: t(msg("Delete")),
      variant: "destructive",
      onConfirm: () => {
        void (async () => {
          // Authorization may have changed while the confirmation dialog was
          // open. Recheck the immutable job scope against fresh graph access.
          if (!canMutateJob(findJob(jobId))) return
          try {
            await deleteJob(jobId)
            // Close the detail view if the deleted job was open in it.
            if (selectedJobId() === jobId) deselectJob()
          } catch (err) {
            toast.error(
              err instanceof Error
                ? err.message
                : t(msg("Failed to delete task"))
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

  return (
    <div ref={containerRef}>
      <Show
        when={
          (selectedJobId() && selectedJob()) ||
          (selectedWorkflowId() && selectedWorkflow())
        }
        fallback={
          <CombinedListView
            createActionTarget={props.createActionTarget}
            statusActionTarget={props.statusActionTarget}
            search={search()}
            onSearch={setSearch}
            statusFilter={statusFilter()}
            onStatusFilter={setStatusFilter}
            jobsQuery={query}
            workflowsQuery={workflowsQuery}
            standaloneJobs={standaloneJobs()}
            canMutateJob={canMutateJob}
            canMutateWorkflow={canMutateWorkflow}
            onSelectJob={selectJob}
            onSelectWorkflow={selectWorkflow}
            onDeleteJob={handleDelete}
            onCancelJob={guardedCancelJob}
            onCancelWorkflow={guardedCancelWorkflow}
            selectedJobId={selectedJobId()}
            selectedWorkflowId={selectedWorkflowId()}
          />
        }
      >
        <Show
          when={selectedWorkflowId() && selectedWorkflow()}
          fallback={
            <AgentJobDetail
              job={selectedJob()!}
              canMutate={canMutateJob(selectedJob())}
              onBack={deselectJob}
              onApprove={guardedApproveJob}
              onDelete={handleDelete}
              onCancel={guardedCancelJob}
            />
          }
        >
          <AgentWorkflowDetail
            workflow={selectedWorkflow()!}
            canMutate={canMutateWorkflow(selectedWorkflow())}
            onBack={deselectWorkflow}
            onApprove={guardedApproveWorkflow}
            onCancel={guardedCancelWorkflow}
            onSelectJob={openJobFromWorkflow}
          />
        </Show>
      </Show>
    </div>
  )
}

function CombinedListView(props: {
  createActionTarget?: HTMLElement
  statusActionTarget?: HTMLElement
  search: string
  onSearch: (value: string) => void
  statusFilter: string
  onStatusFilter: (value: string) => void
  jobsQuery: ReturnType<typeof useAgentJobsList>
  workflowsQuery: ReturnType<typeof useAgentWorkflowsList>
  standaloneJobs: AgentJob[]
  canMutateJob: (job: AgentJob) => boolean
  canMutateWorkflow: (workflow: AgentWorkflow) => boolean
  onSelectJob: (id: string) => void
  onSelectWorkflow: (id: string) => void
  onDeleteJob: (jobId: string) => Promise<void>
  onCancelJob: (jobId: string) => Promise<void>
  onCancelWorkflow: (workflowId: string) => Promise<void>
  selectedJobId?: string
  selectedWorkflowId?: string
}) {
  const t = useT()
  const modal = useModal()
  const openNewAgent = modal.createOpenHandler(ModalId.newAgent)
  // Hide the "New Agent Task" write control on a read-only/subscribed graph —
  // the backend rejects the write anyway, but the affordance shouldn't show
  // (parity with the hidden memory-delete / artifact-publish controls).
  const isWritable = useSelectedKgWritable()
  const workflows = () =>
    props.workflowsQuery.isLoading ||
    props.workflowsQuery.isPending ||
    props.workflowsQuery.status !== "success"
      ? []
      : (props.workflowsQuery.data?.workflows ?? [])
  // Key both <For> lists by stable id (not the workflow/job object), then read
  // the latest object from an id→object map. Background 15s polls parse fresh
  // objects every refetch; keying on object identity would recreate every row's
  // DOM and snap the sidebar list back to the top. Mirrors ServerMessages in
  // ChatFeed.tsx.
  const matchesStatus = (status: string): boolean => {
    if (props.statusFilter === "all") return true
    if (props.statusFilter === "active") {
      return [
        "pending",
        "awaiting_approval",
        "planning",
        "fanning_out",
        "running",
        "synthesizing",
      ].includes(status)
    }
    return status === props.statusFilter
  }
  const matchesSearch = (text: string | null | undefined): boolean =>
    (text ?? "")
      .toLocaleLowerCase()
      .includes(props.search.trim().toLocaleLowerCase())
  const allJobs = () =>
    props.jobsQuery.isPending || props.jobsQuery.status !== "success"
      ? []
      : (props.jobsQuery.data?.jobs ?? [])
  const allJobsById = createMemo(
    () => new Map(allJobs().map((job) => [job.id, job]))
  )
  const filteredWorkflows = createMemo(() =>
    workflows().filter(
      (workflow) =>
        matchesStatus(workflow.status) &&
        (matchesSearch(workflow.goal) ||
          workflow.jobIds.some((jobId) => {
            const job = allJobsById().get(jobId)
            return (
              !!job && (matchesSearch(job.title) || matchesSearch(job.prompt))
            )
          }))
    )
  )
  const filteredJobs = createMemo(() =>
    props.standaloneJobs.filter(
      (job) =>
        matchesStatus(job.status) &&
        (matchesSearch(job.title) || matchesSearch(job.prompt))
    )
  )
  const filtersActive = () =>
    !!props.search.trim() || props.statusFilter !== "all"
  const clearFilters = (): void => {
    props.onSearch("")
    props.onStatusFilter("all")
  }
  const workflowIds = createMemo(() => filteredWorkflows().map((w) => w.id))
  const workflowsById = createMemo(
    () => new Map(workflows().map((w) => [w.id, w]))
  )
  const jobIds = createMemo(() => filteredJobs().map((j) => j.id))
  const jobsById = createMemo(
    () => new Map(props.standaloneJobs.map((j) => [j.id, j]))
  )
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
  let restoreCreateActionFocus = false
  const NewTaskAction = () => {
    let button!: HTMLButtonElement
    onCleanup(() => {
      restoreCreateActionFocus =
        isWritable() && document.activeElement === button
    })
    onMount(() => {
      if (!restoreCreateActionFocus) return
      restoreCreateActionFocus = false
      button.focus({ preventScroll: true })
    })
    return (
      <button
        ref={(element) => (button = element)}
        type="button"
        onClick={openNewAgent}
        class="flex min-h-11 items-center justify-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm! font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        classList={{ "w-full": !props.createActionTarget }}
      >
        <Plus class="h-4 w-4" />
        <T>New Task</T>
      </button>
    )
  }

  const StatusControl = () => (
    <ThemedSelect
      aria-label={t(msg("Task status"))}
      value={props.statusFilter}
      onChange={props.onStatusFilter}
      options={[
        { value: "all", label: t(msg("All statuses")) },
        { value: "active", label: t(msg("Active")) },
        { value: "awaiting_approval", label: t(msg("Needs approval")) },
        { value: "completed", label: t(msg("Completed")) },
        { value: "failed", label: t(msg("Failed")) },
        { value: "cancelled", label: t(msg("Cancelled")) },
      ]}
      class="min-h-11 rounded-lg"
    />
  )

  return (
    <div class="flex flex-col gap-3 p-3 sm:p-4">
      {/* New Task CTA — visible in every layout that mounts the list.
          This button starts a single-shot job or multi-agent workflow.
          The explicit text size must win over V2's inherited button font.
          Hidden on read-only graphs (you can browse the owner's runs, not
          start new ones there). */}
      <Show when={isWritable()}>
        <Show when={props.createActionTarget} fallback={<NewTaskAction />}>
          {(target) => (
            <Portal mount={target()}>
              <NewTaskAction />
            </Portal>
          )}
        </Show>
      </Show>

      <Show when={!bothEmpty() || filtersActive()}>
        <div
          class="flex flex-wrap items-center gap-2"
          role="search"
          aria-label={t(msg("Find tasks"))}
        >
          <label class="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg border border-border bg-background px-3 focus-within:ring-2 focus-within:ring-ring">
            <Search
              class="h-4 w-4 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              type="search"
              value={props.search}
              onInput={(event) => props.onSearch(event.currentTarget.value)}
              placeholder={t(msg("Search recent tasks"))}
              aria-label={t(msg("Search recent tasks"))}
              class="h-11 w-full min-w-0 bg-transparent text-base text-foreground outline-none sm:text-sm"
            />
          </label>
          <Show
            when={props.statusActionTarget}
            fallback={
              <div class="w-44 max-w-full shrink-0">
                <StatusControl />
              </div>
            }
          >
            {(target) => (
              <Portal mount={target()}>
                <StatusControl />
              </Portal>
            )}
          </Show>
          <Show when={filtersActive()}>
            <button
              type="button"
              onClick={clearFilters}
              aria-label={t(msg("Clear task filters"))}
              class="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X class="h-4 w-4" />
            </button>
          </Show>
        </div>
      </Show>

      <Show when={allJobs().length >= 50 || workflows().length >= 50}>
        <p class="text-xs text-muted-foreground">
          {t(msg("Search covers only the task data currently loaded."))}
        </p>
      </Show>

      {/* Task state. Ordered error → loading → empty → content: a failed fetch
          surfaces a retry affordance instead of silently falling through to the
          "no tasks yet" empty state. */}
      <Switch
        fallback={
          <>
            {/* Workflows section */}
            <Show when={workflowIds().length > 0}>
              <h2 class="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <Layers class="h-3 w-3" />
                <T>Multi-step tasks</T>
              </h2>
              <For each={workflowIds()}>
                {(workflowId) => (
                  <AgentWorkflowCard
                    workflow={workflowsById().get(workflowId)!}
                    canMutate={props.canMutateWorkflow(
                      workflowsById().get(workflowId)!
                    )}
                    selected={props.selectedWorkflowId === workflowId}
                    onClick={() => props.onSelectWorkflow(workflowId)}
                    onCancel={props.onCancelWorkflow}
                  />
                )}
              </For>
            </Show>

            {/* Standalone jobs section */}
            <Show when={jobIds().length > 0}>
              <h2 class="mt-2 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <Terminal class="h-3 w-3" />
                <T>Tasks</T>
              </h2>
              <For each={jobIds()}>
                {(jobId) => (
                  <AgentJobCard
                    job={jobsById().get(jobId)!}
                    canMutate={props.canMutateJob(jobsById().get(jobId)!)}
                    selected={props.selectedJobId === jobId}
                    onClick={() => props.onSelectJob(jobId)}
                    onDelete={props.onDeleteJob}
                    onCancel={props.onCancelJob}
                  />
                )}
              </For>
            </Show>
          </>
        }
      >
        <Match when={listError()}>
          <ErrorState
            title={t(msg("Couldn't load tasks"))}
            message={t(
              msg(
                "Something went wrong fetching your tasks. Check your connection and try again."
              )
            )}
            onRetry={retry}
          />
        </Match>

        {/* Loading skeleton (cover the slower of the two queries) */}
        <Match when={listPending()}>
          <div class="flex flex-col gap-3">
            <For each={[1, 2, 3]}>
              {() => (
                <div class="h-24 animate-pulse rounded-xl border border-border/50 bg-muted/10" />
              )}
            </For>
          </div>
        </Match>

        <Match
          when={
            filtersActive() &&
            workflowIds().length === 0 &&
            jobIds().length === 0
          }
        >
          <div class="flex flex-col items-center gap-3 px-4 py-10 text-center">
            <p class="text-sm font-medium text-foreground">
              {t(msg("No matching recent tasks"))}
            </p>
            <button
              type="button"
              onClick={clearFilters}
              class="min-h-11 rounded-lg border border-border px-4 text-sm text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {t(msg("Clear filters"))}
            </button>
          </div>
        </Match>

        {/* Empty state */}
        <Match when={bothEmpty()}>
          <div class="flex flex-col items-center justify-center gap-3 py-12 text-center">
            <Terminal class="h-8 w-8 text-muted-foreground/50" />
            <p class="text-sm text-muted-foreground">
              <T>No tasks yet</T>
            </p>
            <Show
              when={isWritable()}
              fallback={
                <p class="max-w-xs text-[12px] text-muted-foreground/70">
                  <T>This workspace has no tasks to show.</T>
                </p>
              }
            >
              <p class="max-w-xs text-[12px] text-muted-foreground/70">
                <T>Click</T>{" "}
                <span class="font-medium text-foreground">
                  <T>+ New Task</T>
                </span>{" "}
                <T>
                  above, or ask Ditto in chat to run a coding, research, or
                  multi-agent task.
                </T>
              </p>
            </Show>
          </div>
        </Match>
      </Switch>
    </div>
  )
}

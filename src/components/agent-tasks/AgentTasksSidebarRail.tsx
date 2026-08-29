import { createMemo, For, Show } from "solid-js"
import type { AgentJob } from "@/api/agentJobs"
import type { AgentWorkflow } from "@/api/agentWorkflows"
import { V2Icon } from "@/components/v2/V2Brand"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAgentJobsList } from "@/hooks/useAgentJobs"
import {
  requestAgentTask,
  requestedAgentTask,
  selectedAgentTaskForScope,
} from "@/hooks/useAgentTaskNavigation"
import { useAgentWorkflowsList } from "@/hooks/useAgentWorkflows"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT } from "@/i18n"
import { harnessLabel } from "@/lib/harness"

type RailRow =
  | { kind: "job"; id: string; title: string; detail: string; at: number }
  | { kind: "workflow"; id: string; title: string; detail: string; at: number }

const MAX_RAIL_ROWS = 30

const timeOf = (value: string | null | undefined): number => {
  const parsed = value ? Date.parse(value) : NaN
  return Number.isFinite(parsed) ? parsed : 0
}

/**
 * The desktop sidebar rail for the Tasks surface: the list of prior agent
 * tasks (workflows + standalone jobs), so opening a task's detail in the main
 * pane doesn't strand the sidebar empty. Rows navigate through
 * requestAgentTask, the same scoped-request path approval cards use, so the
 * surface's own selection effect stays the single owner of what is open.
 */
export function AgentTasksSidebarRail() {
  const t = useT()
  const { user } = useAuth()
  const activeGraph = useActiveGraphState()
  const jobsQuery = useAgentJobsList()
  const workflowsQuery = useAgentWorkflowsList()

  const workflows = (): AgentWorkflow[] =>
    workflowsQuery.isSuccess ? (workflowsQuery.data?.workflows ?? []) : []
  const jobs = (): AgentJob[] =>
    jobsQuery.isSuccess ? (jobsQuery.data?.jobs ?? []) : []
  const loading = () => jobsQuery.isPending || workflowsQuery.isPending

  const rows = createMemo<RailRow[]>(() => {
    // Jobs owned by a workflow live inside that workflow's detail view; the
    // rail mirrors the main list's grouping (one workflow row, not N children).
    const owned = new Set<string>()
    for (const wf of workflows()) for (const id of wf.jobIds) owned.add(id)

    const merged: RailRow[] = [
      ...workflows().map(
        (wf): RailRow => ({
          kind: "workflow",
          id: wf.id,
          title: wf.goal,
          detail: t(msg("Workflow")),
          at: timeOf(wf.updatedAt) || timeOf(wf.createdAt),
        })
      ),
      ...jobs()
        .filter((job) => !owned.has(job.id))
        .map(
          (job): RailRow => ({
            kind: "job",
            id: job.id,
            title: job.prompt,
            detail: harnessLabel(job.harness),
            at: timeOf(job.updatedAt) || timeOf(job.createdAt),
          })
        ),
    ]
    return merged.sort((a, b) => b.at - a.at).slice(0, MAX_RAIL_ROWS)
  })

  const activeTarget = () => {
    const request = requestedAgentTask()
    const uid = user()?.uid ?? ""
    const graph = activeGraph()
    if (!uid || !graph.ready) return undefined
    if (request && request.userId === uid && request.kgID === graph.kgID) {
      return request.workflowId
        ? { kind: "workflow" as const, id: request.workflowId }
        : { kind: "job" as const, id: request.jobId }
    }
    const restored = selectedAgentTaskForScope(uid, graph.kgID)
    return restored ? { kind: "job" as const, id: restored } : undefined
  }

  const isActive = (row: RailRow): boolean => {
    const target = activeTarget()
    return !!target && target.kind === row.kind && target.id === row.id
  }

  const openRow = (row: RailRow) => {
    const uid = user()?.uid ?? ""
    const graph = activeGraph()
    if (!uid || !graph.ready) return
    if (row.kind === "workflow") {
      requestAgentTask({
        jobId: "",
        workflowId: row.id,
        userId: uid,
        kgID: graph.kgID,
      })
      return
    }
    requestAgentTask({ jobId: row.id, userId: uid, kgID: graph.kgID })
  }

  return (
    <section
      class="v2-files-sidebar-directory"
      aria-label={t(msg("Tasks sidebar"))}
    >
      <span class="v2-files-sidebar-eyebrow">
        <T>Tasks</T>
      </span>
      <nav class="v2-files-sidebar-list" aria-label={t(msg("Agent tasks"))}>
        <For each={rows()}>
          {(row) => (
            <button
              type="button"
              class="v2-files-sidebar-folder"
              classList={{ "is-selected": isActive(row) }}
              aria-current={isActive(row) ? "page" : undefined}
              aria-pressed={isActive(row)}
              onClick={() => openRow(row)}
            >
              <V2Icon name={row.kind === "workflow" ? "bolt" : "code-mode"} />
              <span>{row.title}</span>
              <small>{row.detail}</small>
            </button>
          )}
        </For>
        <Show when={!loading() && rows().length === 0}>
          <p class="v2-files-sidebar-empty">
            <T>No agent tasks yet.</T>
          </p>
        </Show>
      </nav>
    </section>
  )
}

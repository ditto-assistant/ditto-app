import { queryData } from "@/lib/queryData"
import { createMemo } from "solid-js"
import {
  AgentWorkflowListResponseSchema,
  AgentWorkflowSchema,
  type AgentWorkflowStatus,
  approveAgentWorkflow,
  cancelAgentWorkflow,
} from "@/api/agentWorkflows"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { queryClient } from "@/lib/queryClient"
import { useDittoQuery } from "@/lib/useDittoQuery"

const RUNNING_STATUSES: AgentWorkflowStatus[] = [
  "planning",
  "awaiting_approval",
  "fanning_out",
  "running",
  "synthesizing",
]
const WORKFLOW_LIST_STALE_TIME_MS = 10_000

/** List agent workflows for the authenticated user, with optional status filter. */
export function useAgentWorkflowsList(
  status?: () => AgentWorkflowStatus | undefined
) {
  // The active graph ("" = main). Scopes the list to the active workspace and,
  // for a subscribed/shared graph, surfaces the OWNER's runs (read-only).
  const activeKgID = useActiveGraphKgID()
  return useDittoQuery({
    queryKey: () => ["agent-workflows", status?.() ?? "all", activeKgID()],
    url: (userId) => {
      const params = new URLSearchParams()
      const s = status?.()
      if (s) params.set("status", s)
      params.set("limit", "50")
      const kg = activeKgID()
      if (kg) params.set("kg", kg)
      const qs = params.toString()
      return `/api/v2/users/${userId}/agent/workflows${qs ? `?${qs}` : ""}`
    },
    schema: AgentWorkflowListResponseSchema,
    enabled: () => activeKgID() !== undefined,
    refetchInterval: 15_000,
    // Match agent jobs: avoid remount/refetch bursts while the poll keeps the
    // surface fresh enough for active workflow badges.
    staleTime: WORKFLOW_LIST_STALE_TIME_MS,
  })
}

/** Get a single agent workflow by ID, polling tightly while not terminal unless disabled. */
export function useAgentWorkflowDetail(
  workflowId: () => string | undefined,
  options: { poll?: boolean } = {}
) {
  const poll = options.poll ?? true
  const activeKgID = useActiveGraphKgID()
  const query = useDittoQuery({
    // Reactive key (see useAgentJobDetail): tracks workflowId() so a card that
    // transitions decided → actionable can't collide on a stale shared key.
    queryKey: () => ["agent-workflow", workflowId() ?? "", activeKgID()],
    url: (userId) =>
      `/api/v2/users/${userId}/agent/workflows/${workflowId()}${activeKgID() ? `?kg=${encodeURIComponent(activeKgID()!)}` : ""}`,
    schema: AgentWorkflowSchema,
    enabled: () => !!workflowId() && activeKgID() !== undefined,
    // Poll tightly while in flight, then stop — a completed/failed/cancelled
    // workflow is immutable, so polling it forever is wasted refetches. Chat
    // approval cards pass `poll: false` and receive live updates over WebSocket.
    refetchInterval: poll
      ? (q) => {
          const status = q.state.data?.status
          return status && isWorkflowRunning(status) ? 3_000 : false
        }
      : false,
    staleTime: 0,
    refetchOnWindowFocus: (q) => {
      const status = q.state.data?.status
      return status ? isWorkflowRunning(status) : false
    },
  })
  return query
}

/** Lightweight count of active workflows for an "any in flight" badge. */
export function useRunningWorkflowCount() {
  const query = useAgentWorkflowsList()
  const count = createMemo(() => {
    if (query.isPending) return 0
    const list = queryData(query)?.workflows ?? []
    return list.filter((w) =>
      RUNNING_STATUSES.includes(w.status as AgentWorkflowStatus)
    ).length
  })
  return { count, isLoading: () => query.isPending }
}

function invalidateAgentWorkflowQueries() {
  queryClient.invalidateQueries({ queryKey: ["agent-workflows"] })
  queryClient.invalidateQueries({ queryKey: ["agent-workflow"] })
  // Cancelling a workflow also cancels child jobs — refresh those too.
  queryClient.invalidateQueries({ queryKey: ["agent-jobs"] })
  queryClient.invalidateQueries({ queryKey: ["agent-job"] })
}

/** Cancel a workflow. Backend cascades cancellation to child agent jobs. */
export function useAgentWorkflowActions() {
  const { user } = useAuth()

  const doApprove = async (workflowId: string) => {
    const uid = user()?.uid
    if (!uid) return
    // Invalidate regardless of outcome so the caller re-resolves to the real
    // status instead of leaving a stale Approve button on an already-decided
    // workflow.
    try {
      const result = await approveAgentWorkflow(uid, workflowId)
      if (result.err) throw result.err
    } finally {
      invalidateAgentWorkflowQueries()
    }
  }

  const doCancel = async (workflowId: string) => {
    const uid = user()?.uid
    if (!uid) return
    const result = await cancelAgentWorkflow(uid, workflowId)
    if (result.err) throw result.err
    invalidateAgentWorkflowQueries()
  }

  return { approveWorkflow: doApprove, cancelWorkflow: doCancel }
}

/** Set of statuses that mean "the workflow is still in flight". */
export function isWorkflowRunning(status: AgentWorkflowStatus): boolean {
  return RUNNING_STATUSES.includes(status)
}

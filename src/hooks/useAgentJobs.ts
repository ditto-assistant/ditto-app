import { createMemo } from "solid-js"
import {
  AgentJobEventsResponseSchema,
  AgentJobListResponseSchema,
  AgentJobSchema,
  type AgentJobStatus,
  approveAgentJob,
  cancelAgentJob,
  deleteAgentJob,
} from "@/api/agentJobs"
import { useAuth } from "@/hooks/useAuth"
import { queryClient } from "@/lib/queryClient"
import { useDittoQuery } from "@/lib/useDittoQuery"

/** List agent jobs for the authenticated user, with optional status filter. */
export function useAgentJobsList(status?: () => AgentJobStatus | undefined) {
  const query = useDittoQuery({
    queryKey: ["agent-jobs", status?.() ?? "all"],
    url: (userId) => {
      const params = new URLSearchParams()
      const s = status?.()
      if (s) params.set("status", s)
      params.set("limit", "50")
      const qs = params.toString()
      return `/api/v2/users/${userId}/agent/jobs${qs ? `?${qs}` : ""}`
    },
    schema: AgentJobListResponseSchema,
    refetchInterval: 15_000,
    staleTime: 0,
  })
  return query
}

/** Get a single agent job by ID, polling until it reaches a terminal state. */
export function useAgentJobDetail(jobId: () => string | undefined) {
  return useDittoQuery({
    // Reactive key: jobId() flips from "" to the real id when an approval card
    // transitions decided → actionable, so the key must track it or two cards
    // would share the stale ["agent-job", ""] entry and bleed data.
    queryKey: () => ["agent-job", jobId() ?? ""],
    url: (userId) => `/api/v2/users/${userId}/agent/jobs/${jobId()}`,
    schema: AgentJobSchema,
    enabled: () => !!jobId(),
    // Poll while the job can still change, then stop — a
    // completed/failed/cancelled job is immutable, so polling it forever (e.g.
    // one poller per stale approval card in an open chat) is wasted refetches.
    refetchInterval: (q) => {
      const status = q.state.data?.status
      const terminal =
        status === "completed" || status === "failed" || status === "cancelled"
      return terminal ? false : 5_000
    },
    staleTime: 0,
  })
}

/** Lightweight hook returning the count of running agent jobs (for sidebar badge). */
export function useRunningJobCount() {
  // Count running AND pending jobs: with background dispatch a freshly
  // approved/created job sits briefly in `pending` before flipping to
  // `running`, and the sidebar badge should reflect it immediately.
  const running = useAgentJobsList(() => "running" as AgentJobStatus)
  const pending = useAgentJobsList(() => "pending" as AgentJobStatus)
  const count = createMemo(() => {
    const r = running.isPending ? 0 : (running.data?.total ?? 0)
    const p = pending.isPending ? 0 : (pending.data?.total ?? 0)
    return r + p
  })
  const hasAnyJobs = createMemo(() => count() > 0)
  return {
    count,
    hasAnyJobs,
    isLoading: () => running.isPending || pending.isPending,
  }
}

/** Fetch events for an agent job, polling while the job is running. */
export function useAgentJobEvents(
  jobId: () => string | undefined,
  isRunning: () => boolean
) {
  return useDittoQuery({
    queryKey: () => ["agent-job-events", jobId() ?? ""],
    url: (userId) => `/api/v2/users/${userId}/agent/jobs/${jobId()}/events`,
    schema: AgentJobEventsResponseSchema,
    enabled: () => !!jobId(),
    refetchInterval: () => (isRunning() ? 3_000 : false),
    staleTime: 1_000,
  })
}

function invalidateAgentJobQueries() {
  queryClient.invalidateQueries({ queryKey: ["agent-jobs"] })
  queryClient.invalidateQueries({ queryKey: ["agent-job"] })
}

/** Hook providing approve, delete and cancel actions for agent jobs. */
export function useAgentJobActions() {
  const { user } = useAuth()

  const doApprove = async (jobId: string) => {
    const uid = user()?.uid
    if (!uid) return
    // Invalidate even on failure so the caller re-resolves to the real status
    // (e.g. the job is already running because another device approved it)
    // instead of leaving a stale Approve button.
    try {
      await approveAgentJob(uid, jobId)
    } finally {
      invalidateAgentJobQueries()
    }
  }

  const doDelete = async (jobId: string) => {
    const uid = user()?.uid
    if (!uid) return
    await deleteAgentJob(uid, jobId)
    invalidateAgentJobQueries()
  }

  const doCancel = async (jobId: string) => {
    const uid = user()?.uid
    if (!uid) return
    await cancelAgentJob(uid, jobId)
    invalidateAgentJobQueries()
  }

  return { approveJob: doApprove, deleteJob: doDelete, cancelJob: doCancel }
}

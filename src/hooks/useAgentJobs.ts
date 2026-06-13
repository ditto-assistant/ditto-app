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
    // Job lifecycle updates arrive over the agent chat websocket
    // (see SendMessage's upsertAgentJob/removeAgentJob), so no polling.
    refetchInterval: false,
    staleTime: Number.POSITIVE_INFINITY,
  })
  return query
}

/** Get a single agent job by ID; updates arrive over the websocket. */
export function useAgentJobDetail(jobId: () => string | undefined) {
  return useDittoQuery({
    // Reactive key: jobId() flips from "" to the real id when an approval card
    // transitions decided → actionable, so the key must track it or two cards
    // would share the stale ["agent-job", ""] entry and bleed data.
    queryKey: () => ["agent-job", jobId() ?? ""],
    url: (userId) => `/api/v2/users/${userId}/agent/jobs/${jobId()}`,
    schema: AgentJobSchema,
    enabled: () => !!jobId(),
    // Status changes are pushed over the agent chat websocket, so polling here
    // (e.g. one poller per approval card in an open chat) is wasted refetches.
    refetchInterval: false,
    staleTime: Number.POSITIVE_INFINITY,
  })
}

/** Lightweight hook returning the count of running agent jobs (for sidebar badge). */
export function useRunningJobCount() {
  const query = useAgentJobsList(() => "running" as AgentJobStatus)
  const count = createMemo(() =>
    query.isPending ? 0 : (query.data?.total ?? 0)
  )
  const hasAnyJobs = createMemo(() =>
    query.isPending ? false : (query.data?.total ?? 0) > 0
  )
  return { count, hasAnyJobs, isLoading: () => query.isPending }
}

/** Fetch events for an agent job; live events arrive over the websocket. */
export function useAgentJobEvents(
  jobId: () => string | undefined,
  isRunning: () => boolean
) {
  return useDittoQuery({
    queryKey: () => ["agent-job-events", jobId() ?? ""],
    url: (userId) => `/api/v2/users/${userId}/agent/jobs/${jobId()}/events`,
    schema: AgentJobEventsResponseSchema,
    enabled: () => !!jobId(),
    // Events are appended over the agent chat websocket; keep a short
    // staleTime while running so a remount refetches any gap.
    refetchInterval: false,
    staleTime: isRunning() ? 1_000 : Number.POSITIVE_INFINITY,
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

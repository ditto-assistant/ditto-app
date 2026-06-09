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

/** Get a single agent job by ID, polling when running. */
export function useAgentJobDetail(jobId: () => string | undefined) {
  return useDittoQuery({
    queryKey: ["agent-job", jobId() ?? ""],
    url: (userId) => `/api/v2/users/${userId}/agent/jobs/${jobId()}`,
    schema: AgentJobSchema,
    enabled: () => !!jobId(),
    refetchInterval: 5_000,
    staleTime: 0,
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

/** Fetch events for an agent job, polling while the job is running. */
export function useAgentJobEvents(
  jobId: () => string | undefined,
  isRunning: () => boolean
) {
  return useDittoQuery({
    queryKey: ["agent-job-events", jobId() ?? ""],
    url: (userId) => `/api/v2/users/${userId}/agent/jobs/${jobId()}/events`,
    schema: AgentJobEventsResponseSchema,
    enabled: () => !!jobId(),
    refetchInterval: isRunning() ? 3_000 : false,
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
    await approveAgentJob(uid, jobId)
    invalidateAgentJobQueries()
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

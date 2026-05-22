import { createMemo } from "solid-js"
import {
  type AgentJobListResponse,
  AgentJobListResponseSchema,
  AgentJobSchema,
  type AgentJobStatus,
} from "@/api/agentJobs"
import { useDittoQuery } from "@/lib/useDittoQuery"

const EMPTY_LIST: AgentJobListResponse = { jobs: [], total: 0 }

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
    staleTime: 5_000,
    fallback: EMPTY_LIST,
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
    staleTime: 2_000,
  })
}

/** Lightweight hook returning the count of running agent jobs (for sidebar badge). */
export function useRunningJobCount() {
  const query = useAgentJobsList(() => "running" as AgentJobStatus)
  const count = createMemo(() => query.data?.total ?? 0)
  const hasAnyJobs = createMemo(() => (query.data?.total ?? 0) > 0)
  return { count, hasAnyJobs, isLoading: () => query.isPending }
}

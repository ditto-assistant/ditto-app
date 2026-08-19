import type { AgentJobStatus } from "@/api/agentJobs"

const EXECUTING_JOB_STATUSES = new Set<AgentJobStatus>(["pending", "running"])

/**
 * Show the foreground-only native presentation once when a task starts
 * executing. Initial hydration is intentionally silent so reopening Ditto
 * doesn't replay every already-active job.
 */
export function shouldPresentDittoJobStart(
  previousStatus: AgentJobStatus | undefined,
  nextStatus: AgentJobStatus,
  hasHydratedJobs: boolean
): boolean {
  if (!hasHydratedJobs || !EXECUTING_JOB_STATUSES.has(nextStatus)) return false
  return !previousStatus || !EXECUTING_JOB_STATUSES.has(previousStatus)
}

import type { AgentJob, AgentJobStatus } from "@/api/agentJobs"

const EXECUTING_JOB_STATUSES = new Set<AgentJobStatus>(["pending", "running"])

export interface DittoJobStartAnnouncement {
  jobID: string
  status: AgentJobStatus
  job?: AgentJob
}

type DittoJobStartListener = (start: DittoJobStartAnnouncement) => void

const jobStartListeners = new Set<DittoJobStartListener>()

export function announceDittoJobStart(
  jobID: string,
  status: AgentJobStatus = "pending",
  job?: AgentJob
): void {
  if (!jobID || !EXECUTING_JOB_STATUSES.has(status)) return
  const announcement = { jobID, status, job }
  for (const listener of jobStartListeners) listener(announcement)
}

export function listenForDittoJobStarts(
  listener: DittoJobStartListener
): () => void {
  jobStartListeners.add(listener)
  return () => jobStartListeners.delete(listener)
}

/**
 * Show the foreground-only native presentation once when a task starts
 * executing. Initial hydration is intentionally silent so reopening Ditto
 * doesn't replay every already-active job.
 */
export function shouldPresentDittoJobStart(
  previousStatus: AgentJobStatus | undefined,
  nextStatus: AgentJobStatus,
  hasHydratedJobs: boolean,
  explicitlyStarted = false
): boolean {
  if (!EXECUTING_JOB_STATUSES.has(nextStatus)) return false
  if (explicitlyStarted) return true
  if (!hasHydratedJobs) return false
  return !previousStatus || !EXECUTING_JOB_STATUSES.has(previousStatus)
}

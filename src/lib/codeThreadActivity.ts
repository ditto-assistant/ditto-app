import { listAgentJobs } from "@/api/agentJobs"
import { rememberCodeThread } from "@/lib/codeThreads"

export type CodeThreadActivityProbe =
  | { state: "active"; jobId: string; createdAt: string }
  | { state: "idle" }
  | { state: "unknown" }

const ACTIVE_CODE_JOB_STATUSES = ["running", "pending"] as const
const ACTIVE_JOB_PAGE_SIZE = 50
export const DEFAULT_ACTIVE_CODE_JOB_MAX_PAGES = 4

/**
 * Bounded live check for whether a Code thread currently has a running or
 * pending agent job. Queries only active statuses (never scanning terminal
 * job history), stops as soon as a matching active job is found, and returns
 * "unknown" if pagination hits maxPages without exhausting so callers preserve
 * waiting state instead of falsely settling an active run.
 */
export async function probeCodeThreadActivity(
  userId: string,
  threadId: string,
  kg = "",
  options?: { maxPages?: number }
): Promise<CodeThreadActivityProbe> {
  if (!userId || !threadId) return { state: "idle" }
  const maxPages = Math.max(
    1,
    options?.maxPages ?? DEFAULT_ACTIVE_CODE_JOB_MAX_PAGES
  )
  for (const status of ACTIVE_CODE_JOB_STATUSES) {
    let offset = 0
    let exhausted = false
    for (let pageIndex = 0; pageIndex < maxPages; pageIndex += 1) {
      const page = await listAgentJobs(userId, {
        status,
        limit: ACTIVE_JOB_PAGE_SIZE,
        offset,
        kg,
      })
      const active = page.jobs
        .filter(
          (job) =>
            job.threadId === threadId &&
            (job.status === "pending" || job.status === "running")
        )
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0]
      if (active) {
        rememberCodeThread(threadId, active.id, active.createdAt)
        return {
          state: "active",
          jobId: active.id,
          createdAt: active.createdAt,
        }
      }
      if (page.jobs.length < ACTIVE_JOB_PAGE_SIZE) {
        exhausted = true
        break
      }
      offset += ACTIVE_JOB_PAGE_SIZE
    }
    if (!exhausted) {
      return { state: "unknown" }
    }
  }
  return { state: "idle" }
}

import type {
  AgentWorkflow,
  AgentWorkflowJob,
  WorkflowSubTask,
} from "@/api/agentWorkflows"
import type { TaskPartStatus } from "./StatusBadge"

export interface WorkflowPart {
  task: WorkflowSubTask
  jobId?: string
  /** Left out when nothing is known about it, such as before approval. */
  status?: TaskPartStatus
  /** What it has cost so far. Left out while only the estimate is known. */
  spentMillicents?: number
}

/**
 * The parts of a multi-step task, each with the job that does it. A part that
 * couldn't start has no job and leaves no gap in `jobIds`, so the jobs are
 * matched by label. Only a server that doesn't send `jobs` is read by position.
 */
export function workflowParts(workflow: AgentWorkflow): WorkflowPart[] {
  const tasks = workflow.plan?.subTasks ?? []
  const jobs = workflow.jobs ?? (workflow.jobIds.length === 0 ? [] : undefined)
  if (!jobs) {
    return tasks.map((task, i) => ({ task, jobId: workflow.jobIds[i] }))
  }
  const unclaimed = [...jobs]
  return tasks.map((task) => {
    const at = unclaimed.findIndex((job) => job.label === task.label)
    if (at < 0) return { task, status: statusWithoutJob(workflow, jobs.length) }
    const [job] = unclaimed.splice(at, 1)
    return {
      task,
      jobId: job.id,
      status: job.status,
      spentMillicents:
        job.actualMillicents > 0 || hasEnded(job)
          ? job.actualMillicents
          : undefined,
    }
  })
}

function hasEnded(job: AgentWorkflowJob): boolean {
  return (
    job.status === "completed" ||
    job.status === "failed" ||
    job.status === "cancelled"
  )
}

function statusWithoutJob(
  workflow: AgentWorkflow,
  jobCount: number
): TaskPartStatus | undefined {
  // A job that was deleted, or that this person may not see, did start. Which
  // part it belongs to isn't known.
  if (jobCount < workflow.jobIds.length) return undefined
  switch (workflow.status) {
    case "planning":
    case "awaiting_approval":
      return undefined
    case "fanning_out":
    case "running":
      return "pending"
    default:
      return "not_started"
  }
}

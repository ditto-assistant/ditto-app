import { createSignal } from "solid-js"
import { requestAgentTasks } from "@/hooks/useHomeScreen"

export interface AgentTaskTarget {
  jobId: string
  /** Selects a workflow instead of a standalone job. Not persisted. */
  workflowId?: string
  userId: string
  kgID: string
}

const [requestedTask, setRequestedTask] = createSignal<AgentTaskTarget | null>(
  null,
  { equals: false }
)

const storageKey = (userId: string, kgID: string) =>
  `tasks:selected:${encodeURIComponent(userId)}:${encodeURIComponent(kgID || "main")}`

export const requestedAgentTask = requestedTask

export function requestAgentTask(target: AgentTaskTarget) {
  if ((!target.jobId && !target.workflowId) || !target.userId) return
  setRequestedTask(target)
  if (!target.jobId) {
    // Workflow selection is a live request only — the sessionStorage slot
    // stays reserved for job ids, which is all the restore path understands.
    requestAgentTasks()
    return
  }
  try {
    sessionStorage.setItem(storageKey(target.userId, target.kgID), target.jobId)
  } catch {
    // Storage can be unavailable in private/embedded browser contexts. The
    // in-memory request still provides exact selection for this session.
  }
  requestAgentTasks()
}

export function selectedAgentTaskForScope(
  userId: string,
  kgID: string
): string | undefined {
  const request = requestedTask()
  if (request?.userId === userId && request.kgID === kgID && request.jobId)
    return request.jobId
  try {
    return sessionStorage.getItem(storageKey(userId, kgID)) || undefined
  } catch {
    return undefined
  }
}

export function hasExplicitAgentTaskForScope(userId: string, kgID: string) {
  return !!selectedAgentTaskForScope(userId, kgID)
}

export function shouldAutoSelectAgentTask(
  userId: string,
  kgID: string,
  graphReady: boolean
) {
  return graphReady && !hasExplicitAgentTaskForScope(userId, kgID)
}

export function rememberSelectedAgentTask(
  userId: string,
  kgID: string,
  jobId?: string
) {
  if (!userId) return
  const request = requestedTask()
  if (jobId) {
    setRequestedTask({ jobId, userId, kgID })
  } else if (request?.userId === userId && request.kgID === kgID) {
    setRequestedTask(null)
  }
  try {
    if (jobId) sessionStorage.setItem(storageKey(userId, kgID), jobId)
    else sessionStorage.removeItem(storageKey(userId, kgID))
  } catch {
    // Selection persistence is progressive enhancement.
  }
}

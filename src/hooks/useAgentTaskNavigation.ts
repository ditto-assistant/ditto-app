import { createSignal } from "solid-js"
import { requestAgentTasks } from "@/hooks/useHomeScreen"
import { setRightSidebarOpen } from "@/hooks/useArtifactViewer"
import { runAfterSurfaceLeave } from "@/lib/surfaceLeaveGuard"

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

type AgentTaskSelection = { jobId?: string; workflowId?: string }
const selectionKeys = (selection: AgentTaskSelection): string[] => [
  ...(selection.jobId ? [`job:${selection.jobId}`] : []),
  ...(selection.workflowId ? [`workflow:${selection.workflowId}`] : []),
]
// A surface remount must not undo Back. Keep explicit dismissals for this
// app session, scoped like selection, without making a dismissal itself
// trigger the background auto-selection effects.
const dismissedTasks = new Map<string, Set<string>>()

export const requestedAgentTask = requestedTask

/** Every task entry point opens the same Tasks destination in Folders. */
export function requestAgentTasksContextual(): void {
  runAfterSurfaceLeave(() => {
    requestAgentTasks()
    setRightSidebarOpen(false)
  })
}

export function requestAgentTask(target: AgentTaskTarget) {
  if ((!target.jobId && !target.workflowId) || !target.userId) return
  runAfterSurfaceLeave(() => {
    setRequestedTask(target)
    if (target.jobId) {
      try {
        sessionStorage.setItem(
          storageKey(target.userId, target.kgID),
          target.jobId
        )
      } catch {
        // The in-memory request preserves selection if storage is unavailable.
      }
    }
    // Workflow requests stay in memory; persisted restoration uses job IDs.
    requestAgentTasks()
    setRightSidebarOpen(false)
  })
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
  const request = requestedTask()
  return (
    !!(
      request?.workflowId &&
      request.userId === userId &&
      request.kgID === kgID
    ) || !!selectedAgentTaskForScope(userId, kgID)
  )
}

export function shouldAutoSelectAgentTask(
  userId: string,
  kgID: string,
  graphReady: boolean,
  selection?: AgentTaskSelection
) {
  return (
    graphReady &&
    !hasExplicitAgentTaskForScope(userId, kgID) &&
    (!selection ||
      !selectionKeys(selection).some((id) =>
        dismissedTasks.get(storageKey(userId, kgID))?.has(id)
      ))
  )
}

export function dismissAgentTaskSelection(
  userId: string,
  kgID: string,
  selection: AgentTaskSelection
) {
  if (!userId) return
  const key = storageKey(userId, kgID)
  const dismissed = dismissedTasks.get(key) ?? new Set<string>()
  for (const id of selectionKeys(selection)) dismissed.add(id)
  dismissedTasks.set(key, dismissed)
  // This also clears an explicit workflow request; otherwise the restore
  // effect selects it again after a scope refresh or a Tasks remount.
  rememberSelectedAgentTask(userId, kgID)
}

export function rememberSelectedAgentTask(
  userId: string,
  kgID: string,
  jobId?: string
) {
  if (!userId) return
  const request = requestedTask()
  try {
    if (jobId) sessionStorage.setItem(storageKey(userId, kgID), jobId)
    else sessionStorage.removeItem(storageKey(userId, kgID))
  } catch {
    // Selection persistence is progressive enhancement.
  }
  // Observers run when the request changes. Clear the persisted selection
  // first so Back cannot immediately restore the task it just dismissed.
  if (jobId) {
    setRequestedTask({ jobId, userId, kgID })
  } else if (request?.userId === userId && request.kgID === kgID) {
    setRequestedTask(null)
  }
}

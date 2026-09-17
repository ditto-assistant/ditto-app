import { createSignal } from "solid-js"
import { mainSurface, requestAgentTasks } from "@/hooks/useHomeScreen"
import { setRightPaneTab, setRightSidebarOpen } from "@/hooks/useArtifactViewer"
import { withScrollPreservationSync } from "@/lib/scroll-preservation"
import { V2_DESKTOP_MEDIA_QUERY } from "@/lib/v2Shell"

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

const shouldUseContextPane = (): boolean => {
  if (
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function" ||
    !window.matchMedia(V2_DESKTOP_MEDIA_QUERY).matches
  ) {
    return false
  }
  const surface = mainSurface()
  return surface === "chat" || surface === "new-chat"
}

export function requestAgentTasksContextual(): void {
  if (!shouldUseContextPane()) {
    setRightSidebarOpen(false)
    requestAgentTasks()
    return
  }

  withScrollPreservationSync(() => {
    setRightPaneTab("agent-tasks")
    setRightSidebarOpen(true)
  })
}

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
  requestAgentTasksContextual()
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

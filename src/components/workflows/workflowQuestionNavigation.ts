import { notificationScopeUserId } from "@/components/notifications/notificationList"
import { requestThread, type RequestedThread } from "@/hooks/useHomeScreen"

/** Follow the same graph switch and leave guards as other thread links. */
export function requestWorkflowQuestion(
  target: RequestedThread,
  runId: string,
  stepRunId: string,
  pairId?: string
) {
  const uid = notificationScopeUserId()
  if (!uid || !pairId || !stepRunId || !runId) return
  requestThread({
    graphId: target.graphId,
    sessionId: target.sessionId,
    question: { uid, runId, stepRunId, pairId },
  })
}

import { notificationScopeUserId } from "@/components/notifications/notificationList"
import {
  consumeRequestedThreadForScope,
  requestedThread,
  requestThread,
  type RequestedThread,
} from "@/hooks/useHomeScreen"

/** Follow the same graph switch and leave guards as other thread links. */
export function requestWorkflowQuestion(
  target: RequestedThread,
  runId: string,
  stepRunId: string,
  pairId?: string
) {
  const uid = notificationScopeUserId()
  if (!uid || !stepRunId || !runId) return
  requestThread({
    graphId: target.graphId,
    sessionId: target.sessionId,
    ...(pairId ? { question: { uid, runId, stepRunId, pairId } } : {}),
  })
}

/** Hold a scoped jump through auth hydration. Discard it on an account change. */
export function consumeChatThreadRequest(
  kgID: string | undefined,
  uid: string | undefined
) {
  if (!uid && requestedThread()?.question) return null
  const target = consumeRequestedThreadForScope(kgID)
  return target?.question && target.question.uid !== uid ? null : target
}

/** One explicit jump may wait through the switch from the previous thread.
 * Leaving the destination while its history is loading abandons that jump. */
export function deferQuestionJump(target: RequestedThread, from: string) {
  const question = target.question
  if (!question) return null
  const destination = `${question.uid}:${target.graphId}:${target.sessionId}`
  let arrived = from === destination
  return {
    question,
    action(scope: string, ready: boolean) {
      if (scope !== destination)
        return !arrived && scope === from ? "wait" : "cancel"
      arrived = true
      return ready ? "jump" : "wait"
    },
  }
}

import type { QueryClient } from "@tanstack/solid-query"
import { notificationScopeUserId } from "@/components/notifications/notificationList"
import {
  consumeRequestedThreadForScope,
  requestedThread,
  type RequestedThread,
  requestThread,
} from "@/hooks/useHomeScreen"

// A second device can launch a saved card while this transcript stays
// mounted. Opening the alert must not depend on a focus or reconnect event.
export async function refreshAuthoringRunsAtPair(
  client: QueryClient,
  uid: string,
  pair: HTMLElement
) {
  const keys = new Set(
    Array.from(
      pair.querySelectorAll<HTMLElement>("[data-workflow-authoring-key]"),
      (card) => card.dataset.workflowAuthoringKey
    )
  )
  await Promise.all(
    Array.from(keys, (key) => {
      if (!key?.startsWith("workflow-authoring:")) return
      return client.refetchQueries(
        {
          queryKey: ["chat-card-status", uid, key],
          exact: true,
          type: "active",
        },
        { cancelRefetch: false }
      )
    })
  )
}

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

/** Open the chat at the card that asks for this approval. */
export function requestApprovalCard(
  target: RequestedThread,
  approvalId: string,
  pairId: string
) {
  const uid = notificationScopeUserId()
  if (!uid || !approvalId || !pairId) return
  requestThread({
    graphId: target.graphId,
    sessionId: target.sessionId,
    question: { uid, approvalId, pairId },
  })
}

/**
 * Open the chat at one of its messages, and the question card in it if one is
 * named. False when it couldn't be asked for.
 */
export function requestChatMessage(
  target: RequestedThread,
  pairId: string,
  cardUI?: string
): boolean {
  const uid = notificationScopeUserId()
  if (!uid || !pairId) return false
  requestThread({
    graphId: target.graphId,
    sessionId: target.sessionId,
    message: { uid, pairId, ...(cardUI ? { cardUI } : {}) },
  })
  return true
}

/** Where a jump to an approval ends in the turn that holds it. */
export function approvalJumpTarget(
  pair: HTMLElement,
  approvalId: string
): HTMLElement {
  const card = Array.from(
    pair.querySelectorAll<HTMLElement>("[data-tool-approval]")
  ).find((el) => el.dataset.toolApproval === approvalId)
  // Why it is open again can be far below the top of a long card.
  return (
    card?.querySelector<HTMLElement>("[data-tool-approval-reason]") ??
    card ??
    pair
  )
}

/** Whether something nearer may still appear than what a jump has found. */
export function mayFindNearer(
  el: HTMLElement | null,
  approvalId: string | undefined
): boolean {
  if (!el) return false
  // A turn whose card is still loading, whatever else it holds.
  if (el.matches(".message-pair")) return true
  if (!approvalId) return false
  // A settled approval has no reason to wait for.
  const settled = "[data-tool-approval-settled]"
  return (
    !el.matches(`[data-tool-approval-reason], ${settled}`) &&
    !el.querySelector(settled)
  )
}

/** Hold a scoped jump through auth hydration. Discard it on an account change. */
export function consumeChatThreadRequest(
  kgID: string | undefined,
  uid: string | undefined
) {
  const place = (thread: RequestedThread | null) =>
    thread?.question ?? thread?.message
  if (!uid && place(requestedThread())) return null
  const target = consumeRequestedThreadForScope(kgID)
  const at = place(target)
  return at && at.uid !== uid ? null : target
}

/** One explicit jump may wait through the switch from the previous thread.
 * Leaving the destination while its history is loading abandons that jump. */
export function deferQuestionJump(target: RequestedThread, from: string) {
  const question = target.question
  const at = question ?? target.message
  if (!at) return null
  const destination = `${at.uid}:${target.graphId}:${target.sessionId}`
  let arrived = from === destination
  return {
    question,
    pairId: at.pairId,
    cardUI: question ? undefined : target.message?.cardUI,
    action(scope: string, ready: boolean) {
      if (scope !== destination)
        return !arrived && scope === from ? "wait" : "cancel"
      arrived = true
      return ready ? "jump" : "wait"
    },
  }
}

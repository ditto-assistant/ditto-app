import type { User } from "firebase/auth"
import type { QueryClient } from "@tanstack/solid-query"
import type { ChatSocketClient, ChatSocketEvent } from "@/api/chatSocket"
import type { useConversationHistory } from "@/hooks/useConversationHistory"
import { retryChatQueueMessage } from "@/lib/chatQueueTransport"
import {
  applyQueueMessageEvent,
  chatQueueKey,
  type ChatQueueState,
} from "@/lib/chatSocketBridge"

const turnID = (event: ChatSocketEvent) => event.messageID || event.id

/**
 * The failure each turn was retried from on this device, by turn id. A later
 * failure of the same turn has a new `failedAt`, which is how the app tells a
 * passing fault from one that a plain retry did not clear.
 */
const retriedFrom = new Map<string, string>()

/** True when this turn was retried here and then failed another time. */
export function failedAgainAfterRetry(event: ChatSocketEvent): boolean {
  const previous = retriedFrom.get(turnID(event))
  return !!previous && !!event.failedAt && previous !== event.failedAt
}

/** Test-only reset. */
export function resetRetriedTurnsForTest(): void {
  retriedFrom.clear()
}

/**
 * Whether the turn is still failed in the cached queue. The notice that offers
 * a retry outlives the failure: the person may already have retried or
 * dismissed the turn from its card. Unknown (no cached queue) counts as failed;
 * the server has the last word.
 */
export function isTurnStillFailed(
  queryClient: Pick<QueryClient, "getQueryData">,
  event: ChatSocketEvent,
  uid: string,
  graphID: string,
  agentID: string
): boolean {
  const state = queryClient.getQueryData<ChatQueueState>(
    chatQueueKey(uid, graphID, agentID)
  )
  if (!state) return true
  return state.items.some(
    (item) => turnID(item) === turnID(event) && item.status === "failed"
  )
}

/**
 * Re-run a failed turn in place. Shared by the failed-message card and the
 * failure notice, so both keep the prompt and both stream into the same row.
 */
export async function retryFailedTurn(options: {
  event: ChatSocketEvent
  client: ChatSocketClient | null
  queryClient: Pick<QueryClient, "setQueryData">
  conversation: Pick<
    ReturnType<typeof useConversationHistory>,
    "restartCommandMessage"
  >
  topic: string
  /** The signed-in account, whose queue this is. */
  user: User | null
  /** The queue's id for the thread ("main" for Main Ditto). */
  agentID: string
  /** The conversation's id for the thread (null for Main Ditto). */
  sessionID: string | null
  graphID: string
}): Promise<void> {
  const { event, user, agentID, graphID } = options
  const uid = user?.uid ?? ""
  const messageID = turnID(event)
  // Reset the turn's live row (keeping the prompt) so the new attempt streams
  // into it, not after the previous attempt's error text. Done before sending:
  // the `queued` frame can remove the failed card before the ack resolves, and
  // while the turn is still failed the timeline hides this row anyway.
  const promptText = event.content.replaceAll("\u200b", "").trim()
  options.conversation.restartCommandMessage(
    promptText ? [{ type: "text", content: promptText }] : [],
    options.sessionID,
    graphID,
    messageID
  )
  if (event.failedAt) retriedFrom.set(messageID, event.failedAt)
  const result = await retryChatQueueMessage({
    client: options.client,
    topic: options.topic,
    agentID,
    graphID,
    messageID,
    allowRestFallback: true,
    user,
  })
  const queued = result.event
  if (queued) {
    options.queryClient.setQueryData<ChatQueueState>(
      chatQueueKey(uid, graphID, agentID),
      // Nothing cached means nothing to patch: the account may have been
      // removed from this device while the retry was on its way.
      (state) => state && applyQueueMessageEvent(state, agentID, queued)
    )
  }
}

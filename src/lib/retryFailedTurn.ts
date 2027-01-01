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
const inFlightRetries = new Map<string, Promise<void>>()

/** True when this turn was retried here and then failed another time. */
export function failedAgainAfterRetry(event: ChatSocketEvent): boolean {
  const previous = retriedFrom.get(turnID(event))
  return !!previous && !!event.failedAt && previous !== event.failedAt
}

/** Test-only reset. */
export function resetRetriedTurnsForTest(): void {
  retriedFrom.clear()
  inFlightRetries.clear()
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
  graphID: string,
  agentID: string
): boolean {
  const state = queryClient.getQueryData<ChatQueueState>(
    chatQueueKey(graphID, agentID)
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
  queryClient: Pick<QueryClient, "setQueryData"> &
    Partial<Pick<QueryClient, "getQueryData">>
  conversation: Pick<
    ReturnType<typeof useConversationHistory>,
    "restartCommandMessage"
  >
  topic: string
  /** The queue's id for the thread ("main" for Main Ditto). */
  agentID: string
  /** The conversation's id for the thread (null for Main Ditto). */
  sessionID: string | null
  graphID: string
}): Promise<void> {
  const { event, agentID, graphID } = options
  const messageID = turnID(event)
  // TLA+ (Init -> clickRetryFromCard -> clickRetryFromNotice): deduplicate
  // concurrent retries for the same turn across the card and failure notice.
  const retryKey = `${graphID}\0${agentID}\0${messageID}`
  const existing = inFlightRetries.get(retryKey)
  if (existing) return existing

  const queueKey = chatQueueKey(graphID, agentID)
  const isSameFailedRow = (state: ChatQueueState | undefined): boolean => {
    if (!state) return true
    const item = state.items.find((entry) => turnID(entry) === messageID)
    if (!item || item.status !== "failed") return false
    return !event.failedAt || !item.failedAt || item.failedAt === event.failedAt
  }

  const run = (async () => {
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
    const hadPrevious = retriedFrom.has(messageID)
    const previousFailedAt = retriedFrom.get(messageID)
    if (event.failedAt) retriedFrom.set(messageID, event.failedAt)

    let result: Awaited<ReturnType<typeof retryChatQueueMessage>>
    try {
      result = await retryChatQueueMessage({
        client: options.client,
        topic: options.topic,
        agentID,
        graphID,
        messageID,
        allowRestFallback: true,
      })
    } catch (error) {
      // TLA+ (Init -> clickRetryFromCard -> retryAckResolvesSlot1 ->
      // serverWsFailedAgain -> clickRetryFromCard -> retryAckRejectsSlot1):
      // restore retriedFrom when the retry RPC fails before moving the turn,
      // without erasing a retry that WebSocket already progressed.
      if (
        event.failedAt &&
        retriedFrom.get(messageID) === event.failedAt &&
        isSameFailedRow(
          options.queryClient.getQueryData?.<ChatQueueState>(queueKey)
        )
      ) {
        if (hadPrevious && previousFailedAt !== undefined) {
          retriedFrom.set(messageID, previousFailedAt)
        } else {
          retriedFrom.delete(messageID)
        }
      }
      throw error
    }

    const queued = result.event
    if (queued) {
      // TLA+ (Init -> clickRetryFromCard -> serverWsQueued -> serverWsRunning ->
      // retryAckResolvesSlot1): never let a late queued ack regress running,
      // resurrect completed, or overwrite a newer failure.
      options.queryClient.setQueryData<ChatQueueState>(queueKey, (state) =>
        isSameFailedRow(state)
          ? applyQueueMessageEvent(state, agentID, queued)
          : state
      )
    }
  })()

  inFlightRetries.set(retryKey, run)
  try {
    await run
  } finally {
    if (inFlightRetries.get(retryKey) === run) {
      inFlightRetries.delete(retryKey)
    }
  }
}

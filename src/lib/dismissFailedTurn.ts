import type { QueryClient } from "@tanstack/solid-query"
import type { User } from "firebase/auth"
import { cancelChatMessageREST } from "@/api/chatSocket"
import type { useConversationHistory } from "@/hooks/useConversationHistory"
import {
  applyQueueMessageEvent,
  chatQueueKey,
  type ChatQueueState,
} from "@/lib/chatSocketBridge"

/**
 * Dismiss a failed turn. Everything that names the turn's chat is passed in, so
 * that an account, Space or thread switch while the request is on its way still
 * tidies the chat the turn is in, and no other.
 */
export async function dismissFailedTurn(options: {
  /** Whose chat it is, and who the request runs as. */
  user: User | null
  /** The conversation's id for the thread (null for Main Ditto). */
  threadID: string | null
  graphID: string
  /** The queue's id for the thread ("main" for Main Ditto). */
  agentID: string
  messageID: string
  queryClient: Pick<QueryClient, "setQueryData">
  conversation: Pick<
    ReturnType<typeof useConversationHistory>,
    "discardCommandMessage"
  >
}): Promise<void> {
  const { user, threadID, graphID, agentID, messageID } = options
  const uid = user?.uid ?? ""
  const event = await cancelChatMessageREST(
    agentID,
    messageID,
    graphID,
    undefined,
    user ?? undefined
  )
  // The timeline hides this turn's live row only while it is failed; once
  // dismissed, that row (ending in the error text) must not reappear.
  options.conversation.discardCommandMessage(threadID, graphID, messageID, uid)
  options.queryClient.setQueryData<ChatQueueState>(
    chatQueueKey(uid, graphID, agentID),
    // Nothing cached means nothing to patch: the account may have been removed
    // from this device meanwhile.
    (state) =>
      state &&
      (event
        ? applyQueueMessageEvent(state, agentID, event)
        : {
            ...state,
            items: state.items.filter(
              (item) => (item.messageID || item.id) !== messageID
            ),
          })
  )
}

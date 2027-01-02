import type { User } from "firebase/auth"
import { listChatMessagesREST } from "@/api/chatSocket"
import { chatHistoryToQueueState, chatQueueKey } from "@/lib/chatSocketBridge"

/**
 * The key and the request of one account's queue for one agent, from the same
 * values: the request runs as the account in the key, for the agent in the key,
 * whoever is signed in and whatever is open when it is sent.
 */
export const chatQueueOptions = (
  user: User | null,
  graphID: string,
  agentID: string
) => ({
  queryKey: chatQueueKey(user?.uid ?? "", graphID, agentID),
  queryFn: () =>
    listChatMessagesREST(agentID, graphID, undefined, user ?? undefined).then(
      (history) => chatHistoryToQueueState(agentID, history)
    ),
})

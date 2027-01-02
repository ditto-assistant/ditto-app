import { fetchFeedParts } from "@/api/conversationFeed"
import { fetchMemoryByPairID } from "@/api/getSingleMemory"
import { msg } from "@/i18n"
import { getErrorCode, hasErrorStatus } from "@/types/errors"

export interface MessageScope {
  /** The Space the message is in; "" is the personal main memory. */
  kgID?: string
  /** The chat it is shown in. Left out for a memory opened on its own. */
  sessionID?: string
}

/**
 * Whether a saved message that an action answered 404 for is really gone.
 *
 * That answer alone doesn't say so: a delete also gives it when the read
 * before it failed, or for a message stored outside the scope it looked in,
 * such as a private chat in a Space. So this asks again the way the message
 * was loaded, past the browser's cache. Unless that read finds nothing, the
 * message counts as still there.
 */
export async function isMessageGone(
  error: unknown,
  pairID: string,
  scope: MessageScope = {}
): Promise<boolean> {
  if (!hasErrorStatus(error, 404)) return false
  try {
    if (scope.sessionID === undefined) {
      await fetchMemoryByPairID(pairID, scope.kgID, { cache: "no-store" })
      return false
    }
    await fetchFeedParts(
      {
        pairId: pairID,
        graph: scope.kgID ?? "",
        session: scope.sessionID,
        revision: "",
      },
      { side: "input", limit: 1 }
    )
    return false
  } catch (readError) {
    if (!hasErrorStatus(readError, 404)) return false
    return (
      scope.sessionID === undefined ||
      getErrorCode(readError) === "conversation_not_found"
    )
  }
}

// The server gives the same answer when access to the chat was lost.
export const MESSAGE_GONE = msg(
  "This message was deleted, or you no longer have access to it."
)

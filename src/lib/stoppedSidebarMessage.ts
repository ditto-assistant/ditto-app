import type { ChatAgent } from "@/api/chatAgents"
import { timestampMs } from "@/lib/chatTimeDistance"
import { formatMessageReplyPreview } from "@/lib/messageReply"
import {
  type PendingCommandMessage,
  pendingCommandMessages,
  pendingCommandRevision,
  pendingCommandScopeKey,
} from "@/lib/pendingCommandMessages"
import { withoutPendingDeletes } from "@/lib/pendingMessageDeletes"
import { isStoppedReply } from "@/lib/stoppedReply"

/** The prompt as the server's preview would show it: one line, no marks. */
function promptPreview(row: PendingCommandMessage): string {
  const text = (row.input ?? [])
    .filter((part) => part.type === "text")
    .map((part) => part.content)
    .join("\n")
  return formatMessageReplyPreview(text)
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\*\*|__|~~|`/g, "")
    .trim()
}

/**
 * An agent with the newest message of its chat, when that is one whose reply
 * was stopped before it had text (DITTO-5039). The server saves no pair for
 * such a turn and erases its text on purpose, so its directory still names the
 * message before it. The chat draws the turn from this tab's own copy; the
 * agent's row reads the same copy, so the two agree. Returns `agent` itself
 * when there is nothing newer.
 */
export function withStoppedMessage(
  agent: ChatAgent,
  uid: string,
  graphID: string,
  mainThreadId: string
): ChatAgent {
  pendingCommandRevision()
  if (!uid) return agent
  const threadIds = new Set([mainThreadId])
  // The open main chat has no thread id of its own in any Space.
  if (agent.kind === "main") threadIds.add("main")
  if (agent.lastMessage?.threadId) threadIds.add(agent.lastMessage.threadId)

  let newest = timestampMs(agent.lastMessage?.at) ?? Number.NEGATIVE_INFINITY
  let lastMessage = agent.lastMessage
  for (const threadId of threadIds) {
    const rows = pendingCommandMessages.get(
      pendingCommandScopeKey(uid, graphID, threadId)
    )
    if (!rows?.length) continue
    for (const row of withoutPendingDeletes(rows)) {
      // `remote-` rows have no saved pair; `followedBy` names a later turn.
      if (!row.id.startsWith("remote-") || row.followedBy?.length) continue
      if (!isStoppedReply(row)) continue
      const at = timestampMs(row.timestamp)
      if (at === null || at <= newest) continue
      const text = promptPreview(row)
      if (!text) continue
      newest = at
      lastMessage = {
        at: new Date(at),
        threadId,
        text,
        senderName: "",
        fromSelf: true,
      }
    }
  }
  return lastMessage === agent.lastMessage ? agent : { ...agent, lastMessage }
}

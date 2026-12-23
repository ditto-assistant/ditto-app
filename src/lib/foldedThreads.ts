import {
  isInferenceSession,
  isMCPSession,
  isSearchCardSession,
  type Session,
} from "@/api/sessions"

/**
 * One of an agent's other chats, drawn as a pill in its main chat at the time
 * it happened (DITTO-2110, behind `fold_threads`). Tapping it opens that chat.
 */
export interface FoldedThreadMarker {
  threadId: string
  title: string
  /** When the chat began: its first message, else when it was created. */
  at: Date
}

/** Statuses of a chat that still has a pill; a deleted one has none. */
const PILL_STATUSES = new Set(["active", "archived", "folded"])

/**
 * Whether a thread is one of the plain chats a person had with an agent, the
 * kind that is a pill in the agent's main chat under `fold_threads` and so
 * leaves the sidebar. MCP and coding-client sessions are not: they get no
 * pill, so they stay listed where they were.
 */
export function isFoldedChat(thread: Session): boolean {
  return (
    thread.threadKind === "normal" &&
    thread.type === "chat" &&
    thread.visibility !== "private" &&
    PILL_STATUSES.has(thread.status) &&
    !isMCPSession(thread) &&
    !isInferenceSession(thread) &&
    !thread.metadata?.codeTask &&
    !thread.metadata?.remoteControl &&
    !isSearchCardSession(thread)
  )
}

/**
 * The pills for an agent's main chat, oldest first, from that agent's thread
 * list. Only plain chats people had with the agent get one: not the main
 * thread itself, not MCP or coding-harness sessions, not connector threads,
 * and not a chat folded with no messages in it.
 */
export function foldedThreadMarkers(
  threads: readonly Session[]
): FoldedThreadMarker[] {
  const markers: FoldedThreadMarker[] = []
  for (const thread of threads) {
    if (!isFoldedChat(thread)) continue
    const folded = thread.metadata?.folded
    if (folded?.pairs === 0) continue
    const at = new Date(folded?.firstAt ?? thread.createdAt)
    if (!Number.isFinite(at.getTime())) continue
    markers.push({ threadId: thread.id, title: thread.title, at })
  }
  return markers.sort(
    (a, b) =>
      a.at.getTime() - b.at.getTime() || a.threadId.localeCompare(b.threadId)
  )
}

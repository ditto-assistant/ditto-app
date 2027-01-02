import { createSignal } from "solid-js"
import { getErrorCode } from "@/types/errors"

/**
 * Open chats that were deleted somewhere else, such as in another tab, and are
 * kept on screen so that text typed in them isn't lost (DITTO-5440).
 *
 * "agent" and "chat" are what the server said was deleted when it refused a
 * message. "unknown" means only that this Space no longer has the chat, so it
 * may have been moved.
 */
export type DeletedChat = "agent" | "chat" | "unknown"

const REASON_BY_CODE: Record<string, DeletedChat> = {
  agent_deleted: "agent",
  chat_deleted: "chat",
}

const [marks, setMarks] = createSignal<ReadonlyMap<string, DeletedChat>>(
  new Map(),
  { ownedWrite: true }
)

const markKey = (uid: string, kgID: string, threadID: string): string =>
  JSON.stringify([uid, kgID, threadID])

/** What was deleted, when `error` is the server refusing a message for it. */
export function deletedChatFromError(error: unknown): DeletedChat | undefined {
  return REASON_BY_CODE[getErrorCode(error) ?? ""]
}

/** Reactive: why this open chat can't take messages any more. */
export function deletedChat(
  uid: string | undefined,
  kgID: string | undefined,
  threadID: string | null
): DeletedChat | undefined {
  if (!uid || kgID === undefined || !threadID) return undefined
  return marks().get(markKey(uid, kgID, threadID))
}

/** A named reason is kept when a later lookup only says "not found". */
export function markChatDeleted(
  uid: string,
  kgID: string,
  threadID: string,
  reason: DeletedChat
): void {
  const key = markKey(uid, kgID, threadID)
  setMarks((current) => {
    const known = current.get(key)
    if (known === reason || (known && reason === "unknown")) return current
    return new Map(current).set(key, reason)
  })
}

export function forgetDeletedChat(
  uid: string,
  kgID: string,
  threadID: string
): void {
  const key = markKey(uid, kgID, threadID)
  setMarks((current) => {
    if (!current.has(key)) return current
    const next = new Map(current)
    next.delete(key)
    return next
  })
}

import type { ChatSocketClient, ChatSocketEvent } from "@/api/chatSocket"

/**
 * How long a send whose outcome is unknown waits for the server to say it has
 * the turn before the composer calls it unsent. The server echoes a submitted
 * turn (`message`, status queued) before it even acks the command, normally
 * within a few hundred milliseconds.
 */
export const TURN_ACCEPTANCE_GRACE_MS = 4_000

export interface TurnAcceptanceWatch {
  /** The server's id for the turn once any frame for it arrived, else null. */
  accepted: () => string | null
  /** Resolve with the turn id once accepted, or null after `ms`. */
  wait: (ms: number) => Promise<string | null>
  dispose: () => void
}

/** The turn a frame for `clientMessageID` names: its turn id, else its id. */
function turnIDOf(event: ChatSocketEvent, clientMessageID: string): string {
  const id = event.turnID || event.messageID || event.id || ""
  // An echo keyed only by our own idempotency key does not name the turn.
  return id === clientMessageID ? "" : id
}

/**
 * Watches the chat socket for the server's own frames about one submitted
 * turn (DITTO-2541). The server dedupes on `clientMessageID`, so a frame
 * carrying it is proof the turn was accepted even when the command's answer
 * was lost, late, or followed by a client-side error.
 */
export function watchTurnAcceptance(
  client: ChatSocketClient | null,
  clientMessageID: string
): TurnAcceptanceWatch {
  let turnID: string | null = null
  const waiters = new Set<(id: string) => void>()
  const dispose =
    client && clientMessageID
      ? client.onEvent((event) => {
          if (event.clientMessageID !== clientMessageID) return
          if (event.type === "command.nack" || event.type === "error") return
          const id = turnIDOf(event, clientMessageID)
          if (turnID === null || (!turnID && id)) turnID = id
          for (const resolve of waiters) resolve(turnID)
          waiters.clear()
        })
      : () => {}
  return {
    accepted: () => turnID,
    wait: (ms) => {
      if (turnID !== null || ms <= 0) return Promise.resolve(turnID)
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          waiters.delete(done)
          resolve(turnID)
        }, ms)
        const done = (id: string) => {
          clearTimeout(timer)
          resolve(id)
        }
        waiters.add(done)
      })
    },
    dispose: () => {
      dispose()
      waiters.clear()
    },
  }
}

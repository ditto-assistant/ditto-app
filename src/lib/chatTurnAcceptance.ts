import type { ChatSocketClient, ChatSocketEvent } from "@/api/chatSocket"

/**
 * How long a send whose outcome is unknown waits for the server to say it has
 * the turn before the composer calls it unsent. The server echoes a submitted
 * turn (`message`, status queued) before it even acks the command, normally
 * within a few hundred milliseconds.
 */
export const TURN_ACCEPTANCE_GRACE_MS = 4_000

/**
 * How long a send whose outcome stayed unknown past the grace period keeps
 * listening for the server's frames under its original clientMessageID.
 */
export const TURN_RECONCILE_MS: number = 60_000

/** How long a Stop held during a send waits for a frame to name the turn. */
export const HELD_STOP_NAME_WAIT_MS: number = 15_000

export type TurnTerminalOutcome = "completed" | "failed" | "canceled"

/** Proof the server holds a turn. `turnID` is null when no frame named it. */
export interface TurnAcceptance {
  turnID: string | null
  /** True when the matched server frame or queue row is already terminal. */
  terminal?: boolean
  /** Terminal outcome when `terminal` is true. */
  terminalOutcome?: TurnTerminalOutcome
}

export interface WatchTurnAcceptanceOptions {
  /**
   * Also match rows inside `queue.messages.snapshot` frames and record terminal
   * status (for example a background stream that finished before reconnect).
   */
  observeSnapshots?: boolean
}

export interface TurnAcceptanceWatch {
  /** Set once any frame for the turn arrived, else null. */
  accepted: () => TurnAcceptance | null
  /** Check server-authoritative queue rows (for example from a REST refetch). */
  observeQueueItems: (
    items: readonly ChatSocketEvent[]
  ) => TurnAcceptance | null
  /** Resolve once accepted, or with null after `ms`. */
  wait: (ms: number) => Promise<TurnAcceptance | null>
  /** Resolve with the turn's id once a frame names it, or null after `ms`. */
  named: (ms: number) => Promise<string | null>
  dispose: () => void
}

/** The turn a frame for `clientMessageID` names: its turn id, else its id. */
function turnIDOf(
  event: Partial<ChatSocketEvent>,
  clientMessageID: string
): string | null {
  const id = event.turnID || event.messageID || event.id || ""
  // An echo keyed only by our own idempotency key does not name the turn.
  return id && id !== clientMessageID ? id : null
}

function streamDoneDataFlag(
  event: Partial<ChatSocketEvent>,
  flag: "canceled" | "requeued"
): boolean {
  if (event.type !== "stream.done") return false
  if (
    !event.data ||
    typeof event.data !== "object" ||
    Array.isArray(event.data)
  ) {
    return false
  }
  return (event.data as Record<string, unknown>)[flag] === true
}

function terminalOutcomeOf(
  event: Partial<ChatSocketEvent>
): TurnTerminalOutcome | null {
  if (event.type === "stream.error" || event.status === "failed") {
    return "failed"
  }
  if (event.status === "canceled" || streamDoneDataFlag(event, "canceled")) {
    return "canceled"
  }
  if (streamDoneDataFlag(event, "requeued")) {
    return null
  }
  if (
    event.type === "stream.done" ||
    event.type === "stream.chat.done" ||
    event.status === "completed"
  ) {
    return "completed"
  }
  return null
}

function snapshotItemsFromData(data: unknown): readonly unknown[] {
  if (Array.isArray(data)) return data
  if (data && typeof data === "object") {
    const items = (data as Record<string, unknown>).items
    if (Array.isArray(items)) return items
  }
  return []
}

function matchTurnItem(
  item: unknown,
  clientMessageID: string,
  includeTerminal: boolean
): TurnAcceptance | null {
  if (!item || typeof item !== "object") return null
  const candidate = item as Partial<ChatSocketEvent>
  if (candidate.clientMessageID !== clientMessageID) return null
  if (candidate.type === "command.nack" || candidate.type === "error") {
    return null
  }
  const turnID = turnIDOf(candidate, clientMessageID)
  if (includeTerminal) {
    const terminalOutcome = terminalOutcomeOf(candidate)
    if (terminalOutcome) {
      return { turnID, terminal: true, terminalOutcome }
    }
  }
  return { turnID }
}

/**
 * Watches the chat socket for the server's own frames about one submitted
 * turn (DITTO-2541). The server dedupes on `clientMessageID`, so a frame
 * carrying it is proof the turn was accepted even when the command's answer
 * was lost, late, or followed by a client-side error. Acceptance and the
 * turn's id are kept apart: a frame may prove the first without the second.
 */
export function watchTurnAcceptance(
  client: ChatSocketClient | null,
  clientMessageID: string,
  options?: WatchTurnAcceptanceOptions
): TurnAcceptanceWatch {
  const observeSnapshots = options?.observeSnapshots === true
  let acceptance: TurnAcceptance | null = null
  const waiters = new Set<(value: TurnAcceptance) => void>()
  const namers = new Set<(turnID: string) => void>()

  const recordAcceptance = (next: TurnAcceptance) => {
    if (!acceptance) {
      acceptance = next
    } else {
      const turnID = acceptance.turnID ?? next.turnID
      const terminal = Boolean(acceptance.terminal || next.terminal)
      const terminalOutcome =
        acceptance.terminalOutcome === "failed" ||
        next.terminalOutcome === "failed"
          ? "failed"
          : acceptance.terminalOutcome === "canceled" ||
              next.terminalOutcome === "canceled"
            ? "canceled"
            : (next.terminalOutcome ?? acceptance.terminalOutcome)
      acceptance = terminal
        ? {
            turnID,
            terminal: true,
            ...(terminalOutcome ? { terminalOutcome } : {}),
          }
        : { turnID }
    }
    const settled = acceptance
    for (const resolve of waiters) resolve(settled)
    waiters.clear()
    if (settled.turnID) {
      for (const resolve of namers) resolve(settled.turnID)
      namers.clear()
    }
  }

  const observeQueueItems = (
    items: readonly ChatSocketEvent[]
  ): TurnAcceptance | null => {
    if (!clientMessageID) return acceptance
    for (const item of items) {
      const matched = matchTurnItem(item, clientMessageID, observeSnapshots)
      if (matched) recordAcceptance(matched)
    }
    return acceptance
  }

  const dispose =
    client && clientMessageID
      ? client.onEvent((event) => {
          if (observeSnapshots && event.type === "queue.messages.snapshot") {
            for (const raw of snapshotItemsFromData(event.data)) {
              const matched = matchTurnItem(raw, clientMessageID, true)
              if (matched) recordAcceptance(matched)
            }
          }
          const direct = matchTurnItem(event, clientMessageID, observeSnapshots)
          if (direct) recordAcceptance(direct)
        })
      : () => {}
  const cleanups = new Set<() => void>()
  let disposed = false
  return {
    accepted: () => acceptance,
    observeQueueItems,
    wait: (ms) => {
      if (disposed || acceptance || ms <= 0) return Promise.resolve(acceptance)
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          waiters.delete(done)
          cleanups.delete(cancel)
          resolve(acceptance)
        }, ms)
        const done = (value: TurnAcceptance) => {
          clearTimeout(timer)
          cleanups.delete(cancel)
          resolve(value)
        }
        const cancel = () => {
          clearTimeout(timer)
          waiters.delete(done)
          cleanups.delete(cancel)
          resolve(acceptance)
        }
        waiters.add(done)
        cleanups.add(cancel)
      })
    },
    named: (ms) => {
      if (disposed || acceptance?.turnID || ms <= 0)
        return Promise.resolve(acceptance?.turnID ?? null)
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          namers.delete(done)
          cleanups.delete(cancel)
          resolve(acceptance?.turnID ?? null)
        }, ms)
        const done = (turnID: string) => {
          clearTimeout(timer)
          cleanups.delete(cancel)
          resolve(turnID)
        }
        const cancel = () => {
          clearTimeout(timer)
          namers.delete(done)
          cleanups.delete(cancel)
          resolve(acceptance?.turnID ?? null)
        }
        namers.add(done)
        cleanups.add(cancel)
      })
    },
    dispose: () => {
      if (disposed) return
      disposed = true
      dispose()
      for (const cancel of Array.from(cleanups)) cancel()
      cleanups.clear()
      waiters.clear()
      namers.clear()
    },
  }
}

/**
 * Formal TLA-ts spec for `src/lib/chatQueueTransport.ts`.
 *
 * Models `enqueueChatQueueMessage` and `cancelChatQueueMessage` transport
 * selection over `FormalNetwork`:
 * - Command protocol (`turn.submit` / `turn.cancel`) when supported by client.
 * - Legacy socket ack path (`waitForSocketAck` + `client.enqueue`) when
 *   `allowRestFallback` is false, ensuring `ack.cancel()` runs on send failure.
 * - REST fallback path when `allowRestFallback` is true and command protocol
 *   is unavailable.
 */

import { FormalNetwork } from "../tla/env/network.ts"

const net = new FormalNetwork(4)

let hasClient = true
let clientStarted = true
let socketOpen = true
let supportsCommand = false
let allowRestFallback = false
let pendingSends = 0
const MAX_PENDING_SENDS = 1

let activeAckId = 0
let leakedAckCount = 0
let activeReqId = 0
let activeTransport: "" | "socket" | "rest" = ""
let completedCount = 0
let invalidFallbackUsed = false

/**
 * Models `sendFrame` in `src/api/chatSocket.ts`: succeeds immediately on an
 * open socket or buffers into `pendingSends` while started with capacity;
 * fails when not started or when the buffer is full.
 */
function trySendFrame(): boolean {
  if (!hasClient || !clientStarted) return false
  if (socketOpen) return true
  if (pendingSends >= MAX_PENDING_SENDS) return false
  pendingSends = pendingSends + 1
  return true
}

export function toggleClient(): void {
  hasClient = !hasClient
  if (!hasClient) {
    clientStarted = false
    socketOpen = false
    supportsCommand = false
    pendingSends = 0
  }
}

export function toggleClientStarted(): void {
  if (!hasClient) return
  clientStarted = !clientStarted
  if (!clientStarted) {
    socketOpen = false
    pendingSends = 0
  }
}

export function toggleSocketOpen(): void {
  if (!hasClient || !clientStarted) return
  socketOpen = !socketOpen
  if (socketOpen) {
    // Reconnect flushes buffered frames.
    pendingSends = 0
  }
}

export function toggleSupportsCommand(): void {
  if (!hasClient) return
  supportsCommand = !supportsCommand
}

export function toggleAllowRestFallback(): void {
  allowRestFallback = !allowRestFallback
}

export function enqueueMessage(): void {
  if (activeReqId !== 0) return

  if (hasClient && supportsCommand) {
    const reqId = net.send("command.submit", completedCount + 1, "turn.submit")
    if (reqId === 0) return
    activeReqId = reqId
    activeTransport = socketOpen ? "socket" : "rest"
    return
  }

  if (hasClient && !allowRestFallback) {
    // waitForSocketAck + client.enqueue (via sendFrame)
    const ackId = completedCount + 1
    activeAckId = ackId
    if (trySendFrame()) {
      const reqId = net.send("socket.enqueue", ackId, "msg")
      if (reqId === 0) {
        // Model bound reached; cancel ack cleanly.
        activeAckId = 0
        return
      }
      activeReqId = reqId
      activeTransport = "socket"
      return
    }
    // client.enqueue returned false -> must cancel ack and throw (no REST fallback)
    activeAckId = 0
    return
  }

  if (!allowRestFallback) {
    // unavailableError() -> no network request, no leaked ack
    return
  }

  // REST fallback
  const reqId = net.send("rest.enqueue", completedCount + 1, "msg")
  if (reqId === 0) return
  activeReqId = reqId
  activeTransport = "rest"
  if (!allowRestFallback) invalidFallbackUsed = true
}

export function cancelMessage(): void {
  if (activeReqId !== 0 || completedCount >= 4) return

  if (hasClient && supportsCommand) {
    const reqId = net.send("command.cancel", completedCount + 1, "turn.cancel")
    if (reqId === 0) return
    activeReqId = reqId
    activeTransport = socketOpen ? "socket" : "rest"
    return
  }

  if (hasClient && !allowRestFallback) {
    if (trySendFrame()) {
      // Legacy socket cancel is fire-and-forget (`client.sendStatus`), no ack.
      completedCount = completedCount + 1
      return
    }
    // sendStatus returned false -> throws sendFailedError without REST fallback.
    return
  }

  if (!allowRestFallback) {
    // unavailableError() -> no network request.
    return
  }

  // REST fallback
  const reqId = net.send("rest.cancel", completedCount + 1, "cancel")
  if (reqId === 0) return
  activeReqId = reqId
  activeTransport = "rest"
}

export function settleActiveSuccess(): void {
  if (activeReqId === 0) return
  const settled = net.settle(activeReqId)
  if (!settled) return
  if (settled.kind === "socket.enqueue") {
    activeAckId = 0
  }
  activeReqId = 0
  activeTransport = ""
  completedCount = completedCount + 1
}

export function settleActiveFailure(): void {
  if (activeReqId === 0) return
  const settled = net.settle(activeReqId)
  if (!settled) return
  if (settled.kind === "socket.enqueue") {
    if (activeAckId === 0) {
      leakedAckCount = leakedAckCount + 1
    }
    activeAckId = 0
  }
  activeReqId = 0
  activeTransport = ""
}

export function invNoLeakedSocketAck(): boolean {
  if (activeReqId === 0) return activeAckId === 0
  return leakedAckCount === 0
}

export function invNoUnauthorizedRestFallback(): boolean {
  return !invalidFallbackUsed
}

export function invActiveRequestMatchesNetwork(): boolean {
  if (activeReqId === 0) return net.pendingCount() === 0
  return net.hasPending(activeReqId)
}

export function invTransportSetIffRequestActive(): boolean {
  if (activeReqId === 0) return activeTransport === ""
  return activeTransport === "socket" || activeTransport === "rest"
}

export function invPendingSendsBoundedAndFlushedWhenOpen(): boolean {
  if (pendingSends < 0 || pendingSends > MAX_PENDING_SENDS) return false
  if (socketOpen || !clientStarted) return pendingSends === 0
  return true
}

import type { User } from "firebase/auth"
import { getActiveAuth } from "@/lib/firebase"
import { AccountTransitionPendingError } from "@/lib/principalGate"
import {
  getSharedAgentForThread,
  isSharedOwnerPending,
  waitForSharedOwner,
} from "@/api/agentShares"
import {
  cancelChatMessageREST,
  CHAT_COMMAND_CAPABILITY,
  CHAT_FAILED_TURN_RETRY_CAPABILITY,
  type ChatCommandName,
  chatCommandResult,
  type ChatCommandResult,
  type ChatCommandTarget,
  type ChatSocketClient,
  type ChatSocketEvent,
  type EnqueueChatMessageInput,
  enqueueChatMessageREST,
} from "@/api/chatSocket"

export interface ChatQueueSocketAck {
  promise: Promise<void>
  cancel: () => void
}

export interface ChatQueueCommandResult {
  event: ChatSocketEvent | null
  command: ChatCommandResult | null
  transport: "socket" | "rest"
}

interface ChatQueueTransportBase {
  client: ChatSocketClient | null
  topic: string
  agentID: string
  allowRestFallback: boolean
  graphID: string
  /** Who this is for, from when it was started. It never runs as another. */
  user: User | null
}

interface EnqueueChatQueueMessageOptions extends ChatQueueTransportBase {
  graphID: string
  input: EnqueueChatMessageInput
  waitForSocketAck: (
    client: ChatSocketClient,
    clientMessageID: string
  ) => ChatQueueSocketAck
}

interface MessageIDChatQueueCommandOptions extends ChatQueueTransportBase {
  messageID: string
}

function supportsCommandProtocol(client: ChatSocketClient | null): boolean {
  return !!client?.supports(CHAT_COMMAND_CAPABILITY)
}

function supportsFailedTurnRetry(
  client: ChatSocketClient | null
): client is ChatSocketClient {
  return (
    supportsCommandProtocol(client) &&
    !!client?.supports(CHAT_FAILED_TURN_RETRY_CAPABILITY)
  )
}

/** Started by nobody: never let whoever signs in meanwhile finish it. */
function startedBy({ user }: ChatQueueTransportBase): User {
  if (!user) throw new AccountTransitionPendingError()
  return user
}

async function executeQueueCommand(
  client: ChatSocketClient,
  options: ChatQueueTransportBase,
  name: ChatCommandName,
  payload: Record<string, unknown>,
  expectedRevision?: number
): Promise<ChatQueueCommandResult> {
  const transport = client.status() === "open" ? "socket" : "rest"
  const threadID = options.agentID || "main"
  if (!options.graphID && isSharedOwnerPending(threadID)) {
    await waitForSharedOwner(threadID)
    // The shared list now answers for whoever is signed in.
    if (getActiveAuth().currentUser?.uid !== options.user?.uid)
      throw new AccountTransitionPendingError()
  }
  const sharedOwner = !options.graphID
    ? getSharedAgentForThread(threadID)?.ownerUid
    : undefined
  const target: ChatCommandTarget = sharedOwner
    ? { graphID: "", threadID, agentOwner: sharedOwner }
    : { graphID: options.graphID, threadID }
  const response = await client.executeCommand({
    name,
    target,
    payload,
    expectedRevision,
  })
  const command = chatCommandResult(response)
  if (!command)
    throw new Error("The server returned an invalid command result.")
  return { event: command.message, command, transport }
}

function shouldUseSocket(
  client: ChatSocketClient | null,
  allowRestFallback: boolean
): client is ChatSocketClient {
  if (!client) return false
  // Web keeps the previous buffering behavior. Native foreground parity uses
  // REST as the authoritative command path: native WebSocket delivery can still
  // stream events, but its enqueue ack is not reliable enough to drive UI state.
  return !allowRestFallback
}

function unavailableError() {
  return new Error("Reconnecting to chat — try again in a moment.")
}

function sendFailedError(action: string) {
  return new Error(`Couldn't ${action}. Try again.`)
}

export async function enqueueChatQueueMessage(
  options: EnqueueChatQueueMessageOptions
): Promise<ChatQueueCommandResult> {
  const { client, topic, agentID, input, allowRestFallback, waitForSocketAck } =
    options
  if (client && supportsCommandProtocol(client)) {
    return executeQueueCommand(client, options, "turn.submit", { ...input })
  }
  if (shouldUseSocket(client, allowRestFallback)) {
    const ack = waitForSocketAck(client, input.clientMessageID)
    const sent = client.enqueue(topic, input)
    if (sent) {
      await ack.promise
      return { event: null, command: null, transport: "socket" }
    }
    ack.cancel()
    if (!allowRestFallback) throw sendFailedError("send your message")
  } else if (!allowRestFallback) {
    throw unavailableError()
  }

  const event = await enqueueChatMessageREST(
    agentID,
    input,
    options.graphID,
    undefined,
    startedBy(options)
  )
  return { event, command: null, transport: "rest" }
}

export async function cancelChatQueueMessage(
  options: MessageIDChatQueueCommandOptions
): Promise<ChatQueueCommandResult> {
  const { client, topic, agentID, messageID, allowRestFallback } = options
  if (client && supportsCommandProtocol(client)) {
    return executeQueueCommand(client, options, "turn.cancel", {
      turnID: messageID,
    })
  }
  if (shouldUseSocket(client, allowRestFallback)) {
    const sent = client.sendStatus(topic, messageID, "canceled")
    if (sent) return { event: null, command: null, transport: "socket" }
    if (!allowRestFallback) throw sendFailedError("cancel this turn")
  } else if (!allowRestFallback) {
    throw unavailableError()
  }

  const event = await cancelChatMessageREST(
    agentID,
    messageID,
    options.graphID,
    undefined,
    startedBy(options)
  )
  return { event, command: null, transport: "rest" }
}

export function retryChatQueueMessage(
  options: MessageIDChatQueueCommandOptions
): Promise<ChatQueueCommandResult> {
  if (!supportsFailedTurnRetry(options.client)) {
    return Promise.reject(
      new Error("Retry is unavailable while chat reconnects.")
    )
  }
  return executeQueueCommand(options.client, options, "turn.retry", {
    turnID: options.messageID,
  })
}

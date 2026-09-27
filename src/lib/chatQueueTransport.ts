import {
  cancelChatMessageREST,
  CHAT_COMMAND_CAPABILITY,
  CHAT_FAILED_TURN_RETRY_CAPABILITY,
  CHAT_QUEUE_REORDER_CAPABILITY,
  CHAT_QUEUE_STEER_CAPABILITY,
  type ChatCommandName,
  chatCommandResult,
  type ChatCommandResult,
  type ChatSocketClient,
  type ChatSocketEvent,
  claimChatMessageREST,
  editQueuedChatMessageREST,
  type EnqueueChatMessageInput,
  enqueueChatMessageREST,
  steerChatMessageREST,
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
}

interface EnqueueChatQueueMessageOptions extends ChatQueueTransportBase {
  graphID: string
  input: EnqueueChatMessageInput
  waitForSocketAck: (
    client: ChatSocketClient,
    clientMessageID: string
  ) => ChatQueueSocketAck
}

interface EditChatQueueMessageOptions extends ChatQueueTransportBase {
  messageID: string
  leaseID?: string
  expectedRevision?: number
  input: { content: string; metadata?: Record<string, unknown> }
}

interface MessageIDChatQueueCommandOptions extends ChatQueueTransportBase {
  messageID: string
}

interface ReorderChatQueueMessageOptions extends MessageIDChatQueueCommandOptions {
  queuePosition: number
}

type ClaimChatQueueMessageOptions = ChatQueueTransportBase

interface EditLeaseChatQueueMessageOptions extends MessageIDChatQueueCommandOptions {
  leaseID: string
}

function supportsCommandProtocol(client: ChatSocketClient | null): boolean {
  return !!client?.supports(CHAT_COMMAND_CAPABILITY)
}

function supportsQueueReorder(
  client: ChatSocketClient | null
): client is ChatSocketClient {
  return (
    supportsCommandProtocol(client) &&
    !!client?.supports(CHAT_QUEUE_REORDER_CAPABILITY)
  )
}

/** Whether the server can steer: end the running turn at its next tool call and run a queued message next. */
export function supportsInlineSteer(
  client: ChatSocketClient | null
): client is ChatSocketClient {
  return (
    supportsCommandProtocol(client) &&
    !!client?.supports(CHAT_QUEUE_STEER_CAPABILITY)
  )
}

function supportsFailedTurnRetry(
  client: ChatSocketClient | null
): client is ChatSocketClient {
  return (
    supportsCommandProtocol(client) &&
    !!client?.supports(CHAT_FAILED_TURN_RETRY_CAPABILITY)
  )
}

async function executeQueueCommand(
  client: ChatSocketClient,
  options: ChatQueueTransportBase,
  name: ChatCommandName,
  payload: Record<string, unknown>,
  expectedRevision?: number
): Promise<ChatQueueCommandResult> {
  const transport = client.status() === "open" ? "socket" : "rest"
  const response = await client.executeCommand({
    name,
    target: {
      graphID: options.graphID,
      threadID: options.agentID || "main",
    },
    payload,
    expectedRevision,
  })
  const command = chatCommandResult(response)
  if (!command)
    throw new Error("The server returned an invalid command result.")
  return { event: command.message, command, transport }
}

function socketSteerRunningEvent({
  topic,
  agentID,
  messageID,
}: {
  topic: string
  agentID: string
  messageID: string
}): ChatSocketEvent {
  return {
    type: "message",
    topic,
    eventID: "",
    id: messageID,
    clientMessageID: "",
    messageID,
    streamID: "",
    graphID: "",
    threadID: "",
    status: "running",
    seq: 0,
    sequence: 0,
    agentID,
    authorUID: "",
    agentTitle: "",
    role: "user",
    content: "",
    metadata: null,
    data: undefined,
    error: "",
    createdAt: "",
    updatedAt: "",
  }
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

function shouldUseSocketForSteer(
  client: ChatSocketClient | null,
  allowRestFallback: boolean
): client is ChatSocketClient {
  if (!client) return false
  if (!allowRestFallback) return true
  // Native uses REST for queue mutations to avoid unreliable ack state, but the
  // run-now verb already has fire-and-forget socket semantics and the REST
  // endpoint can reject while the socket stream still starts.
  return client.status() === "open"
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
    if (!allowRestFallback) throw sendFailedError("queue your message")
  } else if (!allowRestFallback) {
    throw unavailableError()
  }

  const event = await enqueueChatMessageREST(agentID, input, options.graphID)
  return { event, command: null, transport: "rest" }
}

export async function editChatQueueMessage(
  options: EditChatQueueMessageOptions
): Promise<ChatQueueCommandResult> {
  const { client, topic, agentID, messageID, input, allowRestFallback } =
    options
  if (client && supportsCommandProtocol(client)) {
    if (!options.leaseID || options.expectedRevision === undefined) {
      throw new Error("The queued message edit lease is missing.")
    }
    return executeQueueCommand(
      client,
      options,
      "turn.edit.commit",
      {
        turnID: messageID,
        leaseID: options.leaseID,
        content: input.content,
        metadata: input.metadata,
      },
      options.expectedRevision
    )
  }
  if (shouldUseSocket(client, allowRestFallback)) {
    const sent = client.update(topic, messageID, input)
    if (sent) return { event: null, command: null, transport: "socket" }
    if (!allowRestFallback) throw sendFailedError("update this queued message")
  } else if (!allowRestFallback) {
    throw unavailableError()
  }

  const event = await editQueuedChatMessageREST(
    agentID,
    messageID,
    input,
    options.graphID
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
    if (!allowRestFallback) throw sendFailedError("cancel this queued message")
  } else if (!allowRestFallback) {
    throw unavailableError()
  }

  const event = await cancelChatMessageREST(agentID, messageID, options.graphID)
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

export async function claimChatQueueMessage({
  client,
  topic,
  agentID,
  allowRestFallback,
  graphID,
}: ClaimChatQueueMessageOptions): Promise<ChatQueueCommandResult> {
  if (shouldUseSocket(client, allowRestFallback)) {
    const sent = client.claim(topic)
    if (sent) return { event: null, command: null, transport: "socket" }
    if (!allowRestFallback) throw sendFailedError("claim the next message")
  } else if (!allowRestFallback) {
    throw unavailableError()
  }

  const event = await claimChatMessageREST(agentID, graphID)
  return { event, command: null, transport: "rest" }
}

export async function steerChatQueueMessage(
  options: MessageIDChatQueueCommandOptions
): Promise<ChatQueueCommandResult> {
  const { client, topic, agentID, messageID, allowRestFallback } = options
  if (client && supportsCommandProtocol(client)) {
    return executeQueueCommand(client, options, "turn.promote", {
      turnID: messageID,
    })
  }
  if (shouldUseSocketForSteer(client, allowRestFallback)) {
    const sent = client.steer(topic, messageID)
    if (sent) {
      return {
        event: socketSteerRunningEvent({ topic, agentID, messageID }),
        command: null,
        transport: "socket",
      }
    }
    if (!allowRestFallback) throw sendFailedError("run this queued message")
  } else if (!allowRestFallback) {
    throw unavailableError()
  }

  const event = await steerChatMessageREST(agentID, messageID, options.graphID)
  return { event, command: null, transport: "rest" }
}

/**
 * Steer a queued message into the running turn: the agent receives it as a
 * user message right after its next tool call finishes, without interrupting
 * the turn. If the turn ends first, the message is already at the head of the
 * queue and simply runs next.
 */
export function steerInlineChatQueueMessage(
  options: MessageIDChatQueueCommandOptions
): Promise<ChatQueueCommandResult> {
  if (!supportsInlineSteer(options.client)) {
    return Promise.reject(
      new Error("Steering is unavailable while chat reconnects.")
    )
  }
  return executeQueueCommand(options.client, options, "turn.steer", {
    turnID: options.messageID,
  })
}

export function pauseChatQueue(
  options: MessageIDChatQueueCommandOptions
): Promise<ChatQueueCommandResult> {
  if (!supportsQueueReorder(options.client)) {
    return Promise.reject(
      new Error("Queue reordering is unavailable while chat reconnects.")
    )
  }
  return executeQueueCommand(options.client, options, "queue.pause", {
    turnID: options.messageID,
  })
}

export function reorderChatQueueMessage(
  options: ReorderChatQueueMessageOptions
): Promise<ChatQueueCommandResult> {
  if (!supportsQueueReorder(options.client)) {
    return Promise.reject(
      new Error("Queue reordering is unavailable while chat reconnects.")
    )
  }
  return executeQueueCommand(options.client, options, "turn.reorder", {
    turnID: options.messageID,
    queuePosition: options.queuePosition,
  })
}

export function beginChatQueueEdit(
  options: EditLeaseChatQueueMessageOptions
): Promise<ChatQueueCommandResult> {
  if (!options.client || !supportsCommandProtocol(options.client)) {
    return Promise.resolve({ event: null, command: null, transport: "rest" })
  }
  return executeQueueCommand(options.client, options, "turn.edit.begin", {
    turnID: options.messageID,
    leaseID: options.leaseID,
  })
}

export function renewChatQueueEdit(
  options: EditLeaseChatQueueMessageOptions
): Promise<ChatQueueCommandResult> {
  if (!options.client || !supportsCommandProtocol(options.client)) {
    return Promise.resolve({ event: null, command: null, transport: "rest" })
  }
  return executeQueueCommand(options.client, options, "turn.edit.renew", {
    turnID: options.messageID,
    leaseID: options.leaseID,
  })
}

export function releaseChatQueueEdit(
  options: EditLeaseChatQueueMessageOptions
): Promise<ChatQueueCommandResult> {
  if (!options.client || !supportsCommandProtocol(options.client)) {
    return Promise.resolve({ event: null, command: null, transport: "rest" })
  }
  return executeQueueCommand(options.client, options, "turn.edit.release", {
    turnID: options.messageID,
    leaseID: options.leaseID,
  })
}

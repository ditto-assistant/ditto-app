import {
  cancelChatMessageREST,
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
  transport: "socket" | "rest"
}

interface ChatQueueTransportBase {
  client: ChatSocketClient | null
  topic: string
  agentID: string
  allowRestFallback: boolean
}

interface EnqueueChatQueueMessageOptions extends ChatQueueTransportBase {
  input: EnqueueChatMessageInput
  waitForSocketAck: (
    client: ChatSocketClient,
    clientMessageID: string
  ) => ChatQueueSocketAck
}

interface EditChatQueueMessageOptions extends ChatQueueTransportBase {
  messageID: string
  input: { content: string; metadata?: Record<string, unknown> }
}

interface MessageIDChatQueueCommandOptions extends ChatQueueTransportBase {
  messageID: string
}

type ClaimChatQueueMessageOptions = ChatQueueTransportBase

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

export async function enqueueChatQueueMessage({
  client,
  topic,
  agentID,
  input,
  allowRestFallback,
  waitForSocketAck,
}: EnqueueChatQueueMessageOptions): Promise<ChatQueueCommandResult> {
  if (shouldUseSocket(client, allowRestFallback)) {
    const ack = waitForSocketAck(client, input.clientMessageID)
    const sent = client.enqueue(topic, input)
    if (sent) {
      await ack.promise
      return { event: null, transport: "socket" }
    }
    ack.cancel()
    if (!allowRestFallback) throw sendFailedError("queue your message")
  } else if (!allowRestFallback) {
    throw unavailableError()
  }

  const event = await enqueueChatMessageREST(agentID, input)
  return { event, transport: "rest" }
}

export async function editChatQueueMessage({
  client,
  topic,
  agentID,
  messageID,
  input,
  allowRestFallback,
}: EditChatQueueMessageOptions): Promise<ChatQueueCommandResult> {
  if (shouldUseSocket(client, allowRestFallback)) {
    const sent = client.update(topic, messageID, input)
    if (sent) return { event: null, transport: "socket" }
    if (!allowRestFallback) throw sendFailedError("update this queued message")
  } else if (!allowRestFallback) {
    throw unavailableError()
  }

  const event = await editQueuedChatMessageREST(agentID, messageID, input)
  return { event, transport: "rest" }
}

export async function cancelChatQueueMessage({
  client,
  topic,
  agentID,
  messageID,
  allowRestFallback,
}: MessageIDChatQueueCommandOptions): Promise<ChatQueueCommandResult> {
  if (shouldUseSocket(client, allowRestFallback)) {
    const sent = client.sendStatus(topic, messageID, "canceled")
    if (sent) return { event: null, transport: "socket" }
    if (!allowRestFallback) throw sendFailedError("cancel this queued message")
  } else if (!allowRestFallback) {
    throw unavailableError()
  }

  const event = await cancelChatMessageREST(agentID, messageID)
  return { event, transport: "rest" }
}

export async function claimChatQueueMessage({
  client,
  topic,
  agentID,
  allowRestFallback,
}: ClaimChatQueueMessageOptions): Promise<ChatQueueCommandResult> {
  if (shouldUseSocket(client, allowRestFallback)) {
    const sent = client.claim(topic)
    if (sent) return { event: null, transport: "socket" }
    if (!allowRestFallback) throw sendFailedError("claim the next message")
  } else if (!allowRestFallback) {
    throw unavailableError()
  }

  const event = await claimChatMessageREST(agentID)
  return { event, transport: "rest" }
}

export async function steerChatQueueMessage({
  client,
  topic,
  agentID,
  messageID,
  allowRestFallback,
}: MessageIDChatQueueCommandOptions): Promise<ChatQueueCommandResult> {
  if (shouldUseSocketForSteer(client, allowRestFallback)) {
    const sent = client.steer(topic, messageID)
    if (sent) {
      return {
        event: socketSteerRunningEvent({ topic, agentID, messageID }),
        transport: "socket",
      }
    }
    if (!allowRestFallback) throw sendFailedError("run this queued message")
  } else if (!allowRestFallback) {
    throw unavailableError()
  }

  const event = await steerChatMessageREST(agentID, messageID)
  return { event, transport: "rest" }
}

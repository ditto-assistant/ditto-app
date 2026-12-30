import type { MessageContext } from "@/types/messageContext"
import { queryData } from "@/lib/queryData"
import { latestStoreSnapshot } from "@/lib/latestStoreSnapshot"
import { isOptimisticAgentId } from "@/lib/optimisticAgentCreation"
import type { ToolCallResponse } from "@/types/memory"
import {
  InfiniteData,
  useInfiniteQuery,
  useQueryClient,
} from "@tanstack/solid-query"
import {
  Accessor,
  createContext,
  createEffect,
  createMemo,
  createSignal,
  flush,
  latest,
  onCleanup,
  snapshot,
  untrack,
  useContext,
} from "solid-js"
import { createStore } from "solid-js"
import { z } from "zod"
import { chatSocketConnected } from "@/api/chatSocket"
import { ContentV2 } from "@/api/getMemories"
import {
  cancelPrompt,
  type MentionChain,
  type PromptV2Content,
  type RespondingAgent,
  TokenUsage,
  ToolCallInfo,
} from "@/api/LLM"
import { Memory, MemorySchema } from "@/api/memories"
import {
  type ConversationStart,
  conversationStartMetadata,
  conversationStartOf,
} from "@/lib/conversationStart"
import {
  isVoiceAgentMessage,
  voiceAgentMetadata,
} from "@/lib/voiceAgentMessage"
import {
  type MessageReplyDraft,
  parseReplyMetadata,
  type ResolvedMessageReply,
} from "@/lib/messageReply"
import { androidExplicitContentSafetyFromPayload } from "@/lib/androidModeration"
import { findBrowserSessionInToolResult } from "@/lib/browserToolResult"
import {
  didSpaceMutationSucceed,
  invalidateSpaceQueries,
} from "@/lib/spaceTools"
import { parseInferenceContext } from "@/lib/inferenceTrace"
import { fetchConversationHistoryPage } from "@/api/conversationFeed"
import { isRequestCancelledError } from "@/lib/errors"
import { hydrateChatCardStates } from "@/lib/chatCardState"
import { afterLayoutSettles } from "@/lib/afterLayoutSettles"
import { rememberMessageRenderKey } from "@/lib/messageRenderKeys"
import {
  loadPendingDeletesForAccount,
  rememberDeletedMessage,
  withoutPendingDeletes,
} from "@/lib/pendingMessageDeletes"
import {
  COLLAPSE_AFTER_PAGES,
  markViewportFill,
  retainedHeadPages,
  retainHeadsOfUnwatchedFeeds,
  retainNewestPages,
  SETTLED_FEED_PAGES,
} from "@/lib/conversationRetention"
import {
  commandRowIndex,
  finalizePendingPairOutput,
  insertPendingPair,
  knownMemoryInsertionIndex,
  mapPendingPairInput,
  reconcileConfirmedPair,
  removeMemoryFromAllPages,
  removePendingPairFromFirstPage,
  swapPendingPairId,
} from "@/lib/conversationCacheUpdates"
import {
  type MemoryUpdatedEventDetail,
  onMemoryUpdated,
} from "@/lib/memoryEvents"
import {
  type ConversationPageParam,
  conversationRefreshBoundary,
  nextConversationPageParam,
  reachesConversationBoundary,
} from "@/lib/conversationRefresh"
import { useAuth } from "@/hooks/useAuth"
import { autoOpenBrowser, rearmBrowserAutoOpen } from "@/hooks/useHomeScreen"
import { useThreads } from "./useThreads"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import {
  isActiveStudentSpaceKg,
  isStudentSharedThreadId,
} from "@/lib/studentPrivateThread"
import { setPersonalMainIsEmpty } from "@/hooks/usePendingAgentThread"
import { type AutoDecision, parseAutoDecision } from "@/lib/autoDecision"
import {
  readMainFeedSnapshot,
  writeMainFeedSnapshot,
} from "@/lib/mainFeedSnapshot"
import type { JSX } from "@solidjs/web"

// Conversation feed cache lifetimes. See the query options for the rationale.
const CONVERSATION_STALE_TIME_SOCKET_MS = 30 * 60 * 1000
const CONVERSATION_STALE_TIME_POLLING_MS = 5 * 60 * 1000
const CONVERSATION_GC_TIME_MS = 24 * 60 * 60 * 1000
// The chat socket parks itself whenever the tab is hidden and redials on
// return. A gap shorter than this leaves an open conversation "live": its
// refresh runs without announcing that newer messages are loading.
const CONVERSATION_LIVE_GAP_MS = 30 * 1000
// Rows a history read asks for by default (see fetchConversationHistoryPage).
const CONVERSATION_PAGE_SIZE = 5
// Older cached pages a refresh reads alongside the head.
const CONVERSATION_READ_AHEAD_PAGES = 3
let anonymousRemoteStreamSequence = 0

/** What an optimistic row carries beyond its content. */
export interface OptimisticMessageOptions {
  /**
   * The turn began a new conversation in its thread (sent from Home). The
   * backend records the same mark on the saved pair; setting it here draws the
   * divider at once, and the finalize steps keep it because they spread the
   * pending row.
   */
  conversationStart?: ConversationStart
  /** The turn was sent from a Ditto Code task's thread. */
  codeTask?: boolean
  /**
   * Live Mode's Voice Agent sent the turn (@/lib/voiceAgentMessage). The
   * backend records the same mark; setting it here labels the row at once.
   */
  voiceAgent?: boolean
  /**
   * Explicit reply target quote (DITTO-3400). Rendered immediately on the
   * optimistic/queued/streaming user row until the durable hydrated pair lands.
   */
  replyTo?: ResolvedMessageReply
}

const optimisticMessageMetadata = (
  options: Pick<
    OptimisticMessageOptions,
    "conversationStart" | "voiceAgent" | "replyTo"
  >
): Pick<Memory, "metadata"> =>
  options.conversationStart || options.voiceAgent || options.replyTo
    ? {
        metadata: {
          ...(options.conversationStart
            ? conversationStartMetadata(options.conversationStart)
            : {}),
          ...(options.voiceAgent ? voiceAgentMetadata() : {}),
          ...(options.replyTo ? { replyTo: options.replyTo } : {}),
        },
      }
    : {}

// Zod schema for conversation list response
// Note: nextCursor uses omitempty in Go, so it's omitted when empty (no more pages)
export const ConversationResponseSchema = z.object({
  items: z.array(MemorySchema),
  nextCursor: z.string().optional().default(""),
})
type ConversationResponse = z.infer<typeof ConversationResponseSchema>

// Command turns are driven by the websocket rather than the local SSE prompt
// lifecycle. Keep their confirmed outgoing rows outside ConversationProvider so
// an app-shell Suspense remount cannot erase them before the durable pair lands.
type PendingCommandMessage = Memory & {
  isCodeTask?: boolean
  answeringStreamID?: string
  answeringTurnID?: string
  /** Ids (streamed, then saved) of the first turn known to come after this one. */
  followedBy?: string[]
}
const PENDING_COMMAND_STORAGE_PREFIX = "ditto:confirmed-command:"
// The same bridge survives both shell remounts and reloads in this tab. Storage
// is best effort; blocked/full storage must never prevent a confirmed send.
class PendingCommandMessages extends Map<string, PendingCommandMessage[]> {
  override get(scope: string): PendingCommandMessage[] | undefined {
    const existing = super.get(scope)
    if (existing || !scope.split("\x00")[0]) return existing
    try {
      const stored = sessionStorage.getItem(
        PENDING_COMMAND_STORAGE_PREFIX + scope
      )
      if (!stored) return undefined
      const values: unknown = JSON.parse(stored)
      if (!Array.isArray(values)) return undefined
      const messages = values.flatMap((value) => {
        const parsed = MemorySchema.safeParse(value)
        if (!parsed.success) return []
        return [
          {
            ...parsed.data,
            isCodeTask: value.isCodeTask === true,
            answeringStreamID:
              typeof value.answeringStreamID === "string"
                ? value.answeringStreamID
                : undefined,
            answeringTurnID:
              typeof value.answeringTurnID === "string"
                ? value.answeringTurnID
                : undefined,
            followedBy: Array.isArray(value.followedBy)
              ? value.followedBy.filter(
                  (id: unknown): id is string => typeof id === "string"
                )
              : undefined,
          },
        ]
      })
      if (messages.length) super.set(scope, messages)
      return messages
    } catch {
      return undefined
    }
  }

  override set(scope: string, messages: PendingCommandMessage[]): this {
    super.set(scope, messages)
    if (scope.split("\x00")[0]) {
      try {
        sessionStorage.setItem(
          PENDING_COMMAND_STORAGE_PREFIX + scope,
          JSON.stringify(messages)
        )
      } catch {
        /* Retain the in-memory bridge if storage is unavailable. */
      }
    }
    return this
  }

  override delete(scope: string): boolean {
    try {
      sessionStorage.removeItem(PENDING_COMMAND_STORAGE_PREFIX + scope)
    } catch {
      /* Storage is best effort. */
    }
    return super.delete(scope)
  }
}
const pendingCommandMessages = new PendingCommandMessages()
const [pendingCommandRevision, setPendingCommandRevision] = createSignal(0)
// A finalized command row's durable pair id → the `remote-*` id it had. The
// cache renames its copy of the row a layout later (swapPendingPairId), and
// until it does, both ids would render: the same exchange twice for a frame.
const commandMessageAliases = new Map<string, string>()
// The order this device drew its unacknowledged `sending-*` rows and opened
// remote streams, on one counter. A stream opened before a send was drawn is
// another turn (another device's, a workflow's), never that send's reply, so
// the feed must not hold it back while the send awaits its acknowledgement.
let feedDrawSequence = 0
const sendingRowDrawnAt = new Map<string, number>()
// Feed row ids of messages that joined the running reply and are drawn inside
// it, so not as rows of their own: `remote-<turnID>`, and `sending-<client id>`
// for one that joined before its send was acknowledged.
const joinedMessageRows = new Map<string, string[]>()

export const resetPendingCommandMessagesForTesting = (
  preserveStorage = false
): void => {
  pendingCommandMessages.clear()
  commandMessageAliases.clear()
  sendingRowDrawnAt.clear()
  joinedMessageRows.clear()
  if (!preserveStorage) {
    try {
      for (let index = sessionStorage.length - 1; index >= 0; index--) {
        const key = sessionStorage.key(index)
        if (key?.startsWith(PENDING_COMMAND_STORAGE_PREFIX))
          sessionStorage.removeItem(key)
      }
    } catch {
      /* Storage is best effort; the in-memory reset still completes. */
    }
  }
  setPendingCommandRevision((revision) => revision + 1)
}

const pendingCommandScopeKey = (
  uid: string,
  graphID: string,
  sessionID: string
): string => `${uid}\x00${graphID}\x00${sessionID}`

// A cache-only scope used while a non-main alias is unresolved. Network reads
// are disabled in this state; keeping it distinct from "" prevents stale or
// inaccessible aliases from ever borrowing Personal Main cache entries.
export const UNRESOLVED_GRAPH_SCOPE = "__unresolved_graph_scope__"

/**
 * Pick which pages the visible-message list should flatten.
 *
 * When the conversation query is pending we cannot read the observer's `.data`
 * (that suspends), so the caller passes the query-cache snapshot's pages as
 * `cachePages`. Preferring the cache snapshot while pending keeps an optimistic
 * pair (and its finalized reply, written to the cache on stream end) on screen
 * during the cold pending window instead of returning [] — which is what let the
 * empty-state render over a first-send message on Android (#1779). When not
 * pending we use the live observer pages. This is independent of the transport
 * (SSE vs WS): it is a pure render-pipeline selector.
 */
export function resolveVisibleMessagePages(
  isPending: boolean,
  cachePages: readonly ConversationResponse[] | undefined,
  observerPages: readonly ConversationResponse[] | undefined
): readonly ConversationResponse[] {
  return (isPending ? cachePages : observerPages) ?? []
}

// Data needed to restore user input when stopping a stream
export interface OptimisticRollbackOwner {
  uid: string
  accountVersion: number
  sessionId: string
  graphID: string
  pendingMessageID: string
}

export interface RollbackData {
  messageText: string
  images: Array<string | File>
  documents: File[]
  audios: File[]
  replyTo?: MessageReplyDraft | null
}

type InfiniteQueryResult = ReturnType<
  typeof useInfiniteQuery<ConversationResponse>
>

interface ToolCallProgressData {
  id?: string
  name?: string
  arguments?: string
}

const finiteTimestampMs = (
  value: Date | string | number | undefined
): number | undefined => {
  const ms =
    typeof value === "number"
      ? value
      : value instanceof Date
        ? value.getTime()
        : Date.parse(value ?? "")
  return Number.isFinite(ms) ? ms : undefined
}

// Per-session streaming slot. Mirrors the fields the previous single-session
// store held (minus rollbackData, which is now top-level — see streamingStore).
interface SessionStreamState {
  messageContext?: MessageContext
  messageOrigin?:
    | "mcp"
    | "approval_outcome"
    | "workflow_authoring"
    | "system_notification"
    | "background_task"
  sourceContext?: string
  respondingAgent?: RespondingAgent
  mentionChain?: MentionChain
  pendingMessageId: string | null // temp ID of message in cache
  pendingSessionId: string | null
  pendingGraphID: string
  /** The feed projection which owns this stream's optimistic row. */
  pendingConversationKey: readonly string[]
  pendingInput: PromptV2Content[]
  /** Original send/start epoch ms for this turn; preserved across retirement and finalization. */
  startedAt: number
  // The turn began a new conversation in its thread (see OptimisticMessageOptions).
  // Kept on the slot because the slot, not the cache, is what the pending row
  // is rebuilt from when a cold thread's history replaces the cache mid-turn.
  conversationStart?: ConversationStart
  // Live Mode's Voice Agent sent this turn (see OptimisticMessageOptions);
  // kept on the slot for the same reason as conversationStart.
  voiceAgent?: boolean
  // Explicit reply target quote (DITTO-3400); kept on the slot so mid-turn
  // history refetches preserve the quote on the streaming user row.
  replyTo?: ResolvedMessageReply
  // The clientMessageID this turn was enqueued/sent with, so the chat-socket
  // bridge can match THIS turn's own WS echo frames and suppress only them
  // (per-turn dedupe). "" when the send path supplied none — an empty-id frame
  // is then treated as an unidentifiable echo (see isLocalEcho).
  clientMessageID: string
  // Remote websocket turns are identified independently from their thread.
  // Keeping both ids prevents a late terminal/replay frame for turn A from
  // mutating the live slot already owned by turn B on the same session.
  remoteStreamID?: string
  remoteTurnID?: string
  // When this remote stream was opened, on `feedDrawSequence`.
  remoteOpenedAt?: number
  // A Ditto Router turn (a Ditto Code run) that answers this device's queued
  // message streams under its own ids; this is the queue row's turn id, so the
  // row's durable completion still finds the slot.
  queueTurnID?: string
  // This device's composer started the turn through a chat command, so the
  // feed treats the `remote-*` slot as a local send (see ChatFeed's slide-up).
  localSend?: boolean
  finalizedPairID?: string
  // A durable queue `message: completed` frame is independent from the live
  // stream transport. When it arrives before (or instead of) stream.done, keep
  // rendering this slot until a post-completion conversation refetch succeeds.
  // Only a committed, non-manual head REST request started after completion
  // can hydrate a view. Cache writes and pre-completion reads are not proof.
  durableCompletionReadSequence?: number
  durableCompletionStartedViews?: Record<string, number>
  durableCompletionHydratedViews?: string[]
  durableCompletionRecoveryID?: number
  output: ContentV2[]
  pendingModerationText: string
  approvedModerationText: string
  generatedImagePartial?: string
  /** What Auto chose for this turn, announced before the first token. */
  autoDecision?: AutoDecision
}

// Streaming assistant state - only the assistant response is streaming,
// the user message is already in the cache
export interface StreamingAssistant {
  messageContext?: MessageContext
  messageOrigin?:
    | "mcp"
    | "approval_outcome"
    | "workflow_authoring"
    | "system_notification"
    | "background_task"
  pendingMessageId: string // temp ID of message in cache
  output: ContentV2[]
  pendingModerationText?: string
  generatedImagePartial?: string
  /** What Auto chose for this turn, announced before the first token. */
  autoDecision?: AutoDecision
  /** Live streaming args by tool call ID — signal-backed for guaranteed reactivity */
  streamingArgs: Accessor<Map<string, string>>
  /** Provenance of a remote turn (a Router-recorded turn's inference context). */
  sourceContext?: string
  /** Server-resolved agent answering this turn when an @mention stepped in. */
  respondingAgent?: RespondingAgent
  /** Server-resolved agent-to-agent mention hop metadata. */
  mentionChain?: MentionChain
  /** A `remote-*` slot this device's own command send started. */
  localSend?: boolean
  /** The server finished this turn; the slot only bridges until its durable
   *  row hydrates, so it renders as a finished reply, not a streaming one. */
  completed?: boolean
}

export interface RemoteStreamIdentity {
  messageContext?: MessageContext
  messageOrigin?:
    | "mcp"
    | "approval_outcome"
    | "workflow_authoring"
    | "system_notification"
    | "background_task"
  streamID?: string
  turnID?: string
  sourceContext?: string
  respondingAgent?: RespondingAgent
  mentionChain?: MentionChain
}

export interface ConversationFeedScope {
  uid: string
  accountVersion: number
  graphID: string
  sessionID: string
}

interface ConversationContextType {
  /** Resolve only the selected connector's native/legacy view, never a pending decision. */
  setConnectorPrivateHistory: (sessionID: string, enabled: boolean) => void
  /** Resolve a captured target against its current classification and principal. */
  resolveConversationFeedKey: (
    scope: ConversationFeedScope
  ) => readonly string[] | null
  messages: Accessor<Memory[]>
  streamingAssistant: Accessor<StreamingAssistant | null>
  /**
   * True while THIS device has an optimistic pending pair in the ACTIVE
   * thread (streaming or awaiting finalize). External refresh triggers (chat
   * socket bridge, focus refetch) must stay suppressed while this is true —
   * a refetch would serve server data without the optimistic pair.
   */
  hasActivePendingMessage: Accessor<boolean>
  /** First load with no cached data, actively fetching */
  isLoading: Accessor<boolean>
  /**
   * The observer is showing the PREVIOUS scope's feed as placeholder while the
   * newly-keyed (uncached) thread loads. `messages()` is already empty then.
   */
  isPlaceholderData: Accessor<boolean>
  /** The active graph+thread feed has a cache entry (instant render, no skeleton). */
  hasCachedFeed: () => boolean
  /** The conversation query is in an error state (cold-load fetch failed) */
  isError: Accessor<boolean>
  /** Currently fetching the next page of older messages */
  isFetchingNextPage: Accessor<boolean>
  /** Any conversation request is in flight. */
  isFetching: Accessor<boolean>
  /**
   * The feed on screen may be missing newer messages and a request for them is
   * in flight: it was just opened from cache, or this device was out of touch
   * for a while. False for the routine background refreshes of a conversation
   * the reader already has open and current.
   */
  isCatchingUp: Accessor<boolean>
  /** Has more pages to load (cached or from server) */
  hasNextPage: Accessor<boolean>
  /** Has cached pages not yet revealed (progressive reveal) */
  hasUnrevealedPages: Accessor<boolean>
  fetchNextPage: () => Promise<void>
  /** Automatic paging must not cancel an in-flight conversation refresh. */
  fetchNextPageIfIdle: (underfill?: boolean) => Promise<boolean>
  /**
   * The reader left before the older page arrived: abort that request and
   * keep the pages already held. A head refresh is never cancelled here.
   * Its `fetchNextPageIfIdle` then resolves false. True when one was aborted.
   */
  cancelOlderPageFetch: () => boolean
  /**
   * The reader is back at the latest message: release history read far back
   * through, keeping the newest pages and every page from the head down to
   * the one holding `oldestVisibleMessageId`. False when nothing was released.
   */
  releaseScrolledHistory: (oldestVisibleMessageId: string) => boolean
  /**
   * A release would be refused for now: a turn is in flight or the feed's
   * fetch is not idle (fetching or paused offline). Retry when it turns false.
   */
  releaseBlocked: Accessor<boolean>
  refetch: InfiniteQueryResult["refetch"]
  setRollbackData: (data: RollbackData | null) => void
  addOptimisticMessage: (
    input: PromptV2Content[],
    sessionId?: string | null,
    clientMessageID?: string,
    options?: OptimisticMessageOptions
  ) => string
  /**
   * Insert a server-confirmed command turn into the feed before its websocket
   * stream starts. The id matches startRemoteStream's synthetic id so the
   * outgoing message and streamed reply remain one stable conversation row.
   */
  addCommandMessage: (
    input: PromptV2Content[],
    sessionId: string | null,
    turnID: string,
    options?: OptimisticMessageOptions,
    sendingClientMessageID?: string
  ) => string
  /**
   * Draw a command-path turn the moment it is sent, before the server
   * acknowledges it, as `sending-<clientMessageID>`. The acknowledgement
   * renames it to `remote-<turnID>` in place (addCommandMessage with the same
   * clientMessageID), so the row drawn at send is the row that streams.
   */
  addSendingCommandMessage: (
    input: PromptV2Content[],
    sessionId: string | null,
    clientMessageID: string,
    options?: OptimisticMessageOptions
  ) => string
  /** Remove a `sending-*` row whose send never reached the server. */
  discardSendingCommandMessage: (
    sessionId: string | null,
    graphID: string,
    clientMessageID: string
  ) => void
  /**
   * Rename an unacknowledged `sending-<clientMessageID>` row to `remote-<turnID>`
   * in place when a `stream.start` frame arrives before the command ack, so the
   * first-send reply renders immediately on the first streaming token.
   */
  adoptSendingCommandMessage: (
    sessionId: string | null,
    graphID: string,
    clientMessageID: string,
    turnID: string
  ) => boolean
  updateOptimisticResponse: (responseChunk: string) => void
  addPendingModerationResponse: (responseChunk: string) => void
  approvePendingModerationResponse: (responseChunk: string) => void
  revealPendingModerationResponse: (responseText: string) => void
  flagOptimisticInputForAndroidModeration: (payload: unknown) => void
  /** Records the `model.routing` decision for this device's in-flight turn. */
  setAutoDecision: (routing: unknown) => void
  finalizeOptimisticMessage: (finalizedPairId: string) => void
  rollbackOptimisticMessage: (
    owner?: OptimisticRollbackOwner
  ) => RollbackData | null
  /**
   * Keeps a failed turn in the conversation, marked interrupted: the prompt
   * and whatever part of the reply streamed. False when the turn is no longer
   * this owner's (a late failure); the caller then rolls back.
   */
  interruptOptimisticMessage: (owner: OptimisticRollbackOwner) => boolean
  /** Drops an interrupted reply (its Retry sends the prompt again). */
  removeInterruptedMessage: (pairId: string) => void
  setImagePartial: (toolCallId: string, index: number, b64: string) => void
  setImageCompleted: (
    toolCallId: string,
    url: string,
    title: string,
    metadata?: Record<string, unknown>
  ) => void
  addToolCalls: (toolCalls: ToolCallInfo[]) => void
  addToolCallProgress: (toolCallData: ToolCallProgressData) => void
  addToolCallCompleted: (id: string, name: string) => void
  addToolResult: (toolResult: ToolCallResponse) => void
  addReasoningContent: (reasoningContent: string) => void
  setReasoningComplete: () => void
  setTokenUsage: (usage: TokenUsage) => void
  addSeedMemories: (seedMemories: {
    memories: Array<{
      pairID: string
      parent?: string
      preview?: string
      timestamp?: string
      cosineSim?: number
      recencyScore?: number
      frequencyScore?: number
      compositeScore?: number
      reranked?: boolean
      crossEncoderScore?: number
      rankBefore?: number
      rankAfter?: number
      retrievedBy?: "vector" | "lexical" | "hybrid"
      lexicalScore?: number
      vectorRank?: number
      lexicalRank?: number
    }>
    retrieval?: {
      w1Similarity: number
      w2Recency: number
      w3Frequency: number
      predictedIntent: string
      reranked?: boolean
      hybrid?: boolean
      lexicalHits?: number
    }
  }) => void
  cancelPrompt: () => Promise<boolean>
  /** True when the given resolved session id ("main") has an in-flight pair
   *  (local SSE OR remote WS stream). Drives "agent is streaming" UI. */
  isSessionStreaming: (sessionId: string, graphID?: string) => boolean
  /** True when any session has an in-flight local SSE or rendered remote WS
   *  stream. Used to serialize sends across agent threads without relying on
   *  event-latched global waiting flags. */
  isAnySessionStreaming: () => boolean
  /** Session ids ("main" for Main Ditto) with an in-flight pair in the given
   *  graph (default: the active one). Reactive. */
  streamingSessionIds: (graphID?: string) => string[]
  /** True only when the given WS frame is the echo of THIS device's own
   *  in-flight LOCAL (SSE) turn on that session, matched PER-TURN by
   *  clientMessageID — excludes remote WS-stream slots. The correct signal for
   *  suppressing a device's own turn WITHOUT dropping a concurrent turn's frames. */
  isLocalEcho: (
    sessionId: string,
    clientMessageID: string,
    graphID?: string
  ) => boolean
  /**
   * Finalize a queued turn that streamed on a session the user is NOT viewing:
   * drop the optimistic slot and refetch that feed (no scroll anchor to keep).
   */
  completeOptimisticMessageWithoutPair: (
    sessionId: string,
    graphID?: string
  ) => void
  /**
   * Begin live rendering a REMOTE (socket-driven) stream on the given session.
   * The optional optimistic input supplies the complete local user bubble while
   * stream.start content remains the fallback for remote/replayed turns.
   * `localSend` marks the slot as started by this device's composer; later
   * stream.start frames for the same turn keep the mark.
   */
  /** Record the exact queue row the server has started, before its Router stream arrives. */
  markCommandMessageRunning: (
    sessionId: string,
    graphID: string,
    turnID: string
  ) => void
  startRemoteStream: (
    sessionId: string,
    content: string,
    graphID?: string,
    identity?: RemoteStreamIdentity,
    optimisticInput?: PromptV2Content[],
    localSend?: boolean
  ) => void
  /** Append a streamed DELTA token to a session's remote streaming slot. */
  appendRemoteStream: (
    sessionId: string,
    delta: string,
    graphID?: string,
    identity?: RemoteStreamIdentity
  ) => void
  /** Append a reasoning DELTA to a session's remote streaming slot. */
  appendRemoteReasoning: (
    sessionId: string,
    delta: string,
    graphID?: string,
    identity?: RemoteStreamIdentity
  ) => void
  /** Add retrieved seed memories to a session's remote streaming slot. */
  addRemoteSeedMemories: (
    sessionId: string,
    seedMemories: unknown,
    graphID?: string,
    identity?: RemoteStreamIdentity
  ) => void
  /** Mark the remote queued prompt as explicit for Android display policy. */
  /** Records the `model.routing` decision for a remote (socket) turn. */
  setRemoteAutoDecision: (
    sessionId: string,
    data: unknown,
    graphID?: string,
    identity?: RemoteStreamIdentity
  ) => void
  flagRemoteInputForAndroidModeration: (
    sessionId: string,
    data: unknown,
    graphID?: string,
    identity?: RemoteStreamIdentity
  ) => void
  /** Attach terminal token/cost usage to a remote streaming slot. */
  setRemoteTokenUsage: (
    sessionId: string,
    usage: TokenUsage,
    graphID?: string,
    identity?: RemoteStreamIdentity
  ) => void
  /** Mark the current reasoning block complete for a remote stream. */
  completeRemoteReasoning: (
    sessionId: string,
    graphID?: string,
    identity?: RemoteStreamIdentity
  ) => void
  /** Apply one tool-call argument delta to a remote stream. */
  addRemoteToolCallProgress: (
    sessionId: string,
    data: unknown,
    graphID?: string,
    identity?: RemoteStreamIdentity
  ) => void
  /** Mark a remote tool call complete (and seed image-result UI when needed). */
  addRemoteToolCallCompleted: (
    sessionId: string,
    data: unknown,
    graphID?: string,
    identity?: RemoteStreamIdentity
  ) => void
  /** Append a remote tool result block. */
  addRemoteToolResult: (
    sessionId: string,
    data: unknown,
    graphID?: string,
    identity?: RemoteStreamIdentity
  ) => void
  /** Apply a progressive image preview to a remote stream. */
  setRemoteImagePartial: (
    sessionId: string,
    data: unknown,
    graphID?: string,
    identity?: RemoteStreamIdentity
  ) => void
  /** Apply a completed image to a remote stream. */
  setRemoteImageCompleted: (
    sessionId: string,
    data: unknown,
    graphID?: string,
    identity?: RemoteStreamIdentity
  ) => void
  /** Reconcile an artifact presentation with a remote image tool result. */
  presentRemoteArtifact: (
    sessionId: string,
    data: unknown,
    graphID?: string,
    identity?: RemoteStreamIdentity
  ) => void
  /** Remember the durable pair id announced before the terminal frame. */
  setRemotePairID: (
    sessionId: string,
    pairID: string,
    graphID?: string,
    identity?: RemoteStreamIdentity
  ) => void
  /**
   * Prepare a failed command turn's `remote-<turnID>` row for a retry of the
   * same turn: keep the prompt, drop the previous attempt's error output, and
   * recreate the row from `input` when it is gone (e.g. after a reload, where
   * only the failed card survived).
   */
  restartCommandMessage: (
    input: PromptV2Content[],
    sessionId: string | null,
    graphID: string,
    turnID: string
  ) => void
  /**
   * The durable queue row says turn `turnID` saved pair `pairID`
   * (`metadata.resultPairID`). Rename that turn's `remote-<turnID>` row to the
   * pair, as `pair.created`/`stream.done` would have, so a device that missed
   * those frames (backgrounded through an approval pause, reconnect with
   * `resume.miss`) does not keep the sent message pinned as the newest row.
   */
  adoptQueuedTurnPair: (
    sessionId: string | null,
    graphID: string,
    turnID: string,
    pairID: string
  ) => void
  /**
   * Forget a command turn's `remote-<turnID>` row, e.g. when its failed turn
   * is dismissed: the timeline hides that row only while the turn is failed.
   */
  discardCommandMessage: (
    sessionId: string | null,
    graphID: string,
    turnID: string
  ) => void
  /**
   * Put a message sent mid-reply into the reply it joined, and stop drawing it
   * as a row of its own. Does nothing without that reply's live output.
   */
  addRemoteUserMessage: (
    sessionId: string,
    data: unknown,
    graphID?: string,
    identity?: RemoteStreamIdentity
  ) => void
  /** The message runs as its own turn after all: draw its row again. */
  releaseJoinedMessage: (turnID: string) => void
  /** Finalize only the matching remote turn, preserving its DOM row in-place. */
  finishRemoteStream: (
    sessionId: string,
    pairID?: string,
    graphID?: string,
    identity?: RemoteStreamIdentity,
    errorMessage?: string
  ) => void
  confirmRemoteStreamCompletion: (
    sessionId: string,
    graphID?: string,
    identity?: RemoteStreamIdentity
  ) => void
  /**
   * Settle the send's placeholder when its queue row ended (canceled or
   * failed) before any stream started for it. `canceled` also drops the
   * send's still-unanswered bubble (a stopped Ditto Code follow-up).
   */
  settleUnstartedRemoteStream: (
    sessionId: string,
    graphID?: string,
    turnID?: string,
    options?: { canceled?: boolean; canceledQueueRow?: boolean }
  ) => void
  /** Drop a matching session stream without finalizing (stop/resume miss). */
  clearRemoteStream: (
    sessionId: string,
    graphID?: string,
    identity?: RemoteStreamIdentity
  ) => void
  /** Refetch a single conversation feed by resolved session id. */
  invalidateConversation: (sessionId: string, graphID?: string) => void
  /** Refetch every conversation feed (all users/graphs/sessions). */
  invalidateAllConversations: () => void
}

const isFinalImageResultContent = (content: string | undefined) =>
  !!content && !content.startsWith("data:")

const parseMetadataRecord = (value: string | undefined) => {
  if (!value) return {}
  try {
    const parsed = JSON.parse(value)
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
  } catch {
    // Plain-text tool outputs have no structured metadata.
  }
  return {}
}

const mergeImageResultMetadata = (
  existingOutput: string | undefined,
  title: string,
  metadata: Record<string, unknown> = {}
) => {
  const existing = parseMetadataRecord(existingOutput)
  const merged = { ...existing, ...metadata }
  merged.title = title || String(merged.title ?? "Image")
  return merged
}

const removeLeadingRunes = (text: string, runeCount: number) => {
  if (runeCount <= 0) return text
  return Array.from(text).slice(runeCount).join("")
}

const takeLeadingRunes = (text: string, runeCount: number) => {
  if (runeCount <= 0 || !text) return { taken: "", remaining: text }
  const runes = Array.from(text)
  return {
    taken: runes.slice(0, runeCount).join(""),
    remaining: runes.slice(runeCount).join(""),
  }
}

const textRuneCount = (text: string) => Array.from(text).length

/**
 * A stream.start echo's text-only input, plus the non-text parts (images,
 * files) of the command row this device drew for the same turn. The stream's
 * own text stays: a Router turn's start frame carries the harness prompt, not
 * the typed text. With no attachments on the row, the echo is unchanged.
 */
const STORED_ONLY_CONTENT_TYPES = new Set<string>([
  "tool_call",
  "tool_result",
  "tool_result_image",
  "reasoning",
  "seed_memories",
  "token_usage",
  "compaction",
  "user_message",
])
const isPromptPart = (part: ContentV2): part is PromptV2Content =>
  !STORED_ONLY_CONTENT_TYPES.has(part.type)
const withCommandAttachments = (
  streamInput: PromptV2Content[],
  commandInput: readonly ContentV2[]
): PromptV2Content[] => {
  const promptInput = commandInput.filter(isPromptPart)
  const attachments = promptInput.filter((part) => part.type !== "text")
  if (attachments.length === 0) return streamInput
  if (streamInput.length === 0) return promptInput
  return [
    ...streamInput,
    ...attachments.filter(
      (part) =>
        !streamInput.some(
          (own) => own.type === part.type && own.content === part.content
        )
    ),
  ]
}

const ANDROID_MODERATION_REVEAL_RUNES = 16
const ANDROID_MODERATION_REVEAL_INTERVAL_MS = 45

const appendTextOutput = (output: ContentV2[], text: string) => {
  if (!text) return

  // token_usage is terminal message metadata and must remain the footer. On
  // Android, usage can arrive while moderation-approved text is still being
  // revealed locally; socket streams can also deliver a late text delta. In
  // either case, append immediately before the footer so the response remains
  // one continuous Markdown block instead of text → usage → text.
  const tokenUsageIndex = output.findIndex(
    (item) => item.type === "token_usage"
  )
  const textInsertionIndex =
    tokenUsageIndex === -1 ? output.length : tokenUsageIndex
  const previousItem = output[textInsertionIndex - 1]

  if (previousItem?.type === "text") {
    previousItem.content += text
    return
  }

  output.splice(textInsertionIndex, 0, {
    type: "text" as const,
    content: text,
  })
}

/** Put a message sent mid-reply into the reply, once. */
const appendUserMessageOutput = (
  output: ContentV2[],
  id: string,
  content: string
) => {
  if (
    output.some((part) => part.type === "user_message" && part.messageId === id)
  )
    return
  const usageIndex = output.findIndex((part) => part.type === "token_usage")
  output.splice(usageIndex === -1 ? output.length : usageIndex, 0, {
    type: "user_message",
    messageId: id,
    content,
  })
}

const appendReasoningOutput = (output: ContentV2[], content: string) => {
  if (!content) return
  const last = output[output.length - 1]
  if (last?.type === "reasoning") {
    last.content += content
    last.isStreaming = true
    return
  }
  output.push({ type: "reasoning", content, isStreaming: true })
}

const completeReasoningOutput = (output: ContentV2[]) => {
  for (let index = output.length - 1; index >= 0; index--) {
    if (output[index]?.type === "reasoning") {
      output[index]!.isStreaming = false
      return
    }
  }
}

const appendSeedMemoriesOutput = (
  output: ContentV2[],
  seedMemories: unknown
) => {
  if (!seedMemories || typeof seedMemories !== "object") return
  const memories = (seedMemories as Record<string, unknown>).memories
  if (!Array.isArray(memories) || memories.length === 0) return
  // This event is part of the streamed activity timeline. Prepending it makes
  // a later retrieval appear before earlier reasoning/tools and can also join
  // reasoning deltas that were separated by the retrieval.
  output.push({
    type: "seed_memories",
    content: JSON.stringify(seedMemories),
  })
}

const ConversationContext = createContext<ConversationContextType | null>(null)

export function ConversationProvider(props: { children: JSX.Element }) {
  const { user, accountScopedStateVersion } = useAuth()
  const activeKgID = useActiveGraphKgID()
  const activeConversationGraphID = () => activeKgID() ?? UNRESOLVED_GRAPH_SCOPE
  const queryClient = useQueryClient()
  const threadsCtx = useThreads()
  const {
    activeThreadId,
    acknowledgeSelectedThreadRead,
    selectedReadState,
    touchSession,
  } = threadsCtx
  const getConversationSessionId = (sessionId?: string | null) =>
    sessionId ?? "main"
  const getConversationStreamKey = (
    sessionId?: string | null,
    graphID = activeConversationGraphID()
  ) => `${graphID}\x00${getConversationSessionId(sessionId)}`
  const currentConversationSessionId = () => activeThreadId() ?? "main"
  // Native connector rows already represent imported batches. Keep their private
  // conversation projection in a separate cache, including background stream
  // writes after navigation. Classification belongs to one authenticated scope.
  const [connectorPrivateScopes, setConnectorPrivateScopes] = createSignal<
    ReadonlySet<string>
  >(new Set())
  const privateHistoryScope = (
    uid: string,
    graphID: string,
    sessionID: string
  ) => JSON.stringify([accountScopedStateVersion(), uid, graphID, sessionID])
  const excludesConnectorBatches = (
    uid: string,
    graphID: string,
    sessionID: string
  ) =>
    connectorPrivateScopes().has(privateHistoryScope(uid, graphID, sessionID))
  const conversationKeys = {
    list: (
      uid: string,
      graphID: string,
      sessionID: string,
      exclude = excludesConnectorBatches(uid, graphID, sessionID)
    ) => {
      const key = ["conversations", uid, graphID, sessionID] as const
      return exclude ? ([...key, "connector-private"] as const) : key
    },
  }
  const resolveConversationFeedKey = (scope: ConversationFeedScope) => {
    if (
      scope.uid !== user()?.uid ||
      scope.accountVersion !== accountScopedStateVersion()
    )
      return null
    return conversationKeys.list(scope.uid, scope.graphID, scope.sessionID)
  }
  const setConnectorPrivateHistory = (sessionID: string, enabled: boolean) => {
    const uid = user()?.uid
    if (
      !uid ||
      sessionID !== currentConversationSessionId() ||
      sessionID === "main"
    )
      return
    const scope = privateHistoryScope(
      uid,
      activeConversationGraphID(),
      sessionID
    )
    const principalPrefix =
      JSON.stringify([accountScopedStateVersion(), uid]).slice(0, -1) + ","
    setConnectorPrivateScopes((previous) => {
      const retained = [...previous].filter((entry) =>
        entry.startsWith(principalPrefix)
      )
      if (retained.length === previous.size && previous.has(scope) === enabled)
        return previous
      const next = new Set(retained)
      if (enabled) next.add(scope)
      else next.delete(scope)
      return next
    })
  }
  const currentConversationScopeKey = () =>
    [
      accountScopedStateVersion(),
      user()?.uid ?? "",
      activeConversationGraphID(),
      currentConversationSessionId(),
      excludesConnectorBatches(
        user()?.uid ?? "",
        activeConversationGraphID(),
        currentConversationSessionId()
      ),
    ].join(":")

  // Per-graph/thread streaming state - tracks only the streaming output; the user
  // message is already in the query cache. The store is a map keyed by the
  // graph + RESOLVED session id ("main" for the default thread) so that streams
  // with the same thread id in different graphs cannot overwrite one another.
  // With a single active session it
  // holds exactly one entry and behaves byte-identically to the previous
  // single-session store.
  const [streamingStore, setStreamingStore] = createStore<{
    bySession: Record<string, SessionStreamState>
    // rollbackData is NOT per-session: it is the local composer's restore
    // payload, set the moment Send is pressed (BEFORE any optimistic pair
    // exists) and only one local send is initiated at a time. Keeping it
    // top-level preserves that ordering.
    rollbackData: RollbackData | null
  }>({
    bySession: {},
    rollbackData: null,
  })

  type BodyEvidence = { kind: "read"; sequence: number } | { kind: "manual" }
  let bodyEvidence = new WeakMap<object, WeakMap<object, BodyEvidence>>()
  type PageReadAttempt = {
    sequences: Map<string, number>
    headToken?: string
    /** Older pages requested alongside the head, by cursor. */
    ahead?: Map<
      string,
      {
        size?: number
        sequence: number
        page: ReturnType<typeof fetchConversationHistoryPage>
      }
    >
  }
  let pageReadAttempts = new WeakMap<object, PageReadAttempt>()
  let contentObservations = new WeakMap<
    object,
    { scope: string; output: string; sequence: number }
  >()
  // Observe exact buffer changes only at read/snapshot boundaries, not per token.
  // Pair-created, provenance and replay bookkeeping do not change this clock.
  const observeStreamContent = (slot: SessionStreamState) => {
    const scope = JSON.stringify([
      accountScopedStateVersion(),
      ...slot.pendingConversationKey.slice(0, 4),
      slot.pendingMessageId,
      slot.remoteStreamID,
      slot.remoteTurnID,
    ])
    const output = JSON.stringify(snapshot(slot.output))
    const raw = slot
    const previous = contentObservations.get(raw)
    if (previous?.scope === scope && previous.output === output)
      return previous.sequence
    const sequence = ++conversationReadSequence
    contentObservations.set(raw, { scope, output, sequence })
    return sequence
  }

  const streamConversationKey = (
    slot: SessionStreamState | undefined,
    sessionID: string,
    graphID: string
  ): readonly string[] =>
    slot?.pendingConversationKey ??
    conversationKeys.list(user()?.uid ?? "", graphID, sessionID)
  const refreshOtherConversationViews = (ownerKey: readonly string[]) => {
    // Refresh other existing projections after settlement. Copying pages would
    // mix imported batches/cursors into private history; only REST may fill them.
    void queryClient.invalidateQueries({
      queryKey: ownerKey.slice(0, 4),
      predicate: (entry) =>
        JSON.stringify(entry.queryKey) !== JSON.stringify(ownerKey),
    })
  }

  const cancelOwnerConversationRead = (ownerKey: readonly string[]) => {
    const state = queryClient.getQueryState(ownerKey)
    if (!state || state.fetchStatus === "idle") return false
    // TanStack restores its last cache snapshot synchronously on cancellation.
    // Cancel BEFORE writing the receipt, retaining existing pages and cursors;
    // the old request must never replace a now-confirmed answer.
    void queryClient.cancelQueries(
      { queryKey: ownerKey, exact: true },
      { revert: true }
    )
    return true
  }

  const refreshReceiptConversationViews = (
    ownerKey: readonly string[],
    ownerReadCanceled: boolean
  ) => {
    // A canceled cold read has not supplied its head or pagination cursor yet.
    // Start a fresh read after settlement; inactive owners stay stale until
    // selected, and a failed read can retry through focus/reconnect/refetch.
    if (ownerReadCanceled)
      void queryClient.invalidateQueries({ queryKey: ownerKey, exact: true })
    refreshOtherConversationViews(ownerKey)
  }

  const reconcileOtherConversationViews = (
    ownerKey: readonly string[],
    pendingID: string,
    confirmed: Memory,
    options: NonNullable<Parameters<typeof reconcileConfirmedPair>[3]> = {}
  ) => {
    const views = {
      queryKey: ownerKey.slice(0, 4),
      predicate: (entry: { queryKey: readonly unknown[] }) =>
        (entry.queryKey.length === 4 ||
          (entry.queryKey.length === 5 &&
            entry.queryKey[4] === "connector-private")) &&
        JSON.stringify(entry.queryKey) !== JSON.stringify(ownerKey),
    }
    // A read started before the receipt cannot replace this completed pair
    // with its earlier partial answer. The following refetch remains independent.
    void queryClient.cancelQueries(views)
    queryClient.setQueriesData<InfiniteData<ConversationResponse>>(
      views,
      (data) => reconcileConfirmedPair(data, pendingID, confirmed, options)
    )
    notifyConversationCacheMutation()
  }

  // The session whose stream the single-argument mutators
  // (updateOptimisticResponse, addToolCall*, moderation, finalize, …) target.
  // The socket/SSE driver produces events for one active stream at a time under
  // the current nav lock; addOptimisticMessage points this at the session it
  // created. Background-session completion uses the explicit
  // completeOptimisticMessageWithoutPair(sessionId) path instead.
  const [activeStreamKey, setActiveStreamKey] = createSignal<string | null>(
    null
  )

  const activeStreamSlot = (): SessionStreamState | undefined => {
    const key = activeStreamKey()
    return key == null ? undefined : streamingStore.bySession[key]
  }

  // Guard + target the active session's slot for a produce mutation. No-ops when
  // no stream is active — parity with the old `if (!pendingMessageId) return`.
  const mutateActiveStream = (fn: (state: SessionStreamState) => void) => {
    const key = activeStreamKey()
    if (key == null) return
    setStreamingStore((state) => {
      fn(state.bySession[key])
    })
  }

  const remoteStreamMatches = (
    state: SessionStreamState | undefined,
    identity?: RemoteStreamIdentity
  ) => {
    if (!state?.pendingMessageId?.startsWith("remote-")) return false
    if (!identity) return true
    if (
      identity.streamID &&
      state.remoteStreamID &&
      identity.streamID !== state.remoteStreamID
    ) {
      return false
    }
    if (
      identity.turnID &&
      state.remoteTurnID &&
      identity.turnID !== state.remoteTurnID
    ) {
      return false
    }
    return true
  }

  // Target a SPECIFIC session's slot for a produce mutation (NOT the active-stream
  // pointer, which is reserved for local SSE turns). Used by the remote-stream
  // ingestion path so a socket-driven queued turn writes its own session's slot.
  // No-ops when that session has no slot yet.
  const mutateStream = (
    sessionId: string,
    fn: (state: SessionStreamState) => void,
    graphID?: string,
    identity?: RemoteStreamIdentity
  ) => {
    const key = getConversationStreamKey(sessionId, graphID)
    // Match against the latest slot: one opened while a read was pending is
    // not yet visible to a plain read (DITTO-2041).
    if (
      !latest(() =>
        remoteStreamMatches(streamingStore.bySession[key], identity)
      )
    )
      return
    setStreamingStore((state) => {
      const slot = state.bySession[key]
      if (!slot) return
      if (identity?.respondingAgent) {
        slot.respondingAgent = identity.respondingAgent
      }
      if (identity?.mentionChain) {
        slot.mentionChain = identity.mentionChain
      }
      fn(slot)
    })
  }

  const clearSessionStream = (key: string) => {
    // MUST use produce + delete: assigning a fresh object to the "bySession"
    // path MERGES (Solid store setters never drop keys), leaving a stale slot
    // whose pendingMessageId keeps streamingAssistant alive and double-renders
    // the finalized turn. produce mutates the proxy in place and removes the key.
    setStreamingStore((state) => {
      ;((bySession) => {
        delete bySession[key]
      })(state.bySession)
    })
    if (activeStreamKey() === key) setActiveStreamKey(null)
  }

  /** True when the given resolved session id ("main") has an in-flight pair
   *  (LOCAL SSE turn OR a remote WS stream). Drives "agent is streaming" UI. */
  const isSessionStreaming = (sessionId: string, graphID?: string) => {
    const slot =
      streamingStore.bySession[getConversationStreamKey(sessionId, graphID)]
    return (
      !!slot?.pendingMessageId && slot.durableCompletionRecoveryID === undefined
    )
  }
  const streamingSessionIds = (graphID = activeConversationGraphID()) => {
    const prefix = `${graphID}\x00`
    return Object.entries(streamingStore.bySession)
      .filter(
        ([key, slot]) =>
          key.startsWith(prefix) &&
          !!slot.pendingMessageId &&
          slot.durableCompletionRecoveryID === undefined
      )
      .map(([key]) => key.slice(prefix.length))
  }
  const isAnySessionStreaming = () =>
    Object.values(streamingStore.bySession).some(
      (slot) =>
        !!slot.pendingMessageId &&
        slot.durableCompletionRecoveryID === undefined
    )

  /**
   * True only when the incoming WS frame is the echo of THIS device's own
   * in-flight LOCAL (SSE-driven) turn on the session — matched PER-TURN by
   * clientMessageID. This is what the chat-socket bridge suppresses.
   *
   * Why per-turn (not per-session): two near-simultaneous sends on ONE session
   * — an interactive turn plus a rapidly-queued follow-up — both live under one
   * session slot. A per-session "does this session have a local pair" check
   * (the old isLocalSessionStreaming) can only represent ONE of them, so the
   * OTHER turn's real content frames were wrongly suppressed and its message
   * stalled on an empty skeleton (dropped). Matching the frame's clientMessageID
   * against the slot's own recorded id suppresses ONLY the turn that owns the
   * local slot; a different turn's frames fall through and render live.
   *
   * Exclusions / edge cases:
   * - Remote WS-stream slots (pendingMessageId `remote-*`) are NEVER echoes:
   *   they are DRIVEN by these frames, so return false and let them render.
   * - Empty clientMessageID (older/edge frames, or a slot that recorded none):
   *   we cannot positively identify the frame as a DIFFERENT turn, and a local
   *   optimistic pair is in flight, so we conservatively treat it as this turn's
   *   own (possibly unstamped) echo and suppress — never clobbering the
   *   locally-rendered SSE slot with a spurious remote stream. Queued follow-ups
   *   always carry a real clientMessageID, so this never drops them.
   */
  const isLocalEcho = (
    sessionId: string,
    clientMessageID: string,
    graphID?: string
  ) => {
    const slot =
      streamingStore.bySession[getConversationStreamKey(sessionId, graphID)]
    const id = slot?.pendingMessageId
    // No LOCAL optimistic slot on this session (or it's a remote stream slot):
    // this frame is not an echo of a local turn → render it.
    if (!id || id.startsWith("remote-")) return false
    const localCmid = slot?.clientMessageID ?? ""
    // Both ids known → exact per-turn match: suppress only THIS turn's echo, so
    // a concurrent turn (different clientMessageID) renders instead of dropping.
    if (clientMessageID && localCmid) return clientMessageID === localCmid
    // Ambiguous (frame or slot lacks a clientMessageID) while a local pair is in
    // flight → treat as this turn's own echo and suppress (safe: preserves the
    // pre-fix single-send behavior and never renders a duplicate/ghost turn).
    return true
  }

  const hasActivePendingMessage = () => {
    const slot =
      streamingStore.bySession[
        getConversationStreamKey(
          activeThreadId() ?? "main",
          activeConversationGraphID()
        )
      ]
    // Once the durable queue says the turn completed, the synthetic row is a
    // recovery placeholder rather than an in-flight local mutation. Refetches
    // are now required (and safe) so the persisted pair can replace it.
    return (
      !!slot?.pendingMessageId && slot.durableCompletionRecoveryID === undefined
    )
  }

  // Signal-backed map for live streaming tool call args
  // Store proxy reactivity may not propagate through <For> + memo chains for deeply nested
  // property mutations, so we use a plain signal that's guaranteed to trigger re-renders.
  const [streamingArgs, setStreamingArgs] = createSignal<Map<string, string>>(
    new Map()
  )
  const [remoteStreamingArgs, setRemoteStreamingArgs] = createSignal<
    Map<string, Map<string, string>>
  >(new Map())
  const emptyStreamingArgs = new Map<string, string>()

  const setRemoteStreamingArgsForSession = (
    sessionId: string,
    update: (current: Map<string, string>) => Map<string, string>
  ) => {
    setRemoteStreamingArgs((all) => {
      const next = new Map(all)
      next.set(sessionId, update(all.get(sessionId) ?? emptyStreamingArgs))
      return next
    })
  }

  const clearRemoteStreamingArgs = (sessionId: string) => {
    setRemoteStreamingArgs((all) => {
      if (!all.has(sessionId)) return all
      const next = new Map(all)
      next.delete(sessionId)
      return next
    })
  }

  let durableCompletionRecoverySequence = 0
  let conversationReadSequence = 0
  const retireDurablyHydratedStream = (
    key: string,
    pendingMessageID: string | null,
    recoveryID: number,
    ownerHydrated = false
  ) => {
    const current = streamingStore.bySession[key]
    if (
      !current ||
      current.pendingMessageId !== pendingMessageID ||
      current.durableCompletionRecoveryID !== recoveryID
    ) {
      return
    }

    const ownerKey = current.pendingConversationKey
    const selectedKey = conversationKeys.list(
      ownerKey[1],
      ownerKey[2],
      ownerKey[3]
    )
    const selectedState = queryClient.getQueryState(selectedKey)
    const hydrated = current.durableCompletionHydratedViews?.includes(
      JSON.stringify(selectedKey)
    )
    // No pair ID arrived, so a row cannot be matched to this stream safely.
    // An owner read must not remove the only answer visible in another view.
    // Keep the overlay until that selected projection has its own successful
    // post-completion read; neither imports nor cursor state cross the boundary.
    if (
      !hydrated ||
      selectedState?.status !== "success" ||
      selectedState.fetchStatus !== "idle"
    ) {
      if (ownerHydrated) refreshOtherConversationViews(ownerKey)
      return
    }

    const ownerGraphID = ownerKey[2] ?? ""
    const ownerSessionID = ownerKey[3] ?? "main"
    const queueTurnID = current.queueTurnID
    clearRemoteStreamingArgs(key)
    clearSessionStream(key)
    if (pendingMessageID?.startsWith("remote-")) {
      discardCommandRow(
        ownerSessionID,
        ownerGraphID,
        pendingMessageID,
        ownerKey
      )
    }
    if (queueTurnID) {
      discardCommandMessage(ownerSessionID, ownerGraphID, queueTurnID, ownerKey)
    }
    refreshOtherConversationViews(ownerKey)
  }

  // Create accessor for consumers — reflects the ACTIVE THREAD's stream (the one
  // ChatFeed renders). Byte-identical for a single session (the one stream is in
  // the active thread); when a background session streams it is not shown here.
  const streamingAssistant = (): StreamingAssistant | null => {
    const sessionId = activeThreadId() ?? "main"
    const streamKey = getConversationStreamKey(
      sessionId,
      activeConversationGraphID()
    )
    const slot = streamingStore.bySession[streamKey]
    if (!slot?.pendingMessageId) return null
    const isRemote = slot.pendingMessageId.startsWith("remote-")
    return {
      pendingMessageId: slot.pendingMessageId,
      sourceContext: slot.sourceContext,
      messageOrigin: slot.messageOrigin,
      messageContext: slot.messageContext,
      respondingAgent: slot.respondingAgent,
      mentionChain: slot.mentionChain,
      localSend: slot.localSend,
      output: slot.output,
      pendingModerationText: slot.pendingModerationText,
      generatedImagePartial: slot.generatedImagePartial,
      autoDecision: slot.autoDecision,
      completed: slot.durableCompletionRecoveryID !== undefined,
      streamingArgs: isRemote
        ? () => remoteStreamingArgs().get(streamKey) ?? emptyStreamingArgs
        : streamingArgs,
    }
  }
  let refetchTimer: ReturnType<typeof setTimeout> | undefined
  let moderationRevealTimer: ReturnType<typeof setTimeout> | undefined
  let deferredFinalizePairId: string | undefined

  // Clean up any pending refetch timer on unmount
  onCleanup(() => {
    if (refetchTimer) clearTimeout(refetchTimer)
    if (moderationRevealTimer) clearTimeout(moderationRevealTimer)
  })

  const clearModerationRevealTimer = () => {
    if (moderationRevealTimer) {
      clearTimeout(moderationRevealTimer)
      moderationRevealTimer = undefined
    }
  }

  const resetModerationRevealState = () => {
    clearModerationRevealTimer()
    deferredFinalizePairId = undefined
  }

  interface RetiredRemoteStream {
    pendingID: string
    sessionID: string
    graphID: string
    streamID: string
    turnID: string
    pairID: string
    queueTurnID?: string
    conversationKey: readonly string[]
    snapshot: Memory
    contentSequence: number
    newerIDs: Set<string>
  }
  const retiredRemoteStreams = new Map<string, RetiredRemoteStream>()
  onCleanup(() => retiredRemoteStreams.clear())
  const rememberNewerRemoteRow = (
    sessionID: string,
    graphID: string,
    pendingID: string,
    pairID?: string
  ) => {
    for (const retired of new Set(retiredRemoteStreams.values())) {
      if (retired.sessionID !== sessionID || retired.graphID !== graphID)
        continue
      if (!pairID) retired.newerIDs.add(pendingID)
      else if (retired.newerIDs.has(pendingID)) retired.newerIDs.add(pairID)
    }
  }
  const retiredInsertion = (retired: RetiredRemoteStream) => ({
    sourceOrder:
      queryClient
        .getQueryData<InfiniteData<ConversationResponse>>(
          retired.conversationKey
        )
        ?.pages.flatMap((page) => page.items.map((row) => row.id)) ?? [],
    newerIDs: retired.newerIDs,
  })
  const sameRetiredPair = (
    left: RetiredRemoteStream,
    right: RetiredRemoteStream
  ) =>
    !!left.pairID &&
    left.pairID === right.pairID &&
    JSON.stringify(left.conversationKey.slice(0, 4)) ===
      JSON.stringify(right.conversationKey.slice(0, 4))
  const retiredPairStreams = (retired: RetiredRemoteStream) => [
    retired,
    ...new Set(
      [...retiredRemoteStreams.values()].filter(
        (candidate) =>
          candidate !== retired && sameRetiredPair(retired, candidate)
      )
    ),
  ]
  const latestRetiredBody = (streams: RetiredRemoteStream[]) =>
    streams.reduce((latest, candidate) =>
      candidate.contentSequence > latest.contentSequence ? candidate : latest
    )
  const retiredBodyChoice = (
    retired: RetiredRemoteStream,
    aliases = retiredPairStreams(retired)
  ) => {
    // Process-local producers can expose the same persisted turn under distinct
    // stream IDs. Their exact receipt joins bodies, never prompt/clock similarity.
    retired = latestRetiredBody(aliases)
    const owner = retired.conversationKey
    const alternate =
      owner.length === 5 ? owner.slice(0, 4) : [...owner, "connector-private"]
    let canonical: Memory | undefined
    let output = retired.snapshot.output
    let sequence = retired.contentSequence
    for (const queryKey of [owner, alternate]) {
      const query = queryClient.getQueryCache().find({ queryKey, exact: true })
      const data =
        queryClient.getQueryData<InfiniteData<ConversationResponse>>(queryKey)
      for (const row of data?.pages.flatMap((page) => page.items) ?? []) {
        if (!retired.pairID || row.id !== retired.pairID) continue
        canonical ??= row
        const evidence = query && bodyEvidence.get(query)?.get(row)
        // Persisted/legacy canonical rows have no causal evidence; do not
        // downgrade their authority based on an invented clock.
        if (!evidence) return { canonical: row, output: row.output }
        if (evidence.kind === "read" && evidence.sequence >= sequence) {
          canonical = row
          output = row.output
          sequence = evidence.sequence
        }
      }
    }
    return { canonical, output }
  }

  const runningCommandTurns = new Map<string, string>()
  onCleanup(() => runningCommandTurns.clear())
  const resetStreamingState = () => {
    runningCommandTurns.clear()
    retiredRemoteStreams.clear()
    bodyEvidence = new WeakMap()
    pageReadAttempts = new WeakMap()
    contentObservations = new WeakMap()
    setStreamingArgs(new Map())
    setRemoteStreamingArgs(new Map())
    resetModerationRevealState()
    // Per-session refactor: clear every session's stream slot + the top-level
    // composer rollback. (The old single-session fields now live per-slot in
    // bySession, so a full reset just empties the map.)
    setStreamingStore((state) => {
      state.bySession = {}
      state.rollbackData = null
    })
  }

  createEffect(
    () => `${accountScopedStateVersion()}:${user()?.uid ?? ""}`,
    (_scope, previous) => {
      if (previous !== undefined) resetStreamingState()
    }
  )

  const runModerationRevealTick = () => {
    moderationRevealTimer = undefined

    let shouldContinue = false
    mutateActiveStream((state) => {
      if (!state.pendingMessageId || !state.approvedModerationText) {
        state.approvedModerationText = ""
        return
      }

      const { taken, remaining } = takeLeadingRunes(
        state.approvedModerationText,
        ANDROID_MODERATION_REVEAL_RUNES
      )
      state.approvedModerationText = remaining
      state.pendingModerationText = removeLeadingRunes(
        state.pendingModerationText,
        textRuneCount(taken)
      )
      appendTextOutput(state.output, taken)
      shouldContinue = remaining.length > 0
    })

    if (shouldContinue) {
      scheduleModerationReveal()
      return
    }

    if (deferredFinalizePairId) {
      const finalizedPairId = deferredFinalizePairId
      deferredFinalizePairId = undefined
      finalizeOptimisticMessageNow(finalizedPairId)
    }
  }

  const scheduleModerationReveal = () => {
    if (moderationRevealTimer) return
    moderationRevealTimer = setTimeout(
      runModerationRevealTick,
      ANDROID_MODERATION_REVEAL_INTERVAL_MS
    )
  }

  // Read rows and cache notifications from the same source. The query data
  // proxy reconciles in place, so its identity cannot version replacements.
  const [conversationCacheVersion, setConversationCacheVersion] = createSignal(
    0,
    {
      // Bumped from query-cache events, which query-core can emit while a
      // query compute builds its cache entry, i.e. inside an owned scope.
      ownedWrite: true,
    }
  )
  const notifyConversationCacheMutation = () =>
    setConversationCacheVersion((version) => version + 1)
  onCleanup(
    queryClient.getQueryCache().subscribe((event) => {
      if (event.type !== "updated" && event.type !== "removed") return
      if (event.query.queryKey[0] !== "conversations") return
      if (event.query.queryKey[1] !== untrack(() => user()?.uid)) return
      notifyConversationCacheMutation()
    })
  )

  const [selectedReadBodyProofKey, setSelectedReadBodyProofKey] =
    createSignal("")
  // Bind a read token to this exact fetch attempt. A later token, a
  // cancelled request, or a manual cache write cannot prove a body read.
  const selectedUnread = (key: readonly unknown[]) => {
    const uid = user()?.uid
    const graph = activeKgID()
    const session = currentConversationSessionId()
    if (
      !uid ||
      graph === undefined ||
      key[1] !== uid ||
      key[2] !== graph ||
      key[3] !== session ||
      key[4] !== conversationKeys.list(uid, graph, session)[4]
    )
      return
    const state = selectedReadState()
    if (
      state?.sessionId !== session ||
      (!state.unread && !state.unreadMessages)
    )
      return
    return {
      token: `${uid}\u0000${graph}\u0000${session}\u0000${state.readToken}`,
      count: Math.max(1, state.unreadMessages),
    }
  }
  const unsubscribeRecoveryReads = queryClient
    .getQueryCache()
    .subscribe((event) => {
      if (event.type !== "updated") return
      const queryKey = event.query.queryKey
      if (
        queryKey[0] !== "conversations" ||
        queryKey[1] !== user()?.uid ||
        !(
          queryKey.length === 4 ||
          (queryKey.length === 5 && queryKey[4] === "connector-private")
        )
      )
        return
      if (event.action.type === "fetch") {
        pageReadAttempts.set(event.query, { sequences: new Map() })
        return
      }
      if (event.action.type === "error") {
        pageReadAttempts.delete(event.query)
        return
      }
      if (event.action.type !== "success") return
      const attempts = pageReadAttempts.get(event.query)
      const data = event.query.state.data as
        | InfiniteData<ConversationResponse>
        | undefined
      let evidence = bodyEvidence.get(event.query)
      if (!evidence) bodyEvidence.set(event.query, (evidence = new WeakMap()))
      for (const [index, page] of (data?.pages ?? []).entries()) {
        const sequence = !event.action.manual
          ? attempts?.sequences.get(
              JSON.stringify(data?.pageParams[index] ?? "")
            )
          : undefined
        for (const row of page.items) {
          if (sequence !== undefined)
            evidence.set(row, { kind: "read", sequence })
          else if (event.action.manual && !evidence.has(row))
            evidence.set(row, { kind: "manual" })
        }
      }
      if (!event.action.manual) {
        pageReadAttempts.delete(event.query)
        notifyConversationCacheMutation()
      }
      // Recovery admission still requires a post-completion head commit;
      // tail page observations above do not qualify it.
      if (event.action.manual || event.query.state.fetchMeta?.fetchMore) return
      const token = attempts?.headToken
      if (token && token === untrack(() => selectedUnread(queryKey)?.token)) {
        setSelectedReadBodyProofKey(token)
      }
      const streamKey = getConversationStreamKey(
        String(queryKey[3]),
        String(queryKey[2])
      )
      const slot = streamingStore.bySession[streamKey]
      const view = JSON.stringify(queryKey)
      const started = slot?.durableCompletionStartedViews?.[view]
      if (
        slot?.durableCompletionRecoveryID === undefined ||
        started === undefined ||
        started <=
          (slot.durableCompletionReadSequence ?? Number.POSITIVE_INFINITY) ||
        slot.durableCompletionHydratedViews?.includes(view)
      )
        return
      setStreamingStore((state) => {
        const slot = state.bySession[streamKey]
        slot.durableCompletionHydratedViews = [
          ...(slot.durableCompletionHydratedViews ?? []),
          view,
        ]
      })
    })
  onCleanup(unsubscribeRecoveryReads)

  const fetchConversationPage = async (
    uid: string,
    graphID: string,
    sessionID: string,
    pageParam: unknown,
    signal?: AbortSignal,
    excludeConnectorBatches = false
  ): Promise<ConversationResponse> => {
    const live =
      streamingStore.bySession[getConversationStreamKey(sessionID, graphID)]
    if (live?.pendingMessageId) observeStreamContent(live)
    let readSequence = ++conversationReadSequence
    const queryKey = conversationKeys.list(
      uid,
      graphID,
      sessionID,
      excludeConnectorBatches
    )
    const queryInstance = queryClient
      .getQueryCache()
      .find({ queryKey, exact: true })
    const attempt = queryInstance && pageReadAttempts.get(queryInstance)
    const previous =
      queryClient.getQueryData<InfiniteData<ConversationResponse>>(queryKey)
    const param = pageParam as ConversationPageParam
    let cursor =
      typeof param === "object" && param ? param.cursor : String(param || "")
    const streamKey = getConversationStreamKey(sessionID, graphID)
    const recovering = streamingStore.bySession[streamKey]
    if (
      !cursor &&
      uid === user()?.uid &&
      recovering?.pendingConversationKey[1] === uid &&
      recovering.durableCompletionRecoveryID !== undefined &&
      readSequence >
        (recovering.durableCompletionReadSequence ?? Number.POSITIVE_INFINITY)
    ) {
      setStreamingStore((state) => {
        const slot = state.bySession[streamKey]
        slot.durableCompletionStartedViews = {
          ...slot.durableCompletionStartedViews,
          [JSON.stringify(queryKey)]: readSequence,
        }
      })
    }
    // Keep the visible head range even when older persisted pages are hidden.
    const through =
      typeof param === "object" && param
        ? param.through
        : !cursor
          ? conversationRefreshBoundary(previous, 0)
          : undefined
    // Keep a compact head aligned with its older pages on refresh. Expanding
    // it to five shifts page boundaries and can move the reader mid-scroll.
    const compactHead =
      sessionID !== "main" &&
      !cursor &&
      ((!through && !previous?.pages.length) ||
        (previous &&
          previous.pages.length > 1 &&
          previous.pages[0].items.length === 1))
    const unread = !cursor ? untrack(() => selectedUnread(queryKey)) : undefined
    const cachedSize = previous?.pages[0]?.items.length ?? 0
    const head =
      !cursor && through && previous && previous.pages.length > 1
        ? previous.pages[0].items
        : undefined
    let refreshSize =
      through && !cursor && cachedSize
        ? Math.max(
            head && sessionID !== "main" ? 1 : 5,
            cachedSize + (unread?.count ?? 0)
          )
        : typeof param === "object" && param
          ? param.refreshSize
          : undefined
    // An infinite query refreshes its pages one after another and commits them
    // together, so each older cached page held the newest message back by a
    // round trip. A page's cursor is the last row of the page before it, and a
    // refresh keeps those boundaries, so the head's request also starts the
    // older ones. A page whose boundary moved after all is read in order.
    const startReadAhead = (reads: PageReadAttempt) => {
      const ahead: NonNullable<PageReadAttempt["ahead"]> = new Map()
      reads.ahead = ahead
      const pages = previous?.pages ?? []
      for (
        let index = 1;
        index < pages.length && index <= CONVERSATION_READ_AHEAD_PAGES;
        index++
      ) {
        const before = pages[index - 1]
        // A page over the default size can end elsewhere on a refresh.
        if (
          !before.items.length ||
          !before.nextCursor ||
          (index > 1 && before.items.length > CONVERSATION_PAGE_SIZE)
        )
          break
        // The size nextConversationPageParam keeps for a short cached page.
        const { items, nextCursor } = pages[index]
        const size =
          nextCursor && items.length && items.length < CONVERSATION_PAGE_SIZE
            ? items.length
            : undefined
        const page = fetchConversationHistoryPage({
          refreshSize: size,
          uid,
          graphID,
          sessionID,
          cursor: before.nextCursor,
          excludeConnectorBatches,
          signal,
        })
        // Reported where the page is used; an unused one has no reader.
        page.catch(() => undefined)
        ahead.set(before.nextCursor, {
          size,
          sequence: ++conversationReadSequence,
          page,
        })
      }
    }
    const readAhead = cursor ? attempt?.ahead?.get(cursor) : undefined
    const ahead = readAhead?.size === refreshSize ? readAhead : undefined
    if (ahead) {
      attempt?.ahead?.delete(cursor)
      // Evidence of what this page saw dates from its request, not from now.
      readSequence = ahead.sequence
    }
    const result: ConversationResponse = { items: [], nextCursor: "" }
    const visited = new Set<string>()
    const seen = new Set<string>()
    for (;;) {
      signal?.throwIfAborted()
      if (visited.has(cursor))
        throw new Error("Conversation pagination did not advance")
      visited.add(cursor)
      // The bounded v5 feed, falling back to v2 on a backend without it.
      const request =
        ahead && visited.size === 1
          ? ahead.page
          : fetchConversationHistoryPage({
              compactHead,
              refreshSize,
              uid,
              graphID,
              sessionID,
              cursor,
              excludeConnectorBatches,
              signal,
            })
      if (attempt && !cursor) startReadAhead(attempt)
      const page = await request
      signal?.throwIfAborted()
      hydrateChatCardStates(queryClient, uid, page.cardStates, {
        graphId: graphID,
        sessionId: sessionID,
      })
      for (const item of page.items) {
        if (!seen.has(item.id)) {
          result.items.push(item)
          seen.add(item.id)
        }
      }
      result.nextCursor = page.nextCursor
      if (
        !through ||
        !page.nextCursor ||
        reachesConversationBoundary(page, through)
      ) {
        attempt?.sequences.set(JSON.stringify(pageParam ?? ""), readSequence)
        if (attempt && !pageParam) attempt.headToken = unread?.token
        if (
          graphID === "" &&
          sessionID === "main" &&
          !excludeConnectorBatches &&
          !(typeof param === "object" && param
            ? param.cursor
            : String(param || ""))
        ) {
          writeMainFeedSnapshot(uid, result)
        }
        return result
      }
      // A single arrival can push just one cached turn past this read.
      // Fetching five more shifts every subsequent page and mounts four
      // unrelated older turns. Size the continuation to the missing suffix.
      // Without overlap, keep full reads so a burst needs no extra trip.
      refreshSize = undefined
      if (head?.length) {
        const last = page.items.at(-1)
        const index = last ? head.findIndex((item) => item.id === last.id) : -1
        if (index >= 0) refreshSize = head.length - index - 1
      }
      cursor = page.nextCursor
    }
  }

  // Seed Personal Main's head page from the compact localStorage snapshot
  // before the query observer attaches AND reactively if auth or scope settles
  // after ConversationProvider mounts, if neither IndexedDB nor auth prefetch
  // has populated it yet. That lets the main chat feed paint immediately while
  // the network fetch refreshes in the background.
  const seedMainSnapshotForScope = (
    uid: string,
    graphID: string,
    sessionID: string
  ) => {
    if (!uid || graphID !== "" || sessionID !== "main") return
    const key = conversationKeys.list(uid, graphID, sessionID)
    if (
      key[4] !== "connector-private" &&
      queryClient.getQueryData(key) === undefined
    ) {
      const mainSnapshot = readMainFeedSnapshot(uid)
      if (mainSnapshot && (mainSnapshot.data.pages[0]?.items.length ?? 0) > 0) {
        queryClient.setQueryData(key, mainSnapshot.data, {
          updatedAt: mainSnapshot.savedAt,
        })
      }
    }
  }
  seedMainSnapshotForScope(
    untrack(() => user()?.uid ?? ""),
    untrack(() => activeConversationGraphID()),
    untrack(() => currentConversationSessionId())
  )
  createEffect(
    () =>
      [
        user()?.uid ?? "",
        activeConversationGraphID(),
        currentConversationSessionId(),
      ] as const,
    ([uid, graphID, sessionID]) => {
      seedMainSnapshotForScope(uid, graphID, sessionID)
    }
  )

  // Don't destructure - keep as single object to maintain SolidJS store reactivity
  // Note: Token removed from queryKey to prevent query invalidation when Firebase refreshes token.
  // Token is still used in queryFn for authorization.
  const query = useInfiniteQuery<ConversationResponse>(() => {
    const uid = user()?.uid ?? ""
    const graphID = activeConversationGraphID()
    const sessionID = currentConversationSessionId()
    const key = conversationKeys.list(uid, graphID, sessionID)
    const excludeConnectorBatches = key[4] === "connector-private"
    return {
      queryKey: key,
      queryFn: ({ pageParam, signal }) =>
        fetchConversationPage(
          uid,
          graphID,
          sessionID,
          pageParam,
          signal,
          excludeConnectorBatches
        ),
      initialPageParam: "" as ConversationPageParam,
      getNextPageParam: (
        lastPage: ConversationResponse,
        pages: ConversationResponse[]
      ) =>
        nextConversationPageParam(
          lastPage,
          pages,
          queryClient.getQueryData(key)
        ),
      enabled:
        !!user()?.uid &&
        activeKgID() !== undefined &&
        !isOptimisticAgentId(sessionID) &&
        !(
          isActiveStudentSpaceKg(activeKgID()) &&
          isStudentSharedThreadId(
            activeThreadId(),
            threadsCtx.sidebarAgents?.() ?? [],
            threadsCtx.sessions?.() ?? [],
            activeKgID(),
            threadsCtx.isPending?.() ?? false
          )
        ),
      // While the chat socket is OPEN every durable change to a thread (this
      // device, another device, a queued agent, a connector) arrives as a frame
      // that invalidates exactly that thread's feed, so a cached feed can be
      // trusted far longer than a blind timer — that is what makes switching
      // threads instant. Fall back to the short timer when the socket is down and
      // staleness could otherwise go unnoticed.
      staleTime: () =>
        chatSocketConnected()
          ? CONVERSATION_STALE_TIME_SOCKET_MS
          : CONVERSATION_STALE_TIME_POLLING_MS,
      // Keep visited threads in memory for the whole session (the default 15 min
      // GC evicted any thread not reopened quickly, forcing a cold fetch).
      // No maxPages: fetchNextPage loads OLDER history, so maxPages would evict
      // the NEWEST page, lose visible replies, and make subsequent refetches
      // start at an old cursor. Older pages are released oldest-first instead
      // (@/lib/conversationRetention): a thread nobody is showing keeps its
      // head page, and the open one collapses once its reader is back at the
      // latest message. Inactive threads expire via gcTime.
      gcTime: CONVERSATION_GC_TIME_MS,
      // Stale-while-revalidate: render the cached feed instantly (placeholderData),
      // then refetch in the background and let the ID-keyed <For> diff + re-render
      // only what changed. This fixes the stale-feed bug where a persisted cache
      // (IndexedDB) survived a reopen and we never refreshed — so the newest message
      // (saved after a stream error, or on another device) was missing until a hard
      // reload or a different device.

      // Respect staleTime on mount: re-opening a thread whose feed is still fresh
      // (< staleTime) serves the cache with NO network. `"always"` re-fired on every
      // query-KEY change — and the key includes the active thread's session_id + the
      // active graph's kg_id — so switching/opening threads hit the network every
      // time, which is the chat-thread caching regression. The "reopen shows stale
      // feed" fix is preserved by the once-per-app-open refresh in onMount below
      // (the provider mounts exactly once per app open) plus the existing stream-end
      // invalidation and window-focus refetch.
      refetchOnMount: true,
      // Refetch when the user returns to the tab/app, EXCEPT mid-stream: a refetch
      // while a message is in flight would replace the cache with server data that
      // doesn't yet include the optimistic/streaming pair and make it flicker out.
      // With the socket open, missed frames are replayed on resume (or surfaced as
      // sync.required, which invalidates), so focus only refetches a STALE feed;
      // without it, every focus refetches unconditionally as before.
      refetchOnWindowFocus: () =>
        hasActivePendingMessage()
          ? false
          : chatSocketConnected()
            ? true
            : "always",
      // Do not refetch an unfinished local/remote stream on reconnect. A slot
      // whose durable queue completion was already observed is different: its
      // recovery refetch may have failed with the same network outage, so retry
      // that stale query as soon as connectivity returns.
      refetchOnReconnect: () => !hasActivePendingMessage(),
    }
  })

  // Earlier versions evicted the head while paging backwards. A persisted
  // infinite query then keeps refetching from that old first cursor forever.
  // Repair its cursor before refetching, retaining the visible rows until the
  // current head arrives. Defer while a stream or another fetch owns the feed.
  createEffect(
    () => [
      conversationCacheVersion(),
      user()?.uid,
      query.fetchStatus,
      hasActivePendingMessage(),
      activeConversationGraphID(),
      currentConversationSessionId(),
    ],
    () => {
      void conversationCacheVersion()
      const uid = user()?.uid
      if (!uid || query.fetchStatus !== "idle" || hasActivePendingMessage())
        return
      const key = conversationKeys.list(
        uid,
        activeConversationGraphID(),
        currentConversationSessionId()
      )
      const data =
        queryClient.getQueryData<InfiniteData<ConversationResponse>>(key)
      if (!data?.pageParams[0]) return
      queryClient.setQueryData(key, {
        ...data,
        pageParams: ["", ...data.pageParams.slice(1)],
      })
      void queryClient
        .invalidateQueries({ queryKey: key, exact: true })
        .catch(() => undefined)
    }
  )

  // Personal Main has never been written when its own feed (not a placeholder
  // carried over from another key) settled with no pairs. A Main draft loads
  // exactly this feed, so the answer is free; read from the cache, never
  // `query.data`, so this effect cannot register a Suspense boundary.
  createEffect(
    () => [
      conversationCacheVersion(),
      user()?.uid,
      activeKgID(),
      activeThreadId(),
      query.status,
      hasActivePendingMessage(),
    ],
    () => {
      void conversationCacheVersion()
      const uid = user()?.uid
      const key = conversationKeys.list(uid ?? "", "", "main")
      const empty =
        !!uid &&
        activeKgID() === "" &&
        activeThreadId() === null &&
        query.status === "success" &&
        !hasActivePendingMessage() &&
        untrack(() => {
          const data =
            queryClient.getQueryData<InfiniteData<ConversationResponse>>(key)
          return (
            !!data &&
            data.pages.every((page) => !page.items.length && !page.nextCursor)
          )
        })
      setPersonalMainIsEmpty(empty)
    }
  )

  // Read query.fetchStatus instead of query.isFetching / query.isFetchingNextPage.
  // In solid-query v6, isFetching() probes `isPending(() => data())` once a feed
  // is settled, subscribing readers to dataStore with REACTIVE_FRAME_READ so
  // switching to an uncached chat holds the entire Solid 2 transaction until its
  // /conversations fetch lands.
  const isFetchingFeed = () => query.fetchStatus === "fetching"
  const isFetchingOlderPage = () => {
    if (query.fetchStatus !== "fetching") return false
    void conversationCacheVersion()
    const uid = user()?.uid
    if (!uid) return false
    const queryKey = conversationKeys.list(
      uid,
      activeConversationGraphID(),
      currentConversationSessionId()
    )
    const feed = queryClient.getQueryCache().find({ queryKey, exact: true })
    return (
      feed?.state.fetchStatus === "fetching" &&
      feed.state.fetchMeta?.fetchMore?.direction === "forward"
    )
  }

  // A completed queue row is persisted only after PromptV2 saved its pair. The
  // terminal queue frame can outlive (or race past) stream.done, so it marks the
  // synthetic slot as awaiting durable hydration and invalidates the exact
  // feed. Keep the slot visible through failures; retire it only after an
  // actual post-completion head read commits in the selected projection.
  createEffect(
    () => {
      const graphID = activeConversationGraphID()
      const sessionID = currentConversationSessionId()
      const key = getConversationStreamKey(sessionID, graphID)
      const slot = streamingStore.bySession[key]
      const view = JSON.stringify(
        conversationKeys.list(user()?.uid ?? "", graphID, sessionID)
      )
      return {
        key,
        slot,
        recoveryID: slot?.durableCompletionRecoveryID,
        hydrated: slot?.durableCompletionHydratedViews?.includes(view),
        fetching: isFetchingFeed(),
        error: query.isError,
      }
    },
    ({ key, slot, recoveryID, hydrated, fetching, error }) => {
      if (recoveryID === undefined || !hydrated || fetching || error) return

      retireDurablyHydratedStream(key, slot.pendingMessageId, recoveryID)
    }
  )

  let lastSelectedReadAckKey = ""
  let inFlightSelectedReadAckKey = ""
  let requestedSelectedReadBodyKey = ""
  let inFlightSelectedReadBodyKey = ""
  let failedSelectedReadBodyKey = ""
  let failedSelectedReadBodyDataUpdatedAt = 0
  const [selectedReadRetryVersion, setSelectedReadRetryVersion] =
    createSignal(0)
  createEffect(
    () => [
      user()?.uid,
      activeKgID(),
      selectedReadState(),
      currentConversationSessionId(),
      selectedReadBodyProofKey(),
      selectedReadRetryVersion(),
      query.status,
      query.isPlaceholderData,
      query.fetchStatus,
      conversationCacheVersion(),
    ],
    () => {
      const uid = user()?.uid
      const kgID = activeKgID()
      const readState = selectedReadState()
      if (!uid || kgID === undefined || !readState) return
      if (
        typeof document !== "undefined" &&
        document.visibilityState !== "visible"
      )
        return
      if (!readState.unread && readState.unreadMessages <= 0) return
      const sessionId = readState.sessionId
      if (sessionId !== currentConversationSessionId()) return
      const tokenKey = `${uid}\u0000${kgID}\u0000${sessionId}\u0000${readState.readToken}`
      if (selectedReadBodyProofKey() !== tokenKey) {
        if (failedSelectedReadBodyKey === tokenKey) {
          if (
            query.status === "success" &&
            !query.isPlaceholderData &&
            query.fetchStatus === "idle" &&
            conversationCacheVersion() > failedSelectedReadBodyDataUpdatedAt
          ) {
            failedSelectedReadBodyKey = ""
            failedSelectedReadBodyDataUpdatedAt = 0
            setSelectedReadBodyProofKey(tokenKey)
          }
          return
        }
        if (
          query.fetchStatus !== "idle" ||
          requestedSelectedReadBodyKey === tokenKey ||
          inFlightSelectedReadBodyKey === tokenKey
        )
          return
        requestedSelectedReadBodyKey = tokenKey
        inFlightSelectedReadBodyKey = tokenKey
        const observedToken = readState.readToken
        const isSameTarget = () =>
          user()?.uid === uid &&
          activeKgID() === kgID &&
          currentConversationSessionId() === sessionId &&
          selectedReadState()?.readToken === observedToken
        void query
          .refetch()
          .then((result) => {
            if (result.status === "success" && isSameTarget()) {
              requestedSelectedReadBodyKey = ""
              failedSelectedReadBodyKey = ""
              failedSelectedReadBodyDataUpdatedAt = 0
              setSelectedReadBodyProofKey(tokenKey)
            } else if (!isSameTarget()) {
              // The user switched chats, changed scope, or observed a newer
              // read token while the proof refetch was in flight (which may
              // also cancel the request). Do not poison this token as failed
              // so returning to the chat can prove and acknowledge it.
              if (requestedSelectedReadBodyKey === tokenKey) {
                requestedSelectedReadBodyKey = ""
              }
            } else {
              failedSelectedReadBodyKey = tokenKey
              failedSelectedReadBodyDataUpdatedAt = conversationCacheVersion()
            }
          })
          .catch(() => {
            if (isSameTarget()) {
              failedSelectedReadBodyKey = tokenKey
              failedSelectedReadBodyDataUpdatedAt = conversationCacheVersion()
            }
            if (requestedSelectedReadBodyKey === tokenKey) {
              requestedSelectedReadBodyKey = ""
            }
          })
          .finally(() => {
            if (inFlightSelectedReadBodyKey === tokenKey) {
              inFlightSelectedReadBodyKey = ""
              if (requestedSelectedReadBodyKey === "") {
                setSelectedReadRetryVersion((v) => v + 1)
              }
            }
          })
        return
      }
      if (
        query.status !== "success" ||
        query.isPlaceholderData ||
        query.fetchStatus !== "idle" ||
        !conversationCacheVersion()
      )
        return
      const ackKey = tokenKey
      if (
        lastSelectedReadAckKey === ackKey ||
        inFlightSelectedReadAckKey === ackKey
      )
        return
      inFlightSelectedReadAckKey = ackKey
      void acknowledgeSelectedThreadRead(sessionId, readState.readToken)
        .then(() => {
          lastSelectedReadAckKey = ackKey
        })
        .catch(() => undefined)
        .finally(() => {
          if (inFlightSelectedReadAckKey === ackKey)
            inFlightSelectedReadAckKey = ""
        })
    }
  )

  // Once-per-app-open freshness: refresh ONLY the currently-active feed once, the
  // first time we have an authenticated uid (NOT on every thread switch). This
  // preserves the "reopen shows the newest message" fix while refetchOnMount:true
  // serves cache on subsequent in-session switches. It must be REACTIVE to uid,
  // not a fire-once onMount: on a cold relaunch the ConversationProvider mounts
  // before Firebase auth resolves (user() is null), so an onMount no-op would skip
  // the refresh entirely and the reopen-fresh fix would silently regress.
  let initialRefreshScopeKey: string | undefined
  createEffect(
    () => [
      user()?.uid,
      accountScopedStateVersion(),
      activeConversationGraphID(),
      currentConversationSessionId(),
    ],
    () => {
      const uid = user()?.uid
      const scopeKey = `${accountScopedStateVersion()}:${uid ?? ""}`
      if (!uid || initialRefreshScopeKey === scopeKey) return
      initialRefreshScopeKey = scopeKey
      const queryKey = conversationKeys.list(
        uid,
        activeConversationGraphID(),
        currentConversationSessionId()
      )
      // Join the mount read instead of cancelling it to load the same head.
      // An older-page fetch cannot substitute for a fresh head.
      const fetchingOlder =
        queryClient.getQueryState(queryKey)?.fetchMeta?.fetchMore?.direction ===
        "forward"
      void queryClient.invalidateQueries(
        { queryKey, exact: true },
        { cancelRefetch: fetchingOlder }
      )
    }
  )

  // Which feed the reader has open and current, and when that was last known.
  // A conversation becomes live once it settles fresh, or once the reader sends
  // or watches a turn in it. Keep this after the once-per-open refresh above,
  // whose invalidation must be visible to the freshness check here.
  let liveScopeKey = ""
  let liveAsOf = 0
  createEffect(
    () =>
      [
        currentConversationScopeKey(),
        query.fetchStatus,
        hasActivePendingMessage(),
        conversationCacheVersion(),
        chatSocketConnected(),
      ] as const,
    ([scopeKey, , pending, , connected]) => {
      if (liveScopeKey !== scopeKey) {
        liveScopeKey = ""
        liveAsOf = 0
      }
      const uid = user()?.uid
      if (!uid) return
      const feed = queryClient.getQueryCache().find({
        queryKey: conversationKeys.list(
          uid,
          activeConversationGraphID(),
          currentConversationSessionId()
        ),
        exact: true,
      })
      const settled =
        feed?.state.status === "success" &&
        feed.state.fetchStatus === "idle" &&
        !feed.isStaleByTime(
          connected
            ? CONVERSATION_STALE_TIME_SOCKET_MS
            : CONVERSATION_STALE_TIME_POLLING_MS
        )
      if (!pending && !settled) return
      liveScopeKey = scopeKey
      liveAsOf = Math.max(liveAsOf, feed?.state.dataUpdatedAt ?? 0)
      if (pending) liveAsOf = Date.now()
    }
  )
  // Until it drops, the socket itself keeps an open conversation current.
  createEffect(chatSocketConnected, (connected) => {
    if (!connected) return
    return () => {
      liveAsOf = Date.now()
    }
  })
  // Decided as the request starts, and again when a turn ends during it: that
  // turn made the conversation live, so the rest of the request stays quiet.
  const startedBehind = createMemo(() => {
    if (!isFetchingFeed() || hasActivePendingMessage()) return false
    const scopeKey = currentConversationScopeKey()
    return (
      liveScopeKey !== scopeKey ||
      (!untrack(chatSocketConnected) &&
        Date.now() - liveAsOf >= CONVERSATION_LIVE_GAP_MS)
    )
  })
  const isCatchingUp = () => startedBehind() && !isFetchingOlderPage()

  // Progressive reveal: track how many pages to display (start with 1 = newest page only)
  const [visiblePageCount, setVisiblePageCount] = createSignal(1)
  // Reset page reveal when the account, graph, or thread changes.
  createEffect(currentConversationScopeKey, () => {
    // Reveal the cached fill page in the same commit as the compact head.
    const key = untrack(() =>
      conversationKeys.list(
        user()?.uid ?? "",
        activeConversationGraphID(),
        currentConversationSessionId()
      )
    )
    const data =
      queryClient.getQueryData<InfiniteData<ConversationResponse>>(key)
    setVisiblePageCount(retainedHeadPages(data, key[3]))
  })

  // Keep query resource reads out of render tracking. A persisted feed can
  // render immediately while its startup refetch is still pending; subscribing
  // an ancestor Suspense here detaches that feed and its focused composer when
  // the refetch emits, even though the query already has successful data.
  const rawMessages = createMemo(() => {
    conversationCacheVersion()
    // While the query is pending, use the authoritative cache snapshot. An
    // optimistic pair written by addOptimisticMessage — and the
    // finalized pair written on stream end — live in the query CACHE even while
    // the cold conversation query is still settling / has just re-keyed. Pull
    // that cache snapshot directly (getQueryData never suspends) and prefer it
    // while pending, so the just-sent message and its reply stay visible instead
    // of collapsing to [] and letting the empty-state render over them on first
    // send. See #1779.
    const cachePages = queryClient.getQueryData<
      InfiniteData<ConversationResponse>
    >(
      conversationKeys.list(
        user()?.uid ?? "",
        activeConversationGraphID(),
        currentConversationSessionId()
      )
    )?.pages
    const pages = cachePages ?? []
    const visiblePages = pages.slice(0, visiblePageCount())
    return visiblePages.flatMap((page) => page.items)
  })

  const [stableMessagesScopeKey, setStableMessagesScopeKey] = createSignal(
    currentConversationScopeKey()
  )
  const [stableMessages, setStableMessages] = createSignal<Memory[]>([])

  createEffect(currentConversationScopeKey, (scopeKey) => {
    setStableMessagesScopeKey(scopeKey)
    setStableMessages([])
  })

  createEffect(
    () => ({
      version: conversationCacheVersion(),
      pending: query.isPending,
      data: queryClient.getQueryData(
        conversationKeys.list(
          user()?.uid ?? "",
          activeConversationGraphID(),
          currentConversationSessionId()
        )
      ),
      scopeKey: currentConversationScopeKey(),
      items: rawMessages(),
    }),
    ({ pending, data, scopeKey, items }) => {
      if (pending) return
      if (
        !data &&
        stableMessagesScopeKey() === currentConversationScopeKey() &&
        stableMessages().length > 0
      ) {
        return
      }
      setStableMessagesScopeKey(scopeKey)
      setStableMessages(items)
    }
  )

  const feedMessages = createMemo(() => {
    // A pending selected view may use stableMessages instead of rawMessages;
    // owner-cache reads still change retired body/placement evidence.
    conversationCacheVersion()
    const currentSessionId = currentConversationSessionId()
    const currentScopeKey = currentConversationScopeKey()
    const isQueryPending = query.isPending
    // Prefer the stable snapshot (preserves object identity for scroll anchoring)
    // when it matches this scope; otherwise fall back to rawMessages(), which now
    // reads the optimistic/finalized cache snapshot while pending rather than
    // returning [] — this is what keeps a first-send message + reply on screen
    // while the cold conversation query settles instead of flashing empty (#1779).
    const items =
      isQueryPending &&
      stableMessagesScopeKey() === currentScopeKey &&
      stableMessages().length > 0
        ? stableMessages()
        : rawMessages()
    pendingCommandRevision()
    const commandScopeKey = pendingCommandScopeKey(
      user()?.uid ?? "",
      activeConversationGraphID(),
      currentSessionId
    )
    const commandMessages = pendingCommandMessages.get(commandScopeKey) ?? []
    const itemIds = new Set(items.map((item) => item.id))
    const slot =
      streamingStore.bySession[
        getConversationStreamKey(currentSessionId, activeConversationGraphID())
      ]
    const retiredCommandIDs = new Set(
      [...retiredRemoteStreams.values()]
        .filter(
          (retired) =>
            retired.sessionID === currentSessionId &&
            retired.graphID === activeConversationGraphID() &&
            retired.queueTurnID
        )
        .map((retired) => `remote-${retired.queueTurnID}`)
    )
    // Retiring A for B must not hide A when the selected projection differs
    // from the one A started in. This is an exact local stream snapshot, not a
    // durable receipt or a copied history page. Its identity is retired below
    // only by that stream's matching terminal event.
    const retiredInScope = [...new Set(retiredRemoteStreams.values())].filter(
      (retired) =>
        retired.sessionID === currentSessionId &&
        retired.graphID === activeConversationGraphID()
    )
    const retiredPendingIDs = new Set(
      retiredInScope.map((retired) => retired.pendingID)
    )
    // Do not blindly prepend a retired or older command row ahead of newer
    // synthetic cache items: if an older uncached command row landed at index 0
    // ahead of a newer `remote-*`/`sending-*` row in `items`, reversing for the
    // timeline and clamping synthetic timestamps monotonically would pin the
    // older row below the newer active turn. Insert each uncached command row
    // behind any strictly newer leading synthetic rows, stopping at the first
    // saved server pair (matching pendingInsertionIndex / slotRow). A row whose
    // next turn is known goes directly behind that turn instead.
    const missingCommandMessages = commandMessages.filter(
      (message) =>
        !itemIds.has(message.id) &&
        !itemIds.has(commandMessageAliases.get(message.id) ?? "") &&
        !retiredPendingIDs.has(message.id)
    )
    const cachedPages =
      queryClient.getQueryData<InfiniteData<ConversationResponse>>(
        conversationKeys.list(
          user()?.uid ?? "",
          activeConversationGraphID(),
          currentSessionId
        )
      )?.pages ?? []
    const hasEarlierRows =
      visiblePageCount() < cachedPages.length ||
      !!cachedPages.at(-1)?.nextCursor
    const visibleItems = [...items]
    for (let i = missingCommandMessages.length - 1; i >= 0; i -= 1) {
      const message = missingCommandMessages[i]!
      const insertAt = commandRowIndex(
        visibleItems,
        message,
        message.followedBy,
        hasEarlierRows
      )
      if (insertAt >= 0) visibleItems.splice(insertAt, 0, message)
    }
    const visibleByID = new Map<string, Memory>()
    if (retiredInScope.length)
      for (const item of visibleItems)
        if (!visibleByID.has(item.id)) visibleByID.set(item.id, item)
    const retiredGroups = new Map<string, RetiredRemoteStream[]>()
    for (const retired of retiredInScope) {
      const key = JSON.stringify([
        ...retired.conversationKey.slice(0, 4),
        retired.pairID ? "pair" : "pending",
        retired.pairID || retired.pendingID,
      ])
      const group = retiredGroups.get(key)
      if (group) group.push(retired)
      else retiredGroups.set(key, [retired])
    }
    const retiredSnapshots = [...retiredGroups.values()].map((aliases) => {
      const retired = latestRetiredBody(aliases)
      const choice = retiredBodyChoice(retired, aliases)
      const row =
        (retired.pairID ? visibleByID.get(retired.pairID) : undefined) ??
        choice.canonical ??
        retired.snapshot
      return {
        retired,
        aliases,
        row:
          row.output === choice.output
            ? row
            : { ...row, output: choice.output },
      }
    })
    const retiredByID = new Map<string, (typeof retiredSnapshots)[number]>()
    for (const snapshot of retiredSnapshots) {
      for (const alias of snapshot.aliases)
        for (const id of [alias.pendingID, alias.pairID])
          if (id) retiredByID.set(id, snapshot)
    }
    const pendingId = slot?.pendingMessageId
    const placed = new Set<RetiredRemoteStream>()
    const joinedRows = new Set([...joinedMessageRows.values()].flat())
    if (commandMessages.length > 0)
      for (const item of items) {
        // Only a saved reply: one that failed gives its joined messages back.
        if (/^(remote|sending|pending)-/.test(item.id)) continue
        for (const part of item.output ?? [])
          if (part.type === "user_message" && part.messageId)
            joinedRows.add(`remote-${part.messageId}`)
      }
    const projectedItems = visibleItems.flatMap((item) => {
      if (retiredCommandIDs.has(item.id) || joinedRows.has(item.id)) return []
      const snapshot = retiredByID.get(item.id)
      if (!snapshot) return [item]
      if (placed.has(snapshot.retired)) return []
      placed.add(snapshot.retired)
      return [snapshot.row]
    })
    // The owner cache anchors missing cross-projection rows. With no shared
    // neighbor, inserting oldest first retains the known local retirement order.
    for (const { retired, row } of retiredSnapshots) {
      if (placed.has(retired)) continue
      const insertion = retiredInsertion(retired)
      const index = knownMemoryInsertionIndex(
        projectedItems,
        [retired.pendingID, retired.pairID],
        insertion.sourceOrder,
        insertion.newerIDs
      )
      projectedItems.splice(index, 0, row)
    }
    if (!pendingId) return projectedItems

    // A refetch while a Router turn runs (a socket reconnect, a focus) loads
    // the pair the gateway has recorded for it so far; the live row already
    // shows that turn, so the partial pair must not render beside it.
    const ownPairID = slot.finalizedPairID
    const answeredCommandID = slot.queueTurnID
      ? `remote-${slot.queueTurnID}`
      : ""
    const shownItems = projectedItems.filter(
      (item) =>
        item.id !== ownPairID &&
        item.id !== answeredCommandID &&
        !(ownPairID && retiredByID.get(item.id)?.retired.pairID === ownPairID)
    )

    if (shownItems.some((item) => item.id === pendingId)) return shownItems
    // This device's command send is drawn as `sending-<clientMessageID>` until
    // its acknowledgement names the turn and renames that row. A stream that
    // starts before the acknowledgement is, in practice, that turn: hold its
    // stand-in row back until the rename (or the failed send's removal)
    // instead of drawing the turn twice and removing one copy a moment later.
    // A stream answering an acknowledged queued command is that command's
    // turn, never the unacknowledged send's. Nor is a stream that was already
    // open when the send was drawn: hiding it would take another device's live
    // reply off the screen until the acknowledgement and draw it back as a new
    // row (FB-79). A row or slot without a recorded order keeps the hold.
    const openedAt = slot.remoteOpenedAt ?? Number.POSITIVE_INFINITY
    if (
      pendingId.startsWith("remote-") &&
      !slot.localSend &&
      !slot.queueTurnID &&
      shownItems.some(
        (item) =>
          item.id.startsWith("sending-") &&
          (sendingRowDrawnAt.get(item.id) ?? 0) <= openedAt
      )
    )
      return shownItems

    const slotRow: Memory = {
      id: pendingId,
      sourceContext: slot.sourceContext,
      messageOrigin: slot.messageOrigin,
      messageContext: slot.messageContext,
      respondingAgent: slot.respondingAgent,
      mentionChain: slot.mentionChain,
      input: slot.pendingInput,
      output: [],
      timestamp: new Date(slot.startedAt),
      score: 0,
      vector_distance: 0,
      depth: 0,
      ...optimisticMessageMetadata(slot),
    }
    // Keep a missing active stream slot behind any leading newer queued
    // synthetic rows (newest-first in feedMessages). Stop at saved server pairs
    // because client/server clock skew can give an earlier persisted pair a
    // timestamp ahead of the client's local `startedAt` (e.g. Router turns).
    let insertAt = 0
    while (insertAt < shownItems.length) {
      const item = shownItems[insertAt]!
      if (
        !item.id.startsWith("sending-") &&
        !item.id.startsWith("remote-") &&
        !item.id.startsWith("pending-")
      ) {
        break
      }
      const itemMs = finiteTimestampMs(item.timestamp)
      const drawnAfter =
        item.id.startsWith("sending-") &&
        slot.remoteOpenedAt !== undefined &&
        (sendingRowDrawnAt.get(item.id) ?? 0) > slot.remoteOpenedAt
      if (drawnAfter || (itemMs !== undefined && itemMs > slot.startedAt)) {
        insertAt += 1
        continue
      }
      break
    }
    if (insertAt === 0) return [slotRow, ...shownItems]
    return [
      ...shownItems.slice(0, insertAt),
      slotRow,
      ...shownItems.slice(insertAt),
    ]
  })

  // A deleted pair stays out of the feed whatever draws it again: an older
  // page that was in flight when the delete landed writes back the pages it
  // read when it started, and the delete endpoint answers 202 before the pair
  // is gone, so a refresh right after it can still return the pair.
  const messages = createMemo(() => withoutPendingDeletes(feedMessages()))

  // Once the conversation endpoint contains a command's durable pair, the
  // module-level bridge is no longer needed. Only finalized IDs are pruned:
  // synthetic `remote-*` IDs must survive an empty/error response and shell
  // remount so the user never loses a server-confirmed outgoing message.
  createEffect(
    () => [
      pendingCommandRevision(),
      query.isPending,
      currentConversationSessionId(),
      user()?.uid,
      activeConversationGraphID(),
      rawMessages(),
    ],
    () => {
      pendingCommandRevision()
      if (query.isPending) return
      const currentSessionId = currentConversationSessionId()
      const commandScopeKey = pendingCommandScopeKey(
        user()?.uid ?? "",
        activeConversationGraphID(),
        currentSessionId
      )
      const commandMessages = pendingCommandMessages.get(commandScopeKey) ?? []
      if (commandMessages.length === 0) return
      const durableIDs = new Set(rawMessages().map((message) => message.id))
      // `sending-*` rows live in the cache copy too until their
      // acknowledgement renames them; that copy is not a durable receipt.
      const remainingMessages = commandMessages.filter(
        (message) =>
          message.id.startsWith("remote-") ||
          message.id.startsWith("sending-") ||
          !durableIDs.has(message.id)
      )
      if (remainingMessages.length === commandMessages.length) return
      for (const message of commandMessages) {
        if (!remainingMessages.includes(message))
          commandMessageAliases.delete(message.id)
      }
      if (remainingMessages.length === 0) {
        pendingCommandMessages.delete(commandScopeKey)
      } else {
        pendingCommandMessages.set(commandScopeKey, remainingMessages)
      }
      setPendingCommandRevision((revision) => revision + 1)
    }
  )

  // Shell controls call the pagination accessors during rendering. Project
  // the resource once here so those callers cannot register their boundaries.
  const cachedPageCount = createMemo(() => {
    conversationCacheVersion()
    return (
      queryClient.getQueryData<InfiniteData<ConversationResponse>>(
        conversationKeys.list(
          user()?.uid ?? "",
          activeConversationGraphID(),
          currentConversationSessionId()
        )
      )?.pages.length ?? 0
    )
  })

  // Helper to check if there are more cached pages to reveal.
  const checkHasUnrevealedPages = () => {
    if (query.isPending) return false
    return visiblePageCount() < cachedPageCount()
  }

  // The older page `loadMore` is waiting on; `cancelOlderPageFetch` marks it.
  let olderPageInFlight: { cancelled: boolean } | undefined
  // Smart "load more" that reveals cached pages first, then fetches from server
  const loadMore = async (
    throwOnError = false,
    underfill = false
  ): Promise<boolean> => {
    const scopeKey = currentConversationScopeKey()
    const queryKey = conversationKeys.list(
      user()?.uid ?? "",
      activeConversationGraphID(),
      currentConversationSessionId()
    )
    if (checkHasUnrevealedPages()) {
      // Revealing a cached older page prepends rows at the visual top; in
      // the column-reverse feed they land beyond the scroll origin, so the
      // reader's position needs no restore.
      const pages =
        queryClient.getQueryData<InfiniteData<ConversationResponse>>(queryKey)
          ?.pages ?? []
      if (pages.length === 0) return false
      let next = visiblePageCount()
      while (next < pages.length && pages[next].items.length === 0) next += 1
      if (next < pages.length) {
        setVisiblePageCount(next + 1)
        return true
      }
      setVisiblePageCount(pages.length)
    }
    if (!query.hasNextPage) return false

    // If every cached page is empty (user deleted all visible messages), the
    // stored cursors anchor on now-deleted records, so `fetchNextPage` would
    // reuse a stale cursor and return nothing. Reset the cache so the next
    // fetch starts from the initial cursor and pulls whatever the server
    // actually has left.
    const data = queryData(query)
    const allEmpty =
      !!data &&
      data.pages.length > 0 &&
      data.pages.every((page) => page.items.length === 0)
    if (allEmpty) {
      setVisiblePageCount(1)
      await queryClient.resetQueries({
        queryKey,
      })
      return true
    }

    const pagesBefore =
      queryClient.getQueryData<InfiniteData<ConversationResponse>>(queryKey)
        ?.pages.length ?? 0
    const restoreVisiblePageCount = () => {
      if (currentConversationScopeKey() !== scopeKey) return
      const held =
        queryClient.getQueryData<InfiniteData<ConversationResponse>>(queryKey)
          ?.pages.length ?? 1
      setVisiblePageCount((prev) => Math.min(prev, Math.max(1, held)))
    }

    // Fetch from server AND increment visiblePageCount so new page is shown
    // (slice handles visiblePageCount > pages.length gracefully)
    setVisiblePageCount((prev) => prev + 1)
    const attempt = { cancelled: false }
    olderPageInFlight = attempt
    try {
      await query.fetchNextPage({ cancelRefetch: false, throwOnError })
    } catch (error) {
      restoreVisiblePageCount()
      // Overlapping invalidations (e.g. away-digest + socket pair.created) or
      // cancelQueries can reject fetchNextPage with TanStack's CancelledError
      // (or AbortError). A cancelled read is not a failure; callers treat false
      // as "no page added" and resume once the superseding refresh settles.
      // Only swallow recognized cancellation errors so a real failure racing
      // with cancelOlderPageFetch still propagates to throwOnError callers.
      if (isRequestCancelledError(error)) return false
      if (throwOnError) throw error
      return false
    } finally {
      if (olderPageInFlight === attempt) olderPageInFlight = undefined
    }
    const after =
      queryClient.getQueryData<InfiniteData<ConversationResponse>>(queryKey)
    const pagesAfter = after?.pages.length ?? 0
    if (attempt.cancelled || pagesAfter <= pagesBefore) {
      // Either cancelOlderPageFetch aborted this page, or a head refetch
      // silently superseded it without appending an older page. Keep the held
      // page count accurate and tell callers no older page landed.
      restoreVisiblePageCount()
      return false
    }
    if (
      underfill &&
      pagesBefore === 1 &&
      after?.pages[1] &&
      after.pages[0].items.length === 1
    )
      markViewportFill(after.pages[1])
    return true
  }

  const loadMoreIfIdle = async (underfill = false): Promise<boolean> => {
    if (isFetchingFeed()) return false
    return loadMore(true, underfill)
  }

  // DITTO-2802: an older page nobody will see is not worth finishing. Only a
  // page `loadMore` started (the query's own `fetchMore` meta says forward):
  // a head refresh keeps the newest rows current. `cancelQueries` reverts to
  // the cache as it stands, so pages already held, their cursors and every
  // write made meanwhile (optimistic pairs, streamed rows) stay; the next
  // request starts from the same cursor this one would have.
  const cancelOlderPageFetch = (): boolean => {
    const attempt = olderPageInFlight
    const uid = user()?.uid
    if (!attempt || !uid) return false
    const queryKey = conversationKeys.list(
      uid,
      activeConversationGraphID(),
      currentConversationSessionId()
    )
    const feed = queryClient.getQueryCache().find({ queryKey, exact: true })
    if (
      !feed ||
      feed.state.fetchStatus === "idle" ||
      feed.state.fetchMeta?.fetchMore?.direction !== "forward"
    )
      return false
    attempt.cancelled = true
    void queryClient.cancelQueries({ queryKey, exact: true })
    return true
  }

  // A feed nobody is showing keeps only its head page (DITTO-2802).
  onCleanup(retainHeadsOfUnwatchedFeeds(queryClient.getQueryCache()))

  // Once the reader is back at the latest message, history they read far back
  // through is off-screen: keep the newest pages, and their cursor, only.
  // Rows dropped from the visual top of the column-reverse feed leave the
  // reader's position (the scroll origin) where it is. The page holding the
  // oldest row still on screen is always kept, so nothing visible goes; a row
  // this cache cannot place releases nothing. Not while a turn is in flight:
  // its rows and the stream's view of the cache must stay as they are.
  const releaseScrolledHistory = (oldestVisibleMessageId: string): boolean => {
    const uid = user()?.uid
    if (!uid || hasActivePendingMessage()) return false
    const feed = queryClient.getQueryCache().find({
      queryKey: conversationKeys.list(
        uid,
        activeConversationGraphID(),
        currentConversationSessionId()
      ),
      exact: true,
    })
    const pages =
      (feed?.state.data as InfiniteData<ConversationResponse> | undefined)
        ?.pages ?? []
    const visiblePage = pages.findIndex((page) =>
      page.items.some((item) => item.id === oldestVisibleMessageId)
    )
    const keep = Math.max(SETTLED_FEED_PAGES, visiblePage + 1)
    if (
      !feed ||
      visiblePage < 0 ||
      Math.max(visiblePageCount(), pages.length) <= COLLAPSE_AFTER_PAGES ||
      !retainNewestPages(feed, keep)
    )
      return false
    setVisiblePageCount((count) => Math.min(count, keep))
    return true
  }

  // Listen for memory updates (deletions) — optimistically remove from cache
  // instead of invalidateQueries to prevent full refetch which replaces all
  // object references and causes For to recreate DOM, resetting scroll position
  createEffect(
    () => user()?.uid,
    (uid) => {
      // The feed filters by this account's stored tombstones from the first
      // load: a pair deleted before a reload may still be on the server.
      if (uid) loadPendingDeletesForAccount(uid)
      const handleMemoryUpdate = (
        event: CustomEvent<MemoryUpdatedEventDetail>
      ) => {
        if (event.detail?.action !== "deleted") return

        const memoryId = event.detail.memoryId
        const uid = user()?.uid
        if (!memoryId || !uid) return

        loadPendingDeletesForAccount(uid)
        rememberDeletedMessage(memoryId)
        const targetKgID = event.detail.kgID ?? activeConversationGraphID()
        queryClient.setQueriesData(
          { queryKey: ["conversations", uid, targetKgID] },
          (oldData: InfiniteData<ConversationResponse> | undefined) =>
            removeMemoryFromAllPages(oldData, memoryId)
        )
      }

      if (user()?.uid) {
        return onMemoryUpdated(handleMemoryUpdate)
      }
    }
  )

  // Store rollback data IMMEDIATELY when send is pressed, before any async ops.
  // This enables rollback even if user stops during upload phase.
  const setRollbackData = (data: RollbackData | null) => {
    setStreamingStore((state) => {
      state.rollbackData = data
    })
  }

  // Add a new message to cache immediately (user message is stable, not optimistic)
  // Only the assistant response is streaming/optimistic
  // Note: rollbackData should already be set via setRollbackData() before calling this
  const addOptimisticMessage = (
    input: PromptV2Content[],
    sessionId: string | null = activeThreadId(),
    clientMessageID = "",
    options: OptimisticMessageOptions = {}
  ): string => {
    const timestamp = Date.now()
    const tempPairId = `pending-${timestamp}`
    const cacheSessionId = getConversationSessionId(sessionId)
    const graphID = activeConversationGraphID()
    const streamKey = getConversationStreamKey(cacheSessionId, graphID)

    // Create the pending message with user input (stable) and empty output (streaming)
    const pendingMessage: Memory = {
      id: tempPairId,
      input: input,
      output: [], // Will be filled by streaming
      timestamp: new Date(timestamp),
      score: 0,
      vector_distance: 0,
      depth: 0,
      ...optimisticMessageMetadata(options),
    }

    // Optimistically bump thread's updatedAt so it sorts to top immediately
    if (sessionId) {
      touchSession(sessionId)
    }

    const queryKey = conversationKeys.list(
      user()?.uid ?? "",
      graphID,
      cacheSessionId
    )
    const existingConversationCache =
      queryClient.getQueryData<InfiniteData<ConversationResponse>>(queryKey)
    const hasHydratedConversationCache =
      existingConversationCache !== undefined &&
      existingConversationCache.pages.length > 0

    void queryClient.cancelQueries({ queryKey })

    // Add to query cache immediately - user message is now stable DOM
    queryClient.setQueryData(
      queryKey,
      (oldData: InfiniteData<ConversationResponse> | undefined) =>
        insertPendingPair(oldData, pendingMessage),
      // If this send creates the thread cache, keep it stale so activating the
      // thread still fetches existing history instead of showing only pending.
      hasHydratedConversationCache ? undefined : { updatedAt: 0 }
    )

    // Initialize streaming state for the assistant response in this session's
    // slot, and point the active-stream pointer at it. rollbackData is preserved
    // — it was already set via setRollbackData() and lives at the top level.
    setStreamingArgs(new Map())
    resetModerationRevealState()
    // A new ask re-arms the live browser's auto-open, even if the user closed
    // the window during the previous turn.
    rearmBrowserAutoOpen()
    setStreamingStore((state) => {
      state.bySession[streamKey] = {
        pendingMessageId: tempPairId,
        pendingSessionId: cacheSessionId,
        pendingGraphID: graphID,
        pendingConversationKey: queryKey,
        pendingInput: input,
        startedAt: timestamp,
        conversationStart: options.conversationStart,
        voiceAgent: options.voiceAgent,
        replyTo: options.replyTo,
        // Recorded so the socket bridge suppresses only THIS turn's own WS echo
        // (per-turn dedupe), letting a concurrent turn on the same session render.
        clientMessageID,
        output: [],
        pendingModerationText: "",
        approvedModerationText: "",
        generatedImagePartial: undefined,
        autoDecision: undefined,
        durableCompletionReadSequence: undefined,
        durableCompletionStartedViews: undefined,
        durableCompletionHydratedViews: undefined,
        durableCompletionRecoveryID: undefined,
      }
    })
    setActiveStreamKey(streamKey)

    return tempPairId
  }

  // The row a command-path send draws before its acknowledgement.
  const sendingCommandMessageID = (clientMessageID: string) =>
    `sending-${clientMessageID}`

  /**
   * Insert (or, with `renameFrom`, rename in place) a command row. A rename
   * keeps the row's place, its input and its render key; the feed row drawn
   * under `renameFrom` is the row that now carries `pendingMessageId`.
   */
  const writeCommandMessage = (
    pendingMessageId: string,
    input: ContentV2[],
    sessionId: string | null,
    options: OptimisticMessageOptions,
    renameFrom?: string,
    graphOverride?: string
  ): string => {
    const cacheSessionId = getConversationSessionId(sessionId)
    const graphID = graphOverride ?? activeConversationGraphID()
    const timestamp = Date.now()
    const commandScopeKey = pendingCommandScopeKey(
      user()?.uid ?? "",
      graphID,
      cacheSessionId
    )
    const existingCommandMessages =
      pendingCommandMessages.get(commandScopeKey) ?? []
    const renamed = renameFrom
      ? existingCommandMessages.find((message) => message.id === renameFrom)
      : undefined
    if (renamed && renameFrom) {
      // Before the rename lands: the row keeps the key it was first drawn with.
      rememberMessageRenderKey(pendingMessageId, renameFrom)
      sendingRowDrawnAt.delete(renameFrom)
      // If the stream started before the command acknowledgement renamed
      // `sending-*` -> `remote-*`, backfill the slot's startedAt with the
      // original send timestamp so ordering stays pinned to send time.
      const renamedMs = finiteTimestampMs(renamed.timestamp)
      if (renamedMs !== undefined) {
        const streamKey = getConversationStreamKey(cacheSessionId, graphID)
        const existingSlot = streamingStore.bySession[streamKey]
        if (
          existingSlot?.pendingMessageId === pendingMessageId &&
          renamedMs < existingSlot.startedAt
        ) {
          setStreamingStore((state) => {
            const target = state.bySession[streamKey]
            if (
              target?.pendingMessageId === pendingMessageId &&
              renamedMs < target.startedAt
            ) {
              target.startedAt = renamedMs
            }
          })
        }
      }
    } else if (
      pendingMessageId.startsWith("sending-") &&
      !sendingRowDrawnAt.has(pendingMessageId)
    ) {
      sendingRowDrawnAt.set(pendingMessageId, ++feedDrawSequence)
    }
    const pendingMessage: PendingCommandMessage = renamed
      ? { ...renamed, id: pendingMessageId }
      : {
          id: pendingMessageId,
          isCodeTask: options.codeTask,
          input,
          output: [],
          timestamp: new Date(timestamp),
          score: 0,
          vector_distance: 0,
          depth: 0,
          ...optimisticMessageMetadata(options),
        }
    const alreadyPending = existingCommandMessages.some(
      (message) => message.id === pendingMessageId
    )
    if (renamed) {
      pendingCommandMessages.set(
        commandScopeKey,
        alreadyPending
          ? existingCommandMessages.filter(
              (message) => message.id !== renameFrom
            )
          : existingCommandMessages.map((message) =>
              message.id === renameFrom ? pendingMessage : message
            )
      )
      setPendingCommandRevision((revision) => revision + 1)
    } else if (!alreadyPending) {
      pendingCommandMessages.set(commandScopeKey, [
        pendingMessage,
        ...existingCommandMessages,
      ])
      setPendingCommandRevision((revision) => revision + 1)
    }

    if (sessionId) {
      touchSession(sessionId)
    }

    const queryKey = conversationKeys.list(
      user()?.uid ?? "",
      graphID,
      cacheSessionId
    )
    const existingConversationCache =
      queryClient.getQueryData<InfiniteData<ConversationResponse>>(queryKey)
    const hasHydratedConversationCache =
      existingConversationCache !== undefined &&
      existingConversationCache.pages.length > 0

    const ensureCommandMessage = (
      oldData: InfiniteData<ConversationResponse> | undefined
    ): InfiniteData<ConversationResponse> | undefined => {
      const has = (id: string) =>
        oldData?.pages.some((page) => page.items.some((item) => item.id === id))
      if (has(pendingMessageId)) {
        return renameFrom && has(renameFrom)
          ? removeMemoryFromAllPages(oldData, renameFrom)
          : oldData
      }
      if (renameFrom && oldData && has(renameFrom)) {
        return {
          ...oldData,
          pages: oldData.pages.map((page) => ({
            ...page,
            items: page.items.map((item) =>
              item.id === renameFrom ? { ...item, id: pendingMessageId } : item
            ),
          })),
        }
      }
      return insertPendingPair(oldData, pendingMessage)
    }
    const cacheWriteOptions = hasHydratedConversationCache
      ? undefined
      : { updatedAt: 0 }

    const cancellation = queryClient.cancelQueries({ queryKey })
    queryClient.setQueryData(queryKey, ensureCommandMessage, cacheWriteOptions)
    // cancelQueries may asynchronously restore the query's pre-cancel snapshot.
    // Re-assert the command row after cancellation settles so an in-flight
    // history request cannot erase the just-sent message — unless the row has
    // meanwhile been renamed, finalized or replaced by the turn answering it.
    void cancellation.then(() => {
      const stillPending = pendingCommandMessages
        .get(commandScopeKey)
        ?.some((message) => message.id === pendingMessageId)
      if (!stillPending) return
      queryClient.setQueryData(
        queryKey,
        ensureCommandMessage,
        cacheWriteOptions
      )
    })

    return pendingMessageId
  }

  // The graph each pre-acknowledgement row was drawn in. Its rename and its
  // removal must reach that same row even if the active graph has changed
  // since, or the caller names the send's target graph.
  const sendingRowGraphs = new Map<string, string>()
  const adoptedSendingClientMessageIDs = new Set<string>()
  const adoptedRowToClientMessageID = new Map<string, string>()

  const releaseAdoptedSendingRow = (pendingMessageId: string): void => {
    const adoptedClientMessageID =
      adoptedRowToClientMessageID.get(pendingMessageId)
    if (!adoptedClientMessageID) return
    adoptedRowToClientMessageID.delete(pendingMessageId)
    adoptedSendingClientMessageIDs.delete(adoptedClientMessageID)
    sendingRowGraphs.delete(adoptedClientMessageID)
  }

  const addSendingCommandMessage = (
    input: PromptV2Content[],
    sessionId: string | null,
    clientMessageID: string,
    options: OptimisticMessageOptions = {}
  ): string => {
    if (!clientMessageID) return ""
    rearmBrowserAutoOpen()
    sendingRowGraphs.set(clientMessageID, activeConversationGraphID())
    adoptedSendingClientMessageIDs.delete(clientMessageID)
    // A resend may reuse this id while its earlier adopted row still awaits
    // finalization. Drop that row's mapping so its later release cannot
    // delete the graph pin this new send just set.
    for (const [
      adoptedRowID,
      adoptedClientMessageID,
    ] of adoptedRowToClientMessageID)
      if (adoptedClientMessageID === clientMessageID)
        adoptedRowToClientMessageID.delete(adoptedRowID)
    return writeCommandMessage(
      sendingCommandMessageID(clientMessageID),
      input,
      sessionId,
      options
    )
  }

  const addCommandMessage = (
    input: PromptV2Content[],
    sessionId: string | null,
    turnID: string,
    options: OptimisticMessageOptions = {},
    sendingClientMessageID = ""
  ): string => {
    const remoteID = `remote-${turnID}`
    const sendingGraph = sendingClientMessageID
      ? sendingRowGraphs.get(sendingClientMessageID)
      : undefined
    if (sendingClientMessageID) {
      sendingRowGraphs.delete(sendingClientMessageID)
      adoptedSendingClientMessageIDs.delete(sendingClientMessageID)
      if (
        adoptedRowToClientMessageID.get(remoteID) === sendingClientMessageID
      ) {
        adoptedRowToClientMessageID.delete(remoteID)
      }
    }
    return writeCommandMessage(
      remoteID,
      input,
      sessionId,
      options,
      sendingClientMessageID
        ? sendingCommandMessageID(sendingClientMessageID)
        : undefined,
      sendingGraph
    )
  }

  const discardSendingCommandMessage = (
    sessionId: string | null,
    graphID: string,
    clientMessageID: string
  ): void => {
    if (!clientMessageID) return
    // Once stream.start has adopted this sending row into remote-<turnID>,
    // the server accepted the turn. Preserve both the adopted row and its
    // sendingRowGraphs pin so send-finally cleanup on an unknown command
    // outcome cannot delete a live accepted turn.
    if (adoptedSendingClientMessageIDs.has(clientMessageID)) return
    const drawnIn = sendingRowGraphs.get(clientMessageID)
    sendingRowGraphs.delete(clientMessageID)
    discardCommandRow(
      sessionId,
      drawnIn ?? graphID,
      sendingCommandMessageID(clientMessageID)
    )
  }

  const adoptSendingCommandMessage = (
    sessionId: string | null,
    graphID: string,
    clientMessageID: string,
    turnID: string
  ): boolean => {
    if (!clientMessageID || !turnID) return false
    const sendingID = sendingCommandMessageID(clientMessageID)
    const cacheSessionId = getConversationSessionId(sessionId)
    const drawnGraph = sendingRowGraphs.get(clientMessageID) ?? graphID
    const commandScopeKey = pendingCommandScopeKey(
      user()?.uid ?? "",
      drawnGraph,
      cacheSessionId
    )
    const existing = pendingCommandMessages
      .get(commandScopeKey)
      ?.find((message) => message.id === sendingID)
    if (!existing) return false
    const adoptedID = `remote-${turnID}`
    // Keep sendingRowGraphs[clientMessageID] intact until the delayed
    // addCommandMessage ack (or row finalization/discard) releases it so a
    // graph switch between stream.start and command.ack still targets drawnGraph.
    adoptedSendingClientMessageIDs.add(clientMessageID)
    adoptedRowToClientMessageID.set(adoptedID, clientMessageID)
    writeCommandMessage(
      adoptedID,
      existing.input ?? [],
      sessionId,
      {
        conversationStart: conversationStartOf(existing),
        codeTask: existing.isCodeTask,
        voiceAgent: isVoiceAgentMessage(existing) || undefined,
        replyTo: parseReplyMetadata(existing.metadata) ?? undefined,
      },
      sendingID,
      drawnGraph
    )
    return true
  }

  /**
   * A turn was saved: record it as the successor of every earlier row that has
   * no saved pair of its own, such as a stopped turn, so a refetch cannot move
   * that row below it. Both times are this device's, so they compare safely.
   */
  const markEarlierCommandRowsFollowedBy = (
    sessionId: string,
    graphID: string,
    pendingMessageId: string,
    pairID: string,
    startedAt: Date | string | number | undefined
  ): void => {
    const startedMs = finiteTimestampMs(startedAt)
    if (!pairID || startedMs === undefined) return
    const scope = pendingCommandScopeKey(
      user()?.uid ?? "",
      graphID,
      getConversationSessionId(sessionId)
    )
    const rows = pendingCommandMessages.get(scope) ?? []
    const isEarlier = (row: PendingCommandMessage) =>
      row.id.startsWith("remote-") &&
      row.id !== pendingMessageId &&
      !row.followedBy?.length &&
      (finiteTimestampMs(row.timestamp) ?? Number.POSITIVE_INFINITY) < startedMs
    if (!rows.some(isEarlier)) return
    pendingCommandMessages.set(
      scope,
      rows.map((row) =>
        isEarlier(row)
          ? { ...row, followedBy: [pendingMessageId, pairID] }
          : row
      )
    )
    setPendingCommandRevision((revision) => revision + 1)
  }

  const finalizeCommandMessage = (
    sessionId: string,
    graphID: string,
    pendingMessageId: string,
    finalizedPairID: string,
    output?: ContentV2[]
  ): void => {
    if (!pendingMessageId) return
    const commandScopeKey = pendingCommandScopeKey(
      user()?.uid ?? "",
      graphID,
      getConversationSessionId(sessionId)
    )
    markEarlierCommandRowsFollowedBy(
      sessionId,
      graphID,
      pendingMessageId,
      finalizedPairID,
      commandMessageRow(sessionId, graphID, pendingMessageId)?.timestamp
    )
    const existing = pendingCommandMessages.get(commandScopeKey)
    if (!existing?.some((message) => message.id === pendingMessageId)) return
    releaseAdoptedSendingRow(pendingMessageId)
    if (finalizedPairID && finalizedPairID !== pendingMessageId) {
      commandMessageAliases.set(finalizedPairID, pendingMessageId)
      // The rename below lands in this same flush; the feed row must keep the
      // key it was first drawn with, or the finished turn is rebuilt.
      rememberMessageRenderKey(finalizedPairID, pendingMessageId)
    }
    pendingCommandMessages.set(
      commandScopeKey,
      existing.map((message) =>
        message.id === pendingMessageId
          ? {
              ...message,
              id: finalizedPairID || message.id,
              output: output ?? message.output,
            }
          : message
      )
    )
    setPendingCommandRevision((revision) => revision + 1)
    const key = conversationKeys.list(
      user()?.uid ?? "",
      graphID,
      getConversationSessionId(sessionId)
    )
    queryClient.setQueryData<InfiniteData<ConversationResponse>>(
      key,
      (data) => {
        if (!data) return data
        const hasDurablePair =
          !!finalizedPairID &&
          finalizedPairID !== pendingMessageId &&
          data.pages.some((page) =>
            page.items.some((message) => message.id === finalizedPairID)
          )
        if (hasDurablePair) {
          return removeMemoryFromAllPages(data, pendingMessageId)
        }
        return {
          ...data,
          pages: data.pages.map((page) => ({
            ...page,
            items: page.items.map((message) =>
              message.id === pendingMessageId
                ? {
                    ...message,
                    id: finalizedPairID || message.id,
                    output: output ?? message.output,
                  }
                : message
            ),
          })),
        }
      }
    )
    notifyConversationCacheMutation()
  }

  const adoptQueuedTurnPair = (
    sessionId: string | null,
    graphID: string,
    turnID: string,
    pairID: string
  ): void => {
    if (!turnID || !pairID || /^(remote|sending|pending)-/.test(pairID)) return
    const pendingMessageId = `remote-${turnID}`
    const cacheSessionId = getConversationSessionId(sessionId)
    const uid = user()?.uid ?? ""
    const commandScopeKey = pendingCommandScopeKey(uid, graphID, cacheSessionId)
    const existing = pendingCommandMessages.get(commandScopeKey)
    const hasCommandRow =
      existing?.some((message) => message.id === pendingMessageId) ?? false
    // Commit any same-task stream.start write before matching against live or
    // retired slots.
    flush()
    const streamKey = getConversationStreamKey(cacheSessionId, graphID)
    const slot = latestStoreSnapshot(() => streamingStore.bySession[streamKey])
    const slotMatches = !!slot && slot.remoteTurnID === turnID
    const retired = findRetiredRemoteStream({ turnID })
    if (!hasCommandRow && !slotMatches && !retired) return

    const queryKey = conversationKeys.list(uid, graphID, cacheSessionId)
    const hasDurableInCache =
      queryClient
        .getQueryData<InfiniteData<ConversationResponse>>(queryKey)
        ?.pages.some((page) =>
          page.items.some((message) => message.id === pairID)
        ) ?? false

    if (slotMatches && slot) {
      if (hasDurableInCache) {
        if (slot.pendingMessageId) {
          rememberMessageRenderKey(pairID, slot.pendingMessageId)
        }
        if (pendingMessageId !== slot.pendingMessageId) {
          rememberMessageRenderKey(pairID, pendingMessageId)
        }
        clearRemoteStreamingArgs(streamKey)
        clearSessionStream(streamKey)
        if (slot.pendingMessageId) {
          discardCommandRow(cacheSessionId, graphID, slot.pendingMessageId)
        }
        if (pendingMessageId !== slot.pendingMessageId) {
          discardCommandRow(cacheSessionId, graphID, pendingMessageId)
        }
        // A cached row matched by ID alone may be a partial pair fetched
        // mid-turn; refresh so the authoritative final durable output loads.
        invalidateConversation(cacheSessionId, graphID)
        return
      }
      finishRemoteStream(cacheSessionId, pairID, graphID, { turnID })
      invalidateConversation(cacheSessionId, graphID)
      return
    }

    if (retired) {
      finishRetiredRemoteStream(pairID, {
        streamID: retired.streamID || undefined,
        turnID: retired.turnID || turnID,
      })
      if (hasCommandRow) {
        finalizeCommandMessage(
          cacheSessionId,
          graphID,
          pendingMessageId,
          pairID
        )
      }
      if (!hasDurableInCache) {
        invalidateConversation(cacheSessionId, graphID)
      }
      return
    }

    finalizeCommandMessage(cacheSessionId, graphID, pendingMessageId, pairID)
    if (!hasDurableInCache) {
      invalidateConversation(cacheSessionId, graphID)
    }
  }

  const restartCommandMessage = (
    input: PromptV2Content[],
    sessionId: string | null,
    graphID: string,
    turnID: string
  ): void => {
    if (!turnID) return
    const pendingMessageId = `remote-${turnID}`
    const cacheSessionId = getConversationSessionId(sessionId)
    const commandScopeKey = pendingCommandScopeKey(
      user()?.uid ?? "",
      graphID,
      cacheSessionId
    )
    const existing = pendingCommandMessages.get(commandScopeKey)
    if (!existing?.some((message) => message.id === pendingMessageId)) {
      if (graphID === activeConversationGraphID())
        addCommandMessage(input, sessionId, turnID)
      return
    }
    const clearOutput = (
      message: PendingCommandMessage
    ): PendingCommandMessage =>
      message.id === pendingMessageId
        ? {
            ...message,
            output: [],
            answeringStreamID: undefined,
            answeringTurnID: undefined,
            followedBy: undefined,
          }
        : message
    pendingCommandMessages.set(commandScopeKey, existing.map(clearOutput))
    setPendingCommandRevision((revision) => revision + 1)
    queryClient.setQueryData(
      conversationKeys.list(user()?.uid ?? "", graphID, cacheSessionId),
      (oldData: InfiniteData<ConversationResponse> | undefined) =>
        oldData && {
          ...oldData,
          pages: oldData.pages.map((page) => ({
            ...page,
            items: page.items.map(clearOutput),
          })),
        }
    )
    notifyConversationCacheMutation()
  }

  const discardCommandMessage = (
    sessionId: string | null,
    graphID: string,
    turnID: string,
    ownerKey?: readonly string[]
  ): void => {
    if (!turnID) return
    discardCommandRow(sessionId, graphID, `remote-${turnID}`, ownerKey)
  }

  function discardCommandRow(
    sessionId: string | null,
    graphID: string,
    pendingMessageId: string,
    ownerKey?: readonly string[]
  ): void {
    sendingRowDrawnAt.delete(pendingMessageId)
    releaseAdoptedSendingRow(pendingMessageId)
    const uid = ownerKey?.[1] ?? user()?.uid ?? ""
    const cacheSessionId = ownerKey?.[3] ?? getConversationSessionId(sessionId)
    const cacheGraphID = ownerKey?.[2] ?? graphID
    const commandScopeKey = pendingCommandScopeKey(
      uid,
      cacheGraphID,
      cacheSessionId
    )
    const existing = pendingCommandMessages.get(commandScopeKey)
    if (existing?.some((message) => message.id === pendingMessageId)) {
      const remaining = existing.filter(
        (message) => message.id !== pendingMessageId
      )
      if (remaining.length === 0) pendingCommandMessages.delete(commandScopeKey)
      else pendingCommandMessages.set(commandScopeKey, remaining)
      setPendingCommandRevision((revision) => revision + 1)
    }
    const queryKey =
      ownerKey ?? conversationKeys.list(uid, cacheGraphID, cacheSessionId)
    queryClient.setQueryData(
      queryKey,
      (oldData: InfiniteData<ConversationResponse> | undefined) =>
        removeMemoryFromAllPages(oldData, pendingMessageId)
    )
    notifyConversationCacheMutation()
  }

  // Roll back pending message and return user input data for restoration
  const rollbackOptimisticMessage = (
    owner?: OptimisticRollbackOwner
  ): RollbackData | null => {
    if (
      owner &&
      (owner.uid !== user()?.uid ||
        owner.accountVersion !== accountScopedStateVersion() ||
        !owner.pendingMessageID)
    )
      return null
    const key = owner
      ? getConversationStreamKey(owner.sessionId, owner.graphID)
      : activeStreamKey()
    const slot = key == null ? undefined : streamingStore.bySession[key]
    const pendingId = slot?.pendingMessageId ?? null
    // A late failure can arrive after another turn took this slot. Neither its
    // partial response nor its composer rollback payload belongs to that failure.
    if (owner && pendingId !== owner.pendingMessageID) return null
    const ownsActiveStream = key === activeStreamKey()
    if (ownsActiveStream) resetModerationRevealState()
    const rollbackData = ownsActiveStream
      ? snapshot(streamingStore.rollbackData)
      : null

    // Remove pending message from cache. Removing the pending pair shrinks the
    // feed, so preserve the reader's anchor across the layout change — exactly
    // as finalizeOptimisticMessage does — otherwise stopping/erroring a stream
    // steals a mid-history reader's position (standard: "handle interruptions
    // without stealing position").
    if (pendingId && key != null) {
      const pendingSessionId = slot?.pendingSessionId ?? "main"
      const pendingGraphID = slot?.pendingGraphID ?? activeConversationGraphID()
      queryClient.setQueryData(
        streamConversationKey(slot, pendingSessionId, pendingGraphID),
        (oldData: InfiniteData<ConversationResponse> | undefined) =>
          removePendingPairFromFirstPage(oldData, pendingId)
      )
    }

    // Clear streaming state. Read the owner key first: `slot` is a store proxy
    // whose fields are gone once the session stream is cleared.
    const pendingConversationKey = slot && [...slot.pendingConversationKey]
    if (key != null) clearSessionStream(key)
    if (ownsActiveStream)
      setStreamingStore((state) => {
        state.rollbackData = null
      })
    if (pendingConversationKey)
      refreshOtherConversationViews(pendingConversationKey)

    return rollbackData
  }

  const interruptOptimisticMessage = (
    owner: OptimisticRollbackOwner
  ): boolean => {
    if (
      owner.uid !== user()?.uid ||
      owner.accountVersion !== accountScopedStateVersion() ||
      !owner.pendingMessageID
    )
      return false
    const key = getConversationStreamKey(owner.sessionId, owner.graphID)
    const slot = key == null ? undefined : streamingStore.bySession[key]
    const pendingId = slot?.pendingMessageId ?? null
    if (key == null || !pendingId || pendingId !== owner.pendingMessageID)
      return false
    const streamedOutput = snapshot(slot?.output ?? [])

    const pendingSessionId = slot?.pendingSessionId ?? "main"
    const pendingGraphID = slot?.pendingGraphID ?? activeConversationGraphID()
    const message: Memory = {
      id: pendingId,
      input: snapshot(slot?.pendingInput ?? []),
      output: streamedOutput,
      timestamp: new Date(slot?.startedAt ?? Date.now()),
      score: 0,
      vector_distance: 0,
      depth: 0,
      ...optimisticMessageMetadata(slot ?? {}),
      interrupted: true,
    }
    // Same row, same temp id: the reader keeps the text they were reading.
    // Only where that row actually is; otherwise the caller rolls back.
    const queryKey = streamConversationKey(
      slot,
      pendingSessionId,
      pendingGraphID
    )
    const current =
      queryClient.getQueryData<InfiniteData<ConversationResponse>>(queryKey)
    if (!current?.pages[0]?.items.some((item) => item.id === pendingId))
      return false
    queryClient.setQueryData(
      queryKey,
      (oldData: InfiniteData<ConversationResponse> | undefined) => {
        const next = finalizePendingPairOutput(oldData, pendingId, message)
        return {
          ...next,
          pages: next.pages.map((page, index) =>
            index === 0
              ? {
                  ...page,
                  items: page.items.map((item) =>
                    item.id === pendingId
                      ? { ...item, interrupted: true }
                      : item
                  ),
                }
              : page
          ),
        }
      }
    )
    // As rollbackOptimisticMessage does: read the owner key before the slot
    // (a store proxy) is cleared, clear the shared rollback payload only when
    // this turn owns the active stream, and refresh the other views that
    // project this conversation.
    const ownsActiveStream = key === activeStreamKey()
    const pendingConversationKey = slot && [...slot.pendingConversationKey]
    if (ownsActiveStream) resetModerationRevealState()
    clearSessionStream(key)
    if (ownsActiveStream)
      setStreamingStore((state) => {
        state.rollbackData = null
      })
    if (pendingConversationKey)
      refreshOtherConversationViews(pendingConversationKey)
    return true
  }

  const removeInterruptedMessage = (pairId: string) => {
    queryClient.setQueriesData(
      { queryKey: ["conversations"] },
      (oldData: InfiniteData<ConversationResponse> | undefined) =>
        removePendingPairFromFirstPage(oldData, pairId)
    )
  }

  // Update the streaming response
  const updateOptimisticResponse = (responseChunk: string) => {
    mutateActiveStream((state) => {
      if (!state.pendingMessageId) return
      appendTextOutput(state.output, responseChunk)
    })
  }

  const addPendingModerationResponse = (responseChunk: string) => {
    if (!responseChunk) return
    mutateActiveStream((state) => {
      if (!state.pendingMessageId) return
      state.pendingModerationText += responseChunk
    })
  }

  const approvePendingModerationResponse = (responseChunk: string) => {
    if (!responseChunk) return
    mutateActiveStream((state) => {
      if (!state.pendingMessageId) return
      state.approvedModerationText += responseChunk
    })
    scheduleModerationReveal()
  }

  const revealPendingModerationResponse = (responseText: string) => {
    const finalizeAfterReveal = deferredFinalizePairId
    clearModerationRevealTimer()
    deferredFinalizePairId = undefined
    mutateActiveStream((state) => {
      if (!state.pendingMessageId) return
      state.pendingModerationText = ""
      state.approvedModerationText = ""
      const nonTextOutput = state.output.filter((item) => item.type !== "text")
      state.output.splice(
        0,
        state.output.length,
        {
          type: "text" as const,
          content: responseText,
        },
        ...nonTextOutput
      )
    })
    if (finalizeAfterReveal) {
      finalizeOptimisticMessageNow(finalizeAfterReveal)
    }
  }

  const flagOptimisticInputForAndroidModeration = (payload: unknown) => {
    const key = activeStreamKey()
    const slot = key == null ? undefined : streamingStore.bySession[key]
    const pendingId = slot?.pendingMessageId
    if (!pendingId || key == null) return

    const safety = androidExplicitContentSafetyFromPayload(payload)
    function withSafety<T extends { safety?: unknown }>(input: T[]): T[] {
      return input.map((part) => ({ ...part, safety: { ...safety } }))
    }

    mutateActiveStream((state) => {
      state.pendingInput = withSafety(state.pendingInput)
    })

    queryClient.setQueryData(
      streamConversationKey(
        slot,
        slot.pendingSessionId ?? "main",
        slot.pendingGraphID
      ),
      (oldData: InfiniteData<ConversationResponse> | undefined) =>
        mapPendingPairInput(oldData, pendingId, (input) => withSafety(input))
    )
  }

  // Finalize the pending message by updating its ID and output in-place.
  // Keep this private so Android moderation can delay finalization until the
  // local approved-text reveal queue has drained.
  const finalizeOptimisticMessageNow = (finalizedPairId: string) => {
    const key = activeStreamKey()
    const slot = key == null ? undefined : streamingStore.bySession[key]
    const pendingId = slot?.pendingMessageId ?? null
    const pendingSessionId = slot?.pendingSessionId ?? "main"
    const pendingGraphID = slot?.pendingGraphID ?? activeConversationGraphID()
    const pendingInput = snapshot(slot?.pendingInput ?? [])
    const pendingMetadata = optimisticMessageMetadata(slot ?? {})
    const streamedOutput = snapshot(slot?.output ?? [])

    if (!pendingId) {
      // Rare edge case: no pending message to finalize
      // Fall back to refetching the latest page after a delay
      console.warn(
        "[finalizeOptimisticMessage] No pending message to finalize, scheduling refetch in 1s",
        { finalizedPairId, userId: user()?.uid }
      )
      refetchTimer = setTimeout(() => {
        query.refetch()
        refetchTimer = undefined
      }, 1000)
      return
    }

    // Capture scroll before DOM updates — finalize clears streaming state and
    // swaps message rows, which can clamp scrollTop to 0 while reading history.

    // Phase 1: Update the pending message output but KEEP the temp ID.
    // Changing the ID here would cause <For each={messageIds()}> to destroy
    // and recreate the DOM node, which clamps scrollTop and causes a visible
    // jump to the top of the feed. By keeping the temp ID, the <For> sees
    // no change in its items — only the message data (output) updates.
    const queryKey = streamConversationKey(
      slot,
      pendingSessionId,
      pendingGraphID
    )

    const finalizedMessage: Memory = {
      id: pendingId,
      input: pendingInput,
      output: streamedOutput,
      timestamp: new Date(slot?.startedAt ?? Date.now()),
      score: 0,
      vector_distance: 0,
      depth: 0,
      ...pendingMetadata,
    }

    markEarlierCommandRowsFollowedBy(
      pendingSessionId,
      pendingGraphID,
      pendingId,
      finalizedPairId,
      slot?.startedAt
    )
    const ownerReadCanceled = cancelOwnerConversationRead(queryKey)
    queryClient.setQueryData(
      queryKey,
      (oldData: InfiniteData<ConversationResponse> | undefined) =>
        finalizePendingPairOutput(
          removeMemoryFromAllPages(oldData, finalizedPairId),
          pendingId,
          finalizedMessage
        )
    )
    reconcileOtherConversationViews(queryKey, pendingId, {
      ...finalizedMessage,
      id: finalizedPairId,
    })

    // Phase 2: Deferred ID swap — update the temp ID to the real pair ID
    // after the DOM has settled. This causes a <For> row swap, but since
    // the content is already rendered, the height doesn't change and
    // scrollTop is stable.
    afterLayoutSettles(() => {
      queryClient.setQueryData(
        queryKey,
        (oldData: InfiniteData<ConversationResponse> | undefined) =>
          swapPendingPairId(oldData, pendingId, finalizedPairId)
      )
      refreshReceiptConversationViews(queryKey, ownerReadCanceled)
    })

    // Clear streaming state immediately - user message DOM is stable,
    // only the assistant message DOM updates (no destruction/recreation).
    // rollbackData is top-level and reset alongside the session slot.
    if (key != null) clearSessionStream(key)
    setStreamingStore((state) => {
      state.rollbackData = null
    })
  }

  const finalizeOptimisticMessage = (finalizedPairId: string) => {
    if (activeStreamSlot()?.approvedModerationText) {
      deferredFinalizePairId = finalizedPairId
      scheduleModerationReveal()
      return
    }

    finalizeOptimisticMessageNow(finalizedPairId)
  }

  // The first decision for a turn is the one shown: the notice can reach a tab
  // twice, and replaying it would restart the animation for the same choice.
  const setAutoDecision = (routing: unknown) => {
    const decision = parseAutoDecision(routing)
    if (!decision) return
    mutateActiveStream((state) => {
      if (!state.pendingMessageId || state.autoDecision) return
      state.autoDecision = decision
    })
  }

  // Image generation progressive updates (partial frames)
  const setImagePartial = (toolCallId: string, _index: number, b64: string) => {
    if (!b64) return
    const dataUrl = `data:image/png;base64,${b64}`

    mutateActiveStream((state) => {
      if (!state.pendingMessageId) return

      const output = state.output

      // Primary: match by tool_call_id
      if (toolCallId) {
        for (let i = output.length - 1; i >= 0; i--) {
          if (
            output[i].type === "tool_result_image" &&
            output[i].toolCallResponse?.id === toolCallId
          ) {
            if (isFinalImageResultContent(output[i].content)) {
              state.generatedImagePartial = undefined
              return
            }
            output[i].content = dataUrl
            state.generatedImagePartial = undefined
            return
          }
        }
      }

      // Fallback: most recent (handles race where partial arrives before block created)
      for (let i = output.length - 1; i >= 0; i--) {
        if (output[i].type === "tool_result_image") {
          if (isFinalImageResultContent(output[i].content)) continue
          output[i].content = dataUrl
          state.generatedImagePartial = undefined
          return
        }
      }

      // Create new block if none exists yet
      const toolResultImageContent: ContentV2 = {
        type: "tool_result_image",
        content: dataUrl,
        toolCallResponse: {
          id: toolCallId || "",
          output: JSON.stringify({ title: "Image" }),
        },
      }
      output.push(toolResultImageContent)
      state.generatedImagePartial = undefined
    })
  }

  const setImageCompleted = (
    toolCallId: string,
    url: string,
    title: string,
    metadata: Record<string, unknown> = {}
  ) => {
    if (!url || !toolCallId) return

    mutateActiveStream((state) => {
      if (!state.pendingMessageId) return

      const output = state.output

      // Find and update the tool_result_image block with final image
      for (let i = output.length - 1; i >= 0; i--) {
        if (
          output[i].type === "tool_result_image" &&
          output[i].toolCallResponse?.id === toolCallId
        ) {
          const mergedMetadata = mergeImageResultMetadata(
            output[i].toolCallResponse?.output,
            title,
            metadata
          )
          output[i].content = url // Presigned URL (will be replaced with downloadURL on save)
          output[i].toolCallResponse = {
            id: toolCallId,
            output: JSON.stringify(mergedMetadata),
          }
          state.generatedImagePartial = undefined
          return
        }
      }

      // If not found, create new tool_result_image block
      const mergedMetadata = mergeImageResultMetadata(
        undefined,
        title,
        metadata
      )
      const toolResultImageContent: ContentV2 = {
        type: "tool_result_image",
        content: url,
        toolCallResponse: {
          id: toolCallId,
          output: JSON.stringify(mergedMetadata),
        },
      }
      output.push(toolResultImageContent)
      state.generatedImagePartial = undefined
    })
  }

  const addToolCalls = (toolCalls: ToolCallInfo[]) => {
    if (!toolCalls || toolCalls.length === 0) return

    mutateActiveStream((state) => {
      if (!state.pendingMessageId) return

      const output = state.output

      for (const toolCall of toolCalls) {
        const existingIndex = output.findIndex(
          (item) =>
            item.type === "tool_call" && item.toolCall?.id === toolCall.id
        )

        if (existingIndex >= 0 && output[existingIndex].toolCall) {
          // Update existing streaming tool call with final parsed args
          output[existingIndex].toolCall!.args = toolCall.args
        } else {
          // Create new tool call block if it doesn't exist (fallback)
          const toolCallContent: ContentV2 = {
            type: "tool_call",
            content: "",
            toolCall: {
              id: toolCall.id,
              name: toolCall.name,
              args: toolCall.args,
            },
          }
          output.push(toolCallContent)
        }
      }
    })
  }

  const addToolCallProgress = (toolCallData: ToolCallProgressData) => {
    if (!toolCallData) return
    // A Code Mode browser/desktop tool can emit its live stream URL mid-script
    // via a typed progress event so the floating popover opens immediately
    // instead of waiting for run_code to finish.
    if ((toolCallData as Record<string, unknown>).type === "browser_session") {
      const activeKey = activeStreamKey()
      const turnSessionId =
        activeKey == null
          ? undefined
          : streamingStore.bySession[activeKey]?.pendingSessionId
      if (
        turnSessionId != null &&
        turnSessionId === currentConversationSessionId()
      ) {
        const liveSession = findBrowserSessionInToolResult(
          (toolCallData as Record<string, unknown>).session
        )
        if (liveSession) {
          autoOpenBrowser(liveSession)
        }
      }
      return
    }
    const key = activeStreamKey()
    if (key == null) return
    const slot = streamingStore.bySession[key]
    if (!slot?.pendingMessageId) return

    const output = slot.output

    // Find existing block by ID, or fall back to the most recent tool_call block
    let existingIndex = -1
    let existingId = ""
    if (toolCallData.id) {
      existingIndex = output.findIndex(
        (c) => c.type === "tool_call" && c.toolCall?.id === toolCallData.id
      )
      if (existingIndex >= 0) existingId = toolCallData.id
    }
    if (existingIndex < 0 && !toolCallData.id) {
      // No ID — append to the most recent tool_call block
      for (let i = output.length - 1; i >= 0; i--) {
        if (output[i]?.type === "tool_call") {
          existingIndex = i
          existingId = output[i].toolCall?.id || ""
          break
        }
      }
    }

    if (existingIndex >= 0) {
      // Append arguments delta to the signal-backed streaming args map
      const prev = streamingArgs()
      const currentArgs = prev.get(existingId) || ""
      const newArgs = toolCallData.arguments || ""
      // These are ordered deltas, not snapshots. Repeated fragments are valid
      // JSON bytes and must be appended exactly as received.
      const updated = currentArgs + newArgs
      const next = new Map(prev)
      next.set(existingId, updated)
      setStreamingArgs(next)

      // Also update store for persistence (used after streaming completes)
      setStreamingStore((state) => {
        const toolCall = state.bySession[key].output[existingIndex].toolCall
        if (toolCall) toolCall.rawArguments = updated
      })
    } else if (toolCallData.id) {
      // First event for this tool call — create new block
      // Seed the streaming args signal
      const initialArgs = toolCallData.arguments || ""
      if (initialArgs) {
        const next = new Map(streamingArgs())
        next.set(toolCallData.id!, initialArgs)
        setStreamingArgs(next)
      }
      setStreamingStore((state) => {
        ;((state) => {
          state.output.push({
            type: "tool_call" as const,
            content: "",
            toolCall: {
              id: toolCallData.id!,
              name: toolCallData.name || "",
              args: "",
              rawArguments: initialArgs,
            },
          })
        })(state.bySession[key])
      })
    }
  }

  const addToolCallCompleted = (id: string, name: string) => {
    if (!id) return

    mutateActiveStream((state) => {
      if (!state.pendingMessageId) return

      const output = state.output

      // Find the tool call with matching ID and mark it as completed
      let toolCallIndex = -1
      let toolCallArgs: Record<string, unknown> = {}

      for (let i = 0; i < output.length; i++) {
        if (output[i].type === "tool_call" && output[i].toolCall?.id === id) {
          toolCallIndex = i
          const toolCall = output[i].toolCall
          if (toolCall?.rawArguments) {
            try {
              toolCallArgs = JSON.parse(toolCall.rawArguments) as Record<
                string,
                unknown
              >
            } catch {
              // Keep rawArguments if parsing fails
            }
          } else if (toolCall?.args) {
            try {
              toolCallArgs = JSON.parse(toolCall.args) as Record<
                string,
                unknown
              >
            } catch {
              // Keep default empty args if stored args are malformed.
            }
          }
          break
        }
      }

      // For create_image tool, create tool_result_image block immediately so partial images can go inside
      if (name === "create_image" && toolCallIndex >= 0) {
        const title = (toolCallArgs.title ||
          toolCallArgs.prompt ||
          "Image") as string
        const existingImageResult = output.find(
          (item) =>
            item.type === "tool_result_image" &&
            item.toolCallResponse?.id === id
        )
        if (existingImageResult) {
          existingImageResult.toolCallResponse = {
            id,
            output: JSON.stringify(
              mergeImageResultMetadata(
                existingImageResult.toolCallResponse?.output,
                title
              )
            ),
          }
        } else {
          const metadata = { title }
          const toolResultImageContent: ContentV2 = {
            type: "tool_result_image",
            content: "", // Finalized by image.completed or artifact.present.
            toolCallResponse: {
              id: id,
              output: JSON.stringify(metadata),
            },
          }
          output.push(toolResultImageContent)
        }

        // Auto-collapse the tool call now that result is created
        const toolCall = output[toolCallIndex]?.toolCall
        if (toolCall) {
          if (!toolCall.args && toolCall.rawArguments) {
            toolCall.args = toolCall.rawArguments
          }
          toolCall.rawArguments = undefined
        }
      }
    })
  }

  const addReasoningContent = (reasoningContent: string) => {
    if (!reasoningContent) return

    mutateActiveStream((state) => {
      if (!state.pendingMessageId) return

      appendReasoningOutput(state.output, reasoningContent)
    })
  }

  const setReasoningComplete = () => {
    mutateActiveStream((state) => {
      if (!state.pendingMessageId) return

      completeReasoningOutput(state.output)
    })
  }

  const addSeedMemories = (seedMemories: {
    memories: Array<{
      pairID: string
      parent?: string
      preview?: string
      timestamp?: string
      cosineSim?: number
      recencyScore?: number
      frequencyScore?: number
      compositeScore?: number
      reranked?: boolean
      crossEncoderScore?: number
      rankBefore?: number
      rankAfter?: number
      retrievedBy?: "vector" | "lexical" | "hybrid"
      lexicalScore?: number
      vectorRank?: number
      lexicalRank?: number
    }>
    retrieval?: {
      w1Similarity: number
      w2Recency: number
      w3Frequency: number
      predictedIntent: string
      reranked?: boolean
      hybrid?: boolean
      lexicalHits?: number
    }
  }) => {
    mutateActiveStream((state) => {
      if (!state.pendingMessageId) return
      appendSeedMemoriesOutput(state.output, seedMemories)
    })
  }

  // Terminal chat.usage event: attach a token_usage content part to the
  // message so the breakdown renders with it (same content-part pattern as
  // seed_memories, appended at the end). chat.usage arrives AFTER pair.created
  // — the streaming store is usually already finalized and cleared — so the
  // normal path patches the finalized Memory in the query cache by its real
  // pair ID. Because finalize swaps the temp ID to the real pair ID a couple
  // of frames later, a missed match retries briefly before giving up.
  const setTokenUsage = (usage: TokenUsage, attempt = 0) => {
    const content = JSON.stringify(usage)
    let attachedToStream = false
    mutateActiveStream((state) => {
      if (!state.pendingMessageId) return

      const existing = state.output.find((part) => part.type === "token_usage")
      if (existing) {
        existing.content = content
      } else {
        state.output.push({ type: "token_usage", content })
      }
      attachedToStream = true
    })
    if (attachedToStream) return

    if (!usage.pairID) return
    const queryKey = conversationKeys.list(
      user()?.uid ?? "",
      activeConversationGraphID(),
      currentConversationSessionId()
    )
    let patched = false
    queryClient.setQueryData(
      queryKey,
      (oldData: InfiniteData<ConversationResponse> | undefined) => {
        if (!oldData) return oldData
        return {
          ...oldData,
          pages: oldData.pages.map((page, idx) => {
            if (idx !== 0) return page
            return {
              ...page,
              items: page.items.map((item) => {
                if (item.id !== usage.pairID) return item
                patched = true
                return {
                  ...item,
                  output: [
                    ...(item.output ?? []).filter(
                      (part) => part.type !== "token_usage"
                    ),
                    {
                      type: "token_usage" as const,
                      content,
                    },
                  ],
                }
              }),
            }
          }),
        }
      }
    )
    if (!patched && attempt < 5) {
      setTimeout(() => setTokenUsage(usage, attempt + 1), 100)
    }
  }

  const addToolResult = (toolResult: ToolCallResponse) => {
    if (!toolResult || !toolResult.id) return

    let matchedToolName: string | undefined = toolResult.originToolName
    mutateActiveStream((state) => {
      if (!state.pendingMessageId) return

      const output = state.output

      // Check if this is a tool_result_image (already created)
      const isImageResult = output.some(
        (part) =>
          part.type === "tool_result_image" &&
          part.toolCallResponse?.id === toolResult.id
      )

      if (isImageResult) {
        for (let i = output.length - 1; i >= 0; i--) {
          if (
            output[i].type === "tool_result_image" &&
            output[i].toolCallResponse?.id === toolResult.id
          ) {
            output[i].toolCallResponse = {
              ...output[i].toolCallResponse,
              ...toolResult,
            }
            break
          }
        }
      } else {
        // Create regular tool_result block
        const toolResultContent: ContentV2 = {
          type: "tool_result",
          content: "",
          toolCallResponse: { ...toolResult },
        }
        output.push(toolResultContent)
      }

      // Auto-collapse the corresponding tool call
      for (let i = 0; i < output.length; i++) {
        const outputItem = output[i]
        if (
          outputItem?.type === "tool_call" &&
          outputItem.toolCall?.id === toolResult.id
        ) {
          if (!matchedToolName && outputItem.toolCall?.name) {
            matchedToolName = outputItem.toolCall.name
          }
          // Mark tool call as collapsed by removing rawArguments (signals completion)
          if (outputItem.toolCall) {
            if (!outputItem.toolCall.args && outputItem.toolCall.rawArguments) {
              outputItem.toolCall.args = outputItem.toolCall.rawArguments
            }
            outputItem.toolCall.rawArguments = undefined
          }
          break
        }
      }
    })

    if (didSpaceMutationSucceed(matchedToolName, toolResult.output)) {
      invalidateSpaceQueries(queryClient)
    }

    // A browser tool just handed back a live view; show it. Only live stream
    // ingestion reaches this, so rendering history never pops the window open —
    // and, as on the remote path, a turn the user has navigated away from must
    // not throw a window over whatever they are looking at now.
    //
    // Compare the turn's own thread, not its stream key: the key carries the
    // graph, which can resolve from the unresolved sentinel *during* a turn
    // started right after load — a data race, not a navigation.
    const activeKey = activeStreamKey()
    const turnSessionId =
      (activeKey == null
        ? undefined
        : streamingStore.bySession[activeKey]?.pendingSessionId) ??
      currentConversationSessionId()
    if (turnSessionId === currentConversationSessionId()) {
      const detectedBrowserSession = findBrowserSessionInToolResult(
        toolResult.output
      )
      if (detectedBrowserSession) {
        autoOpenBrowser(detectedBrowserSession)
      }
    }
  }

  // Stale both projections of this thread. A later classification change must
  // rehydrate too, rather than restoring an untouched pre-event cache.
  const invalidateConversation = (
    sessionId: string,
    graphID = activeConversationGraphID()
  ) =>
    queryClient.invalidateQueries({
      queryKey: conversationKeys.list(
        user()?.uid ?? "",
        graphID,
        getConversationSessionId(sessionId),
        false
      ),
    })

  // Refetch every conversation feed (all users/graphs/sessions). Prefix-matches
  // conversationKeys.list. Used on broad resync signals.
  const invalidateAllConversations = () =>
    queryClient.invalidateQueries({ queryKey: ["conversations"] })

  // Finalize a queued turn that streamed on a session the user is NOT currently
  // viewing. There is no local scroll anchor to preserve on a background feed, so
  // drop the optimistic slot and let the REST feed rehydrate the durable pair on
  // its next fetch. (The active-thread path uses finalizeOptimisticMessage, which
  // keeps the scroll anchor via the two-phase temp-id → pair-id swap.)
  const completeOptimisticMessageWithoutPair = (
    sessionId: string,
    graphID = activeConversationGraphID()
  ) => {
    const key = getConversationStreamKey(sessionId, graphID)
    const slot = streamingStore.bySession[key]
    if (!slot?.pendingMessageId) return
    clearSessionStream(key)
    invalidateConversation(sessionId, graphID)
  }

  // ---------------------------------------------------------------------------
  // Remote stream ingestion (queued/background-dequeued turns)
  // ---------------------------------------------------------------------------
  // A dequeued queued message runs on the backend worker with NO local SSE on
  // this device, so its stream frames arrive over the chat socket. For the
  // thread the user is VIEWING we render those tokens live by driving that
  // session's slot directly (never the active-stream pointer, which is only for
  // local SSE turns). The slot carries the prompt from stream.start. An
  // unfinished queued turn is not present in the durable conversation feed yet,
  // so the synthetic row owns both halves until terminal rehydration.

  const remoteIdentityKeys = (identity?: RemoteStreamIdentity) =>
    [
      identity?.streamID ? `stream:${identity.streamID}` : "",
      identity?.turnID ? `turn:${identity.turnID}` : "",
    ].filter(Boolean)
  const findRetiredRemoteStream = (identity?: RemoteStreamIdentity) => {
    for (const identityKey of remoteIdentityKeys(identity)) {
      const retired = retiredRemoteStreams.get(identityKey)
      if (retired) return retired
    }
    return undefined
  }
  const rememberRetiredRemoteStream = (retired: RetiredRemoteStream) => {
    for (const identityKey of remoteIdentityKeys({
      streamID: retired.streamID,
      turnID: retired.turnID,
    })) {
      retiredRemoteStreams.set(identityKey, retired)
    }
  }
  const forgetRetiredRemoteStream = (retired: RetiredRemoteStream) => {
    for (const [identityKey, candidate] of retiredRemoteStreams) {
      if (candidate === retired) retiredRemoteStreams.delete(identityKey)
    }
    setPendingCommandRevision((revision) => revision + 1)
  }
  const cacheRemoteStreamSnapshot = (
    slot: SessionStreamState,
    sessionID: string,
    graphID: string
  ) => {
    if (!slot.pendingMessageId) return
    const queryKey = streamConversationKey(
      slot,
      getConversationSessionId(sessionID),
      graphID
    )
    const message: Memory = structuredClone(
      snapshot({
        id: slot.pendingMessageId,
        sourceContext: slot.sourceContext,
        messageOrigin: slot.messageOrigin,
        messageContext: slot.messageContext,
        respondingAgent: slot.respondingAgent,
        mentionChain: slot.mentionChain,
        input: slot.pendingInput,
        output: slot.output,
        timestamp: new Date(slot.startedAt),
        score: 0,
        vector_distance: 0,
        depth: 0,
        ...optimisticMessageMetadata(slot),
      })
    )
    queryClient.setQueryData(
      queryKey,
      (oldData: InfiniteData<ConversationResponse> | undefined) =>
        finalizePendingPairOutput(oldData, slot.pendingMessageId!, message)
    )
    notifyConversationCacheMutation()
    return message
  }
  const retireRemoteStream = (
    slot: SessionStreamState,
    sessionID: string,
    graphID: string
  ) => {
    if (!slot.pendingMessageId?.startsWith("remote-")) return
    const contentSequence = observeStreamContent(slot)
    const snapshot = cacheRemoteStreamSnapshot(slot, sessionID, graphID)
    if (!snapshot) return
    rememberRetiredRemoteStream({
      pendingID: slot.pendingMessageId,
      sessionID,
      graphID,
      streamID: slot.remoteStreamID ?? "",
      turnID: slot.remoteTurnID ?? "",
      pairID: slot.finalizedPairID ?? "",
      queueTurnID: slot.queueTurnID,
      conversationKey: slot.pendingConversationKey,
      snapshot,
      contentSequence,
      newerIDs: new Set(),
    })
  }

  const markCommandMessageRunning = (
    sessionId: string,
    graphID: string,
    turnID: string
  ) => {
    const uid = user()?.uid
    if (!uid || !turnID) return
    const live =
      streamingStore.bySession[getConversationStreamKey(sessionId, graphID)]
    if (live?.queueTurnID === turnID) return
    if (
      [...retiredRemoteStreams.values()].some(
        (retired) =>
          retired.sessionID === sessionId &&
          retired.graphID === graphID &&
          retired.queueTurnID === turnID
      )
    )
      return
    const scopeKey = pendingCommandScopeKey(
      uid,
      graphID,
      getConversationSessionId(sessionId)
    )
    if (
      pendingCommandMessages
        .get(scopeKey)
        ?.some((message) => message.id === `remote-${turnID}`)
    ) {
      runningCommandTurns.set(scopeKey, turnID)
    }
  }

  // The queued message of this device that a starting Ditto Router turn
  // answers, as its queue turn id ("" = none). A Router-recorded turn (a Ditto
  // Code run) streams under its own stream/turn ids and records the harness
  // prompt, which wraps what the user typed, so neither the ids nor the text
  // match the optimistic `remote-<turnID>` bubble. It answers the send this
  // slot was opened for (a started or steered follow-up). A waiting message
  // without explicit association cannot identify the Router turn.
  const clearRunningCommandTurn = (
    sessionId: string,
    graphID: string,
    turnID?: string
  ) => {
    if (!turnID) return
    const scopeKey = pendingCommandScopeKey(
      user()?.uid ?? "",
      graphID,
      getConversationSessionId(sessionId)
    )
    if (runningCommandTurns.get(scopeKey) === turnID)
      runningCommandTurns.delete(scopeKey)
  }

  const storedRouterCommandTurn = (
    sessionId: string,
    graphID: string,
    identity?: RemoteStreamIdentity
  ): string => {
    const message = pendingCommandMessages
      .get(
        pendingCommandScopeKey(
          user()?.uid ?? "",
          graphID,
          getConversationSessionId(sessionId)
        )
      )
      ?.find(
        (candidate) =>
          (identity?.streamID &&
            candidate.answeringStreamID === identity.streamID) ||
          (identity?.turnID && candidate.answeringTurnID === identity.turnID)
      )
    return message?.id.startsWith("remote-")
      ? message.id.slice("remote-".length)
      : ""
  }

  const commandTurnAnsweredByRouterTurn = (
    existing: SessionStreamState | undefined,
    identity: RemoteStreamIdentity,
    sessionId: string,
    graphID: string
  ): string => {
    if (!parseInferenceContext(identity.sourceContext)) return ""
    const storedTurn = storedRouterCommandTurn(sessionId, graphID, identity)
    if (storedTurn) return storedTurn
    const waiting = (
      pendingCommandMessages.get(
        pendingCommandScopeKey(
          user()?.uid ?? "",
          graphID,
          getConversationSessionId(sessionId)
        )
      ) ?? []
    ).filter(
      (message) =>
        message.id.startsWith("remote-") && (message.output?.length ?? 0) === 0
    )
    const placeholderTurnID = existing?.remoteTurnID ?? ""
    if (
      placeholderTurnID &&
      !existing?.remoteStreamID &&
      existing?.pendingMessageId === `remote-${placeholderTurnID}` &&
      waiting.some((message) => message.id === existing.pendingMessageId)
    ) {
      return placeholderTurnID
    }
    const scopeKey = pendingCommandScopeKey(
      user()?.uid ?? "",
      graphID,
      getConversationSessionId(sessionId)
    )
    const runningTurnID = runningCommandTurns.get(scopeKey)
    if (
      runningTurnID &&
      waiting.some((message) => message.id === `remote-${runningTurnID}`)
    ) {
      runningCommandTurns.delete(scopeKey)
      return runningTurnID
    }
    return ""
  }

  // Begin (or preserve) a remote streaming slot for a session.
  const commandMessageRow = (
    sessionId: string,
    graphID: string,
    pendingMessageId: string
  ) =>
    pendingCommandMessages
      .get(
        pendingCommandScopeKey(
          user()?.uid ?? "",
          graphID,
          getConversationSessionId(sessionId)
        )
      )
      ?.find((message) => message.id === pendingMessageId)

  const commandMessageConversationStart = (
    sessionId: string,
    graphID: string,
    pendingMessageId: string
  ): ConversationStart | undefined => {
    const row = commandMessageRow(sessionId, graphID, pendingMessageId)
    return row ? conversationStartOf(row) : undefined
  }

  // The confirmed command row this device drew for a turn holds the input it
  // was sent with, attachments included. stream.start from the queue worker
  // echoes only the prompt text (ditto-app#2109).
  const commandMessageInput = (
    sessionId: string,
    graphID: string,
    pendingMessageId: string
  ): readonly ContentV2[] =>
    pendingCommandMessages
      .get(
        pendingCommandScopeKey(
          user()?.uid ?? "",
          graphID,
          getConversationSessionId(sessionId)
        )
      )
      ?.find((message) => message.id === pendingMessageId)?.input ?? []

  const startRemoteStream = (
    sessionId: string,
    content: string,
    graphID = activeConversationGraphID(),
    identity: RemoteStreamIdentity = {},
    optimisticInput?: PromptV2Content[],
    localSend = false
  ) => {
    const key = getConversationStreamKey(sessionId, graphID)
    const existing = streamingStore.bySession[key]
    // Provenance alone cannot identify a repeated start. Preserve the legacy
    // unlabelled stream path, but keep provenance-only turns separate.
    const existingRemote =
      (!!(identity.streamID || identity.turnID) ||
        (!identity.sourceContext &&
          !identity.messageOrigin &&
          !identity.messageContext)) &&
      remoteStreamMatches(existing, identity)
    const stableRemoteID =
      identity.turnID ||
      identity.streamID ||
      globalThis.crypto?.randomUUID?.() ||
      `${Date.now()}-${++anonymousRemoteStreamSequence}-${Math.random().toString(36).slice(2)}`
    const answeredQueueTurnID = existingRemote
      ? existing.queueTurnID
      : commandTurnAnsweredByRouterTurn(existing, identity, sessionId, graphID)
    if (!existingRemote) {
      // Hide the answered bubble in the visible projection while this stream
      // owns it. stream.start precedes persistence; keep the original input in
      // the bridge until pair.created confirms that the server saved it.
      if (answeredQueueTurnID) {
        const scope = pendingCommandScopeKey(
          user()?.uid ?? "",
          graphID,
          getConversationSessionId(sessionId)
        )
        const messages = pendingCommandMessages.get(scope) ?? []
        pendingCommandMessages.set(
          scope,
          messages.map((message) =>
            message.id === `remote-${answeredQueueTurnID}`
              ? {
                  ...message,
                  answeringStreamID: identity.streamID,
                  answeringTurnID: identity.turnID,
                }
              : message
          )
        )
        setPendingCommandRevision((revision) => revision + 1)
      }
      if (
        existing &&
        existing.pendingMessageId !== `remote-${answeredQueueTurnID}`
      ) {
        retireRemoteStream(existing, sessionId, graphID)
      }
      // A Router turn answering a queued command renders as its own
      // `remote-<streamTurn>` row while the `remote-<queueTurn>` bubble is
      // hidden. Both are the same turn: draw them in one row.
      if (answeredQueueTurnID && answeredQueueTurnID !== stableRemoteID)
        rememberMessageRenderKey(
          `remote-${stableRemoteID}`,
          `remote-${answeredQueueTurnID}`
        )
      clearRemoteStreamingArgs(key)
      // A remote stream does not re-arm the live computer's auto-open: it may
      // be a turn this tab never sent (scheduled, another device) or a replay
      // after the socket reconnects, and a user who closed or handed back the
      // window meant it. A queued turn the user sent from this tab was already
      // re-armed when they sent it (addSendingCommandMessage).
      rememberNewerRemoteRow(
        getConversationSessionId(sessionId),
        graphID,
        `remote-${stableRemoteID}`
      )
    }
    const cacheSessionId = getConversationSessionId(sessionId)
    const commandRowID = `remote-${answeredQueueTurnID || stableRemoteID}`
    const knownRowTimestamp =
      finiteTimestampMs(
        commandMessageRow(sessionId, graphID, commandRowID)?.timestamp
      ) ??
      finiteTimestampMs(
        queryClient
          .getQueryData<InfiniteData<ConversationResponse>>(
            conversationKeys.list(user()?.uid ?? "", graphID, cacheSessionId)
          )
          ?.pages.flatMap((page) => page.items)
          .find(
            (item) =>
              item.id === commandRowID || item.id === `remote-${stableRemoteID}`
          )?.timestamp
      )
    const existingRowTimestamp = existingRemote
      ? knownRowTimestamp !== undefined
        ? Math.min(existing.startedAt, knownRowTimestamp)
        : existing.startedAt
      : (knownRowTimestamp ?? Date.now())
    setStreamingStore((state) => {
      state.bySession[key] = {
        pendingMessageId: existingRemote
          ? existing.pendingMessageId
          : `remote-${stableRemoteID}`,
        messageContext:
          identity.messageContext ||
          (existingRemote ? existing.messageContext : undefined),
        messageOrigin:
          identity.messageOrigin ||
          (existingRemote ? existing.messageOrigin : undefined),
        sourceContext:
          identity.sourceContext ||
          (existingRemote ? existing.sourceContext : undefined),
        respondingAgent:
          identity.respondingAgent ||
          (existingRemote ? existing.respondingAgent : undefined),
        mentionChain:
          identity.mentionChain ||
          (existingRemote ? existing.mentionChain : undefined),
        pendingSessionId: cacheSessionId,
        pendingGraphID: graphID,
        pendingConversationKey: existingRemote
          ? streamConversationKey(existing, cacheSessionId, graphID)
          : conversationKeys.list(user()?.uid ?? "", graphID, cacheSessionId),
        startedAt: existingRowTimestamp,
        // A command-driven local send marked its confirmed row; the stream that
        // follows is the same turn under the same `remote-<turnID>` id.
        conversationStart: existingRemote
          ? existing.conversationStart
          : commandMessageConversationStart(
              sessionId,
              graphID,
              // The command row is stored under its turn id. A start frame with
              // no turn id falls back to its stream id, which would miss it.
              `remote-${answeredQueueTurnID || stableRemoteID}`
            ),
        voiceAgent: existingRemote
          ? existing.voiceAgent
          : (() => {
              const row = commandMessageRow(
                sessionId,
                graphID,
                `remote-${answeredQueueTurnID || stableRemoteID}`
              )
              return row ? isVoiceAgentMessage(row) || undefined : undefined
            })(),
        replyTo: (() => {
          const row = commandMessageRow(
            sessionId,
            graphID,
            `remote-${answeredQueueTurnID || stableRemoteID}`
          )
          const resolvedReply = row ? parseReplyMetadata(row.metadata) : null
          return (
            resolvedReply ?? (existingRemote ? existing.replyTo : undefined)
          )
        })(),
        // A command-driven local send already has the complete uploaded input,
        // including image/file parts. Keep that richer optimistic bubble when the
        // backend's later stream.start echo carries only its text summary.
        pendingInput:
          optimisticInput && optimisticInput.length > 0
            ? optimisticInput
            : existingRemote && existing.pendingInput.length > 0
              ? existing.pendingInput
              : withCommandAttachments(
                  content ? [{ type: "text", content }] : [],
                  commandMessageInput(
                    sessionId,
                    graphID,
                    `remote-${answeredQueueTurnID || stableRemoteID}`
                  )
                ),
        // Remote slots are never treated as a local echo (isLocalEcho excludes
        // `remote-*` slots), so this id is unused for suppression; kept for shape.
        clientMessageID: "",
        remoteStreamID:
          identity.streamID || (existingRemote ? existing.remoteStreamID : ""),
        remoteTurnID:
          identity.turnID || (existingRemote ? existing.remoteTurnID : ""),
        remoteOpenedAt: existingRemote
          ? existing.remoteOpenedAt
          : ++feedDrawSequence,
        queueTurnID: answeredQueueTurnID || undefined,
        localSend: localSend || (existingRemote && !!existing.localSend),
        finalizedPairID: existingRemote ? existing.finalizedPairID : undefined,
        output: existingRemote ? existing.output : [],
        pendingModerationText: existingRemote
          ? existing.pendingModerationText
          : "",
        approvedModerationText: existingRemote
          ? existing.approvedModerationText
          : "",
        generatedImagePartial: existingRemote
          ? existing.generatedImagePartial
          : undefined,
        autoDecision: existingRemote ? existing.autoDecision : undefined,
        durableCompletionReadSequence: existingRemote
          ? existing.durableCompletionReadSequence
          : undefined,
        durableCompletionStartedViews: existingRemote
          ? existing.durableCompletionStartedViews
          : undefined,
        durableCompletionHydratedViews: existingRemote
          ? existing.durableCompletionHydratedViews
          : undefined,
        durableCompletionRecoveryID: existingRemote
          ? existing.durableCompletionRecoveryID
          : undefined,
      }
    })
  }

  // Append a streamed DELTA token to a session's remote slot (mirrors
  // updateOptimisticResponse, but targets the given session, not the active one).
  /**
   * Applies one frame to a remote turn's output. When a concurrent turn has
   * taken the session's live slot, the frame lands on this turn's retired
   * snapshot instead, so every part it streams (text, tool calls and their
   * results, cards) keeps drawing there rather than only its text (FB-79,
   * FB-135). `live` is false on the retired snapshot.
   */
  const mutateRemoteOutput = (
    sessionId: string,
    apply: (output: ContentV2[], live: boolean) => void,
    graphID = activeConversationGraphID(),
    identity?: RemoteStreamIdentity
  ) => {
    const key = getConversationStreamKey(sessionId, graphID)
    if (
      identity &&
      !latest(() =>
        remoteStreamMatches(streamingStore.bySession[key], identity)
      )
    ) {
      const retired = findRetiredRemoteStream(identity)
      if (!retired) return
      // The snapshot's parts are shared with the cached row: copy before
      // changing them. Frames only change a part's own fields and its tool
      // call or response, so a copy that deep is enough.
      const output = (retired.snapshot.output ?? []).map((part) => ({
        ...part,
        ...(part.toolCall ? { toolCall: { ...part.toolCall } } : {}),
        ...(part.toolCallResponse
          ? { toolCallResponse: { ...part.toolCallResponse } }
          : {}),
      }))
      apply(output, false)
      retired.snapshot = {
        ...retired.snapshot,
        ...(identity.respondingAgent
          ? { respondingAgent: identity.respondingAgent }
          : {}),
        ...(identity.mentionChain
          ? { mentionChain: identity.mentionChain }
          : {}),
        output,
      }
      retired.contentSequence = ++conversationReadSequence
      setPendingCommandRevision((revision) => revision + 1)
      return
    }
    mutateStream(
      sessionId,
      (state) => {
        if (!state.pendingMessageId) return
        apply(state.output, true)
      },
      graphID,
      identity
    )
  }

  const appendRemoteStream = (
    sessionId: string,
    delta: string,
    graphID = activeConversationGraphID(),
    identity?: RemoteStreamIdentity
  ) => {
    if (!delta) return
    mutateRemoteOutput(
      sessionId,
      (output) => appendTextOutput(output, delta),
      graphID,
      identity
    )
  }

  const addRemoteUserMessage = (
    sessionId: string,
    data: unknown,
    graphID = activeConversationGraphID(),
    identity?: RemoteStreamIdentity
  ) => {
    const message = remoteEventRecord(data)
    if (
      typeof message?.id !== "string" ||
      !message.id ||
      typeof message.content !== "string" ||
      !message.content
    )
      return
    const { id, content, clientMessageID } = message
    // Commit any same-task stream.start before matching the reply.
    flush()
    let shown = false
    mutateRemoteOutput(
      sessionId,
      (output) => {
        appendUserMessageOutput(output, id, content)
        shown = true
      },
      graphID,
      identity
    )
    if (!shown || joinedMessageRows.has(id)) return
    joinedMessageRows.set(id, [
      `remote-${id}`,
      ...(typeof clientMessageID === "string" && clientMessageID
        ? [`sending-${clientMessageID}`]
        : []),
    ])
    setPendingCommandRevision((revision) => revision + 1)
  }

  const releaseJoinedMessage = (turnID: string) => {
    if (joinedMessageRows.delete(turnID))
      setPendingCommandRevision((revision) => revision + 1)
  }

  const appendRemoteReasoning = (
    sessionId: string,
    delta: string,
    graphID = activeConversationGraphID(),
    identity?: RemoteStreamIdentity
  ) => {
    if (!delta) return
    mutateRemoteOutput(
      sessionId,
      (output) => appendReasoningOutput(output, delta),
      graphID,
      identity
    )
  }

  const addRemoteSeedMemories = (
    sessionId: string,
    seedMemories: unknown,
    graphID = activeConversationGraphID(),
    identity?: RemoteStreamIdentity
  ) => {
    mutateStream(
      sessionId,
      (state) => {
        if (!state.pendingMessageId) return
        appendSeedMemoriesOutput(state.output, seedMemories)
      },
      graphID,
      identity
    )
  }

  const completeRemoteReasoning = (
    sessionId: string,
    graphID = activeConversationGraphID(),
    identity?: RemoteStreamIdentity
  ) => {
    mutateRemoteOutput(
      sessionId,
      (output) => completeReasoningOutput(output),
      graphID,
      identity
    )
  }

  const remoteEventRecord = (data: unknown): Record<string, unknown> | null =>
    data && typeof data === "object" && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : null

  const setRemoteAutoDecision = (
    sessionId: string,
    data: unknown,
    graphID = activeConversationGraphID(),
    identity?: RemoteStreamIdentity
  ) => {
    const decision = parseAutoDecision(data)
    if (!decision) return
    mutateStream(
      sessionId,
      (state) => {
        if (!state.pendingMessageId || state.autoDecision) return
        state.autoDecision = decision
      },
      graphID,
      identity
    )
  }

  const flagRemoteInputForAndroidModeration = (
    sessionId: string,
    data: unknown,
    graphID = activeConversationGraphID(),
    identity?: RemoteStreamIdentity
  ) => {
    const safety = androidExplicitContentSafetyFromPayload(data)
    mutateStream(
      sessionId,
      (state) => {
        if (!state.pendingMessageId) return
        state.pendingInput = state.pendingInput.map((part) => ({
          ...part,
          safety: { ...safety },
        }))
      },
      graphID,
      identity
    )
  }

  const addRemoteToolCallProgress = (
    sessionId: string,
    data: unknown,
    graphID = activeConversationGraphID(),
    identity?: RemoteStreamIdentity
  ) => {
    const record = remoteEventRecord(data)
    if (!record) return
    // A Code Mode browser/desktop tool can emit its live stream URL mid-script
    // via a typed progress event so the floating popover opens immediately
    // instead of waiting for run_code to finish.
    if (record.type === "browser_session") {
      const streamKey = getConversationStreamKey(sessionId, graphID)
      const slot = latestStoreSnapshot(
        () => streamingStore.bySession[streamKey]
      )
      const matchesActiveSlot =
        !!slot?.pendingMessageId && remoteStreamMatches(slot, identity)
      const isViewedThread =
        streamKey === getConversationStreamKey(currentConversationSessionId())
      if (matchesActiveSlot && isViewedThread) {
        const liveSession = findBrowserSessionInToolResult(record.session)
        if (liveSession) {
          autoOpenBrowser(liveSession)
        }
      }
      return
    }
    const id = typeof record.id === "string" ? record.id : ""
    const name = typeof record.name === "string" ? record.name : ""
    const delta = typeof record.arguments === "string" ? record.arguments : ""
    const streamKey = getConversationStreamKey(sessionId, graphID)
    let targetId = id
    mutateRemoteOutput(
      sessionId,
      (output, live) => {
        if (!targetId) {
          for (let i = output.length - 1; i >= 0; i--) {
            const part = output[i]
            if (part?.type === "tool_call" && part.toolCall?.id) {
              targetId = part.toolCall.id
              break
            }
          }
        }
        if (!targetId) return
        let item = output.find(
          (part) => part.type === "tool_call" && part.toolCall?.id === targetId
        )
        if (!item) {
          item = {
            type: "tool_call",
            content: "",
            toolCall: { id: targetId, name, args: "", rawArguments: "" },
          }
          output.push(item)
        }
        if (!item.toolCall) return
        if (name) item.toolCall.name = name
        const current = item.toolCall.rawArguments ?? ""
        // These are ordered deltas, not snapshots. Repeated fragments are valid.
        if (delta) item.toolCall.rawArguments = current + delta
        if (delta && live) {
          setRemoteStreamingArgsForSession(streamKey, (existing) => {
            const next = new Map(existing)
            next.set(targetId, item.toolCall?.rawArguments ?? current)
            return next
          })
        }
      },
      graphID,
      identity
    )
  }

  const addRemoteToolCallCompleted = (
    sessionId: string,
    data: unknown,
    graphID = activeConversationGraphID(),
    identity?: RemoteStreamIdentity
  ) => {
    const record = remoteEventRecord(data)
    if (!record) return
    const id = typeof record.id === "string" ? record.id : ""
    const name = typeof record.name === "string" ? record.name : ""
    if (!id) return
    mutateRemoteOutput(
      sessionId,
      (output) => {
        const toolItem = output.find(
          (part) => part.type === "tool_call" && part.toolCall?.id === id
        )
        const toolCall = toolItem?.toolCall
        if (toolCall?.rawArguments) {
          toolCall.args = toolCall.args || toolCall.rawArguments
          toolCall.rawArguments = undefined
        }
        if (name !== "create_image") return
        const existing = output.find(
          (part) =>
            part.type === "tool_result_image" &&
            part.toolCallResponse?.id === id
        )
        if (existing) return
        let title = "Image"
        if (toolCall?.args) {
          try {
            const args = JSON.parse(toolCall.args) as Record<string, unknown>
            if (typeof args.title === "string") title = args.title
            else if (typeof args.prompt === "string") title = args.prompt
          } catch {
            // Keep the generic image title for malformed streamed arguments.
          }
        }
        output.push({
          type: "tool_result_image",
          content: "",
          toolCallResponse: { id, output: JSON.stringify({ title }) },
        })
      },
      graphID,
      identity
    )
  }

  const addRemoteToolResult = (
    sessionId: string,
    data: unknown,
    graphID = activeConversationGraphID(),
    identity?: RemoteStreamIdentity
  ) => {
    const record = remoteEventRecord(data)
    if (!record) return
    const id = typeof record.id === "string" ? record.id : ""
    const output = typeof record.output === "string" ? record.output : ""
    const response: ToolCallResponse = {
      id,
      output,
      ...(typeof record.originToolName === "string"
        ? { originToolName: record.originToolName }
        : typeof record.OriginToolName === "string"
          ? { originToolName: record.OriginToolName }
          : {}),
    }
    if (!id) return
    let matchedToolName: string | undefined = response.originToolName
    mutateRemoteOutput(
      sessionId,
      (output) => {
        const existing = output.find(
          (part) =>
            part.toolCallResponse?.id === id && part.type.includes("result")
        )
        if (existing) {
          existing.toolCallResponse = {
            ...existing.toolCallResponse,
            ...response,
          }
        } else {
          output.push({
            type: "tool_result",
            content: "",
            toolCallResponse: response,
          })
        }
        const toolItem = output.find(
          (part) => part.type === "tool_call" && part.toolCall?.id === id
        )
        if (!matchedToolName && toolItem?.toolCall?.name) {
          matchedToolName = toolItem.toolCall.name
        }
        if (toolItem?.toolCall?.rawArguments) {
          toolItem.toolCall.args =
            toolItem.toolCall.args || toolItem.toolCall.rawArguments
          toolItem.toolCall.rawArguments = undefined
        }
      },
      graphID,
      identity
    )

    if (didSpaceMutationSucceed(matchedToolName, output)) {
      invalidateSpaceQueries(queryClient)
    }

    // A queued turn on some other thread still drives the shared browser, but
    // only the thread on screen may throw a window over the user's work.
    const isViewedThread =
      getConversationStreamKey(sessionId, graphID) ===
      getConversationStreamKey(currentConversationSessionId())
    const detectedRemoteBrowserSession = findBrowserSessionInToolResult(output)
    if (isViewedThread && detectedRemoteBrowserSession) {
      autoOpenBrowser(detectedRemoteBrowserSession)
    }
  }

  const applyRemoteImage = (
    sessionId: string,
    id: string,
    content: string,
    title: string,
    metadata: Record<string, unknown> = {},
    graphID = activeConversationGraphID(),
    identity?: RemoteStreamIdentity
  ) => {
    if (!id || !content) return
    mutateStream(
      sessionId,
      (state) => {
        if (!state.pendingMessageId) return
        const existing = state.output.find(
          (part) =>
            part.type === "tool_result_image" &&
            part.toolCallResponse?.id === id
        )
        const response = {
          id,
          output: JSON.stringify(
            mergeImageResultMetadata(
              existing?.toolCallResponse?.output,
              title || "Image",
              metadata
            )
          ),
        }
        if (existing) {
          if (
            !isFinalImageResultContent(existing.content) ||
            !content.startsWith("data:")
          ) {
            existing.content = content
            existing.toolCallResponse = response
          }
        } else {
          state.output.push({
            type: "tool_result_image",
            content,
            toolCallResponse: response,
          })
        }
      },
      graphID,
      identity
    )
  }

  const setRemoteImagePartial = (
    sessionId: string,
    data: unknown,
    graphID = activeConversationGraphID(),
    identity?: RemoteStreamIdentity
  ) => {
    const record = remoteEventRecord(data)
    const id = typeof record?.id === "string" ? record.id : ""
    const b64 = typeof record?.b64 === "string" ? record.b64 : ""
    if (b64)
      applyRemoteImage(
        sessionId,
        id,
        `data:image/png;base64,${b64}`,
        "Image",
        {},
        graphID,
        identity
      )
  }

  const setRemoteImageCompleted = (
    sessionId: string,
    data: unknown,
    graphID = activeConversationGraphID(),
    identity?: RemoteStreamIdentity
  ) => {
    const record = remoteEventRecord(data)
    const id = typeof record?.id === "string" ? record.id : ""
    const url = typeof record?.url === "string" ? record.url : ""
    const title =
      typeof record?.alt === "string"
        ? record.alt
        : typeof record?.title === "string"
          ? record.title
          : "Image"
    applyRemoteImage(sessionId, id, url, title, {}, graphID, identity)
  }

  const presentRemoteArtifact = (
    sessionId: string,
    data: unknown,
    graphID = activeConversationGraphID(),
    identity?: RemoteStreamIdentity
  ) => {
    const record = remoteEventRecord(data)
    const artifact = remoteEventRecord(record?.artifact)
    const id =
      typeof record?.toolCallID === "string"
        ? record.toolCallID
        : typeof record?.toolCallId === "string"
          ? record.toolCallId
          : ""
    const previewURL =
      typeof record?.previewURL === "string"
        ? record.previewURL
        : typeof artifact?.previewURL === "string"
          ? artifact.previewURL
          : ""
    const title = typeof artifact?.title === "string" ? artifact.title : "Image"
    if (!id || !previewURL) return
    applyRemoteImage(
      sessionId,
      id,
      previewURL,
      title,
      {
        displayed: true,
        presented: record?.presented ?? true,
        // A PDF thumbnail uses the image transport, but is not a generated image.
        pdfPreview:
          artifact?.contentType === "application/pdf" ||
          artifact?.fileType === "pdf" ||
          /\.pdf$/i.test(title),
        artifactId: artifact?.id,
        agentId: artifact?.agentId,
        fileURL: artifact?.fileURL,
        artifactURI: record?.uri,
        markdownLink: record?.markdownLink,
        instruction: record?.message,
      },
      graphID,
      identity
    )
  }

  const setRemoteTokenUsage = (
    sessionId: string,
    usage: TokenUsage,
    graphID = activeConversationGraphID(),
    identity?: RemoteStreamIdentity
  ) => {
    const content = JSON.stringify(usage)
    mutateStream(
      sessionId,
      (state) => {
        if (!state.pendingMessageId) return
        const existing = state.output.find(
          (part) => part.type === "token_usage"
        )
        if (existing) {
          existing.content = content
        } else {
          state.output.push({ type: "token_usage", content })
        }
      },
      graphID,
      identity
    )
  }

  const setRemotePairID = (
    sessionId: string,
    pairID: string,
    graphID = activeConversationGraphID(),
    identity?: RemoteStreamIdentity
  ) => {
    if (!pairID) return
    const storedTurn = storedRouterCommandTurn(sessionId, graphID, identity)
    if (storedTurn) discardCommandMessage(sessionId, graphID, storedTurn)
    const key = getConversationStreamKey(sessionId, graphID)
    const slot = streamingStore.bySession[key]
    if (!remoteStreamMatches(slot, identity)) {
      const retired = findRetiredRemoteStream(identity)
      if (retired) {
        retired.pairID = pairID
        rememberNewerRemoteRow(
          retired.sessionID,
          retired.graphID,
          retired.pendingID,
          pairID
        )
        setPendingCommandRevision((revision) => revision + 1)
        if (retired.queueTurnID)
          discardCommandMessage(
            retired.sessionID,
            retired.graphID,
            retired.queueTurnID
          )
      }
      return
    }
    mutateStream(
      sessionId,
      (state) => {
        state.finalizedPairID = pairID
      },
      graphID,
      identity
    )
    if (slot?.pendingMessageId)
      rememberNewerRemoteRow(
        getConversationSessionId(sessionId),
        graphID,
        slot.pendingMessageId,
        pairID
      )
    if (slot?.queueTurnID)
      discardCommandMessage(sessionId, graphID, slot.queueTurnID)
  }

  const finishRetiredRemoteStream = (
    pairID: string,
    identity?: RemoteStreamIdentity,
    errorMessage = ""
  ) => {
    const retired = findRetiredRemoteStream(identity)
    if (!retired) return false
    const finalizedPairID = pairID || retired.pairID
    if (finalizedPairID && retired.queueTurnID)
      discardCommandMessage(
        retired.sessionID,
        retired.graphID,
        retired.queueTurnID
      )
    const queryKey = retired.conversationKey
    if (finalizedPairID)
      rememberNewerRemoteRow(
        retired.sessionID,
        retired.graphID,
        retired.pendingID,
        finalizedPairID
      )
    const insertion = retiredInsertion(retired)

    if (!finalizedPairID) {
      forgetRetiredRemoteStream(retired)
      if (retired.queueTurnID && errorMessage)
        finalizeCommandMessage(
          retired.sessionID,
          retired.graphID,
          `remote-${retired.queueTurnID}`,
          "",
          [{ type: "text", content: errorMessage }]
        )
      queryClient.setQueryData(
        queryKey,
        (oldData: InfiniteData<ConversationResponse> | undefined) =>
          removeMemoryFromAllPages(
            removePendingPairFromFirstPage(oldData, retired.pendingID),
            retired.queueTurnID ? `remote-${retired.queueTurnID}` : ""
          )
      )
      notifyConversationCacheMutation()
      queryClient.invalidateQueries({ queryKey })
      return true
    }

    markEarlierCommandRowsFollowedBy(
      retired.sessionID,
      retired.graphID,
      retired.pendingID,
      finalizedPairID,
      retired.snapshot.timestamp
    )
    // reconcileConfirmedPair renames the row in this flush.
    rememberMessageRenderKey(finalizedPairID, retired.pendingID)
    const receipt = { ...retired, pairID: finalizedPairID }
    const aliases = retiredPairStreams(receipt)
    const latest = latestRetiredBody(aliases)
    const choice = retiredBodyChoice(receipt, aliases)
    // A later terminal for another producer of this exact pair must retain
    // the body already selected here, even after its winning record retires.
    for (const alias of aliases) {
      alias.snapshot = { ...alias.snapshot, output: choice.output }
      alias.contentSequence = latest.contentSequence
    }
    forgetRetiredRemoteStream(retired)
    const confirmed = {
      ...(choice.canonical ?? latest.snapshot),
      id: finalizedPairID,
      output: choice.output,
    }
    const options = {
      preserveCanonical: true,
      canonicalBody: { output: choice.output },
      insertion,
    }
    finalizeCommandMessage(
      retired.sessionID,
      retired.graphID,
      retired.pendingID,
      finalizedPairID,
      choice.output
    )
    const ownerReadCanceled = cancelOwnerConversationRead(queryKey)
    // Retire every redundant synthetic alias, including those cached in the
    // other projection. Keep each view's pages and cursor under its own key.
    const redundantIDs = new Set(
      aliases
        .map((alias) => alias.pendingID)
        .filter((id) => id !== retired.pendingID)
    )
    queryClient.setQueriesData<InfiniteData<ConversationResponse>>(
      {
        queryKey: queryKey.slice(0, 4),
        predicate: (entry) =>
          entry.queryKey.length === 4 ||
          (entry.queryKey.length === 5 &&
            entry.queryKey[4] === "connector-private"),
      },
      (data) => {
        for (const id of redundantIDs) data = removeMemoryFromAllPages(data, id)
        return data
      }
    )
    queryClient.setQueryData(
      queryKey,
      (oldData: InfiniteData<ConversationResponse> | undefined) =>
        reconcileConfirmedPair(oldData, retired.pendingID, confirmed, options)
    )
    reconcileOtherConversationViews(
      queryKey,
      retired.pendingID,
      confirmed,
      options
    )
    notifyConversationCacheMutation()

    afterLayoutSettles(() => {
      queryClient.setQueryData(
        queryKey,
        (oldData: InfiniteData<ConversationResponse> | undefined) =>
          swapPendingPairId(oldData, retired.pendingID, finalizedPairID)
      )
      notifyConversationCacheMutation()
      finalizeCommandMessage(
        retired.sessionID,
        retired.graphID,
        retired.pendingID,
        finalizedPairID
      )
      queryClient.invalidateQueries({ queryKey, refetchType: "none" })
      refreshReceiptConversationViews(queryKey, ownerReadCanceled)
    })
    return true
  }

  // Move a socket-driven turn from its synthetic streaming row into the query
  // cache before clearing the live slot. This mirrors the local SSE two-phase
  // finalize: content first, then the temp-id -> durable pair-id swap after the
  // DOM settles. The message row therefore never disappears between
  // stream.done and the conversation refetch.
  const finishRemoteStream = (
    sessionId: string,
    pairID = "",
    graphID = activeConversationGraphID(),
    identity?: RemoteStreamIdentity,
    errorMessage = ""
  ) => {
    const key = getConversationStreamKey(sessionId, graphID)
    // A reconnect can replay a whole turn in one task (stream.start through
    // stream.done) with nothing in between to commit the start's slot write.
    // Commit it first, or this terminal misses the slot and the write lands
    // after it: the turn then streams forever (Stop, "Ditto is typing...").
    flush()
    // The latest frames, not the last committed ones: a pending read can hold
    // the slot's writes back from plain reads (DITTO-2041).
    const slot = latestStoreSnapshot(() => streamingStore.bySession[key])
    const errorOutput: ContentV2[] = errorMessage
      ? [{ type: "text", content: errorMessage }]
      : []
    if (!slot) {
      if (finishRetiredRemoteStream(pairID, identity, errorMessage)) return
      const storedTurn = storedRouterCommandTurn(sessionId, graphID, identity)
      if (storedTurn) {
        if (pairID) discardCommandMessage(sessionId, graphID, storedTurn)
        else
          finalizeCommandMessage(
            sessionId,
            graphID,
            `remote-${storedTurn}`,
            "",
            errorOutput
          )
      }
      invalidateConversation(sessionId, graphID)
      const pendingMessageId = identity?.turnID
        ? `remote-${identity.turnID}`
        : identity?.streamID
          ? `remote-${identity.streamID}`
          : ""
      if (pendingMessageId) {
        finalizeCommandMessage(
          sessionId,
          graphID,
          pendingMessageId,
          pairID,
          errorOutput
        )
      }
      return
    }
    // A terminal from an older turn must never clear or refetch underneath the
    // newer live turn that now owns this session slot.
    if (!remoteStreamMatches(slot, identity)) {
      finishRetiredRemoteStream(pairID, identity, errorMessage)
      return
    }

    const pendingID = slot.pendingMessageId
    const finalizedPairID = pairID || slot.finalizedPairID || ""
    const terminalOutput = errorMessage
      ? [...slot.output, ...errorOutput]
      : slot.output
    const queryKey = streamConversationKey(
      slot,
      getConversationSessionId(sessionId),
      graphID
    )

    if (pendingID && finalizedPairID) {
      rememberNewerRemoteRow(
        getConversationSessionId(sessionId),
        graphID,
        pendingID,
        finalizedPairID
      )
      if (slot.queueTurnID)
        discardCommandMessage(sessionId, graphID, slot.queueTurnID)
      markEarlierCommandRowsFollowedBy(
        sessionId,
        graphID,
        pendingID,
        finalizedPairID,
        slot.startedAt
      )
      const finalizedMessage: Memory = {
        id: pendingID,
        // The live row renders from the slot's provenance (a Router-recorded
        // turn is an inference trace, not a chat bubble); dropping it here
        // re-rendered the finished turn as a plain chat pair until the
        // refetch brought the recorded pair's sourceContext back.
        sourceContext: slot.sourceContext,
        messageOrigin: slot.messageOrigin,
        messageContext: slot.messageContext,
        respondingAgent: slot.respondingAgent,
        mentionChain: slot.mentionChain,
        input: slot.pendingInput,
        output: terminalOutput,
        timestamp: new Date(slot.startedAt),
        score: 0,
        vector_distance: 0,
        depth: 0,
        ...optimisticMessageMetadata(slot),
      }
      const ownerReadCanceled = cancelOwnerConversationRead(queryKey)
      queryClient.setQueryData(
        queryKey,
        (oldData: InfiniteData<ConversationResponse> | undefined) =>
          finalizePendingPairOutput(
            removeMemoryFromAllPages(oldData, finalizedPairID),
            pendingID,
            finalizedMessage
          )
      )
      reconcileOtherConversationViews(queryKey, pendingID, {
        ...finalizedMessage,
        id: finalizedPairID,
      })
      notifyConversationCacheMutation()
      finalizeCommandMessage(
        sessionId,
        graphID,
        pendingID,
        finalizedPairID,
        terminalOutput
      )
      clearRemoteStreamingArgs(key)
      clearSessionStream(key)

      afterLayoutSettles(() => {
        queryClient.setQueryData(
          queryKey,
          (oldData: InfiniteData<ConversationResponse> | undefined) =>
            swapPendingPairId(oldData, pendingID, finalizedPairID)
        )
        notifyConversationCacheMutation()
        queryClient.invalidateQueries({ queryKey, refetchType: "none" })
        refreshReceiptConversationViews(queryKey, ownerReadCanceled)
      })
      return
    }

    // A turn this device did not send (another device's, a queued turn's)
    // is drawn from the stream slot alone. Ending without a pair, it would
    // vanish with the slot and come back a moment later as its durable failed
    // row under the same key: a remount, with the streamed text gone in
    // between. Keep it as a command row, as this device's own turns are, until
    // that failed row takes it over (buildChatTimeline) or it is dismissed.
    if (pendingID?.startsWith("remote-") && !slot.queueTurnID && errorMessage) {
      const scope = pendingCommandScopeKey(
        user()?.uid ?? "",
        graphID,
        getConversationSessionId(sessionId)
      )
      const rows = pendingCommandMessages.get(scope) ?? []
      if (!rows.some((row) => row.id === pendingID)) {
        pendingCommandMessages.set(scope, [
          {
            id: pendingID,
            sourceContext: slot.sourceContext,
            messageOrigin: slot.messageOrigin,
            messageContext: slot.messageContext,
            respondingAgent: slot.respondingAgent,
            mentionChain: slot.mentionChain,
            input: slot.pendingInput,
            output: [],
            timestamp: new Date(slot.startedAt),
            score: 0,
            vector_distance: 0,
            depth: 0,
            ...optimisticMessageMetadata(slot),
          },
          ...rows,
        ])
        setPendingCommandRevision((revision) => revision + 1)
      }
    }
    clearRemoteStreamingArgs(key)
    clearSessionStream(key)
    if (pendingID) {
      finalizeCommandMessage(
        sessionId,
        graphID,
        slot.queueTurnID ? `remote-${slot.queueTurnID}` : pendingID,
        "",
        terminalOutput
      )
      if (slot.queueTurnID) {
        // The bridge now owns the restored input and failure reply. Remove the
        // stale cache-only bubble so it cannot mask that updated local row.
        queryClient.setQueryData(
          queryKey,
          (oldData: InfiniteData<ConversationResponse> | undefined) =>
            removeMemoryFromAllPages(oldData, `remote-${slot.queueTurnID}`)
        )
        notifyConversationCacheMutation()
      }
    }
    invalidateConversation(sessionId, graphID)
  }

  // Recover a queued turn from the durable lifecycle event when stream.done is
  // delayed or lost. If pair.created already supplied the exact ID, finalize
  // atomically from the buffered stream. Otherwise preserve the synthetic row
  // until a post-completion REST hydration succeeds; a failed refetch leaves it
  // in place and reconnect/focus can try again.
  const confirmRemoteStreamCompletion = (
    sessionId: string,
    graphID = activeConversationGraphID(),
    identity?: RemoteStreamIdentity
  ) => {
    // A terminal without a turn identity cannot prove which slot it belongs
    // to. Never let an old/legacy frame clear the newer turn now occupying the
    // same thread.
    if (!identity?.streamID && !identity?.turnID) return

    clearRunningCommandTurn(sessionId, graphID, identity.turnID)

    // Same one-task replay as finishRemoteStream: commit the start's slot
    // write before matching against it.
    flush()
    const key = getConversationStreamKey(sessionId, graphID)
    // One latest snapshot for the match, identity and pair ID: a pending read
    // can hold the slot's writes back from plain reads (DITTO-2041).
    const slot = latestStoreSnapshot(() => streamingStore.bySession[key])
    const queryKey = streamConversationKey(
      slot,
      getConversationSessionId(sessionId),
      graphID
    )
    // A Router turn answering this queue row streams under its own ids.
    const answersQueueRow =
      !!identity.turnID &&
      !!slot?.queueTurnID &&
      slot.queueTurnID === identity.turnID
    if (!answersQueueRow && !remoteStreamMatches(slot, identity)) {
      return
    }
    const slotIdentity: RemoteStreamIdentity = answersQueueRow
      ? { streamID: slot.remoteStreamID, turnID: slot.remoteTurnID }
      : identity

    if (slot.finalizedPairID) {
      finishRemoteStream(sessionId, slot.finalizedPairID, graphID, slotIdentity)
      return
    }

    const pendingMessageID = slot.pendingMessageId
    const recoveryID = ++durableCompletionRecoverySequence
    setStreamingStore((state) => {
      Object.assign(state.bySession[key], {
        durableCompletionReadSequence: conversationReadSequence,
        durableCompletionStartedViews: {},
        durableCompletionHydratedViews: [],
        durableCompletionRecoveryID: recoveryID,
      })
    })

    const uid = user()?.uid
    if (!uid) return
    void (async () => {
      try {
        // A pre-completion read in either projection must not be admitted as
        // recovery. Abort both before starting the explicit owner head read;
        // inactive/background threads need that explicit fetch too.
        await queryClient.cancelQueries({
          queryKey: queryKey.slice(0, 4),
          predicate: (entry) =>
            entry.queryKey.length === 4 ||
            (entry.queryKey.length === 5 &&
              entry.queryKey[4] === "connector-private"),
        })
        await queryClient.invalidateQueries({
          queryKey,
          exact: true,
          refetchType: "none",
        })
        await queryClient.fetchInfiniteQuery({
          queryKey,
          queryFn: ({ pageParam, signal }) =>
            fetchConversationPage(
              uid,
              graphID,
              getConversationSessionId(sessionId),
              pageParam,
              signal,
              queryKey[4] === "connector-private"
            ),
          initialPageParam: "" as ConversationPageParam,
          getNextPageParam: (
            lastPage: ConversationResponse,
            pages: ConversationResponse[]
          ) =>
            nextConversationPageParam(
              lastPage,
              pages,
              queryClient.getQueryData(queryKey)
            ),
        })
        retireDurablyHydratedStream(key, pendingMessageID, recoveryID, true)
      } catch (error) {
        // Keep the recovery placeholder for a later focus/reconnect or for
        // when the user opens this thread. It no longer counts as streaming,
        // so it cannot pin the sidebar or force unrelated sends into Queue.
        console.warn(
          "Failed to hydrate a durably completed chat turn; will retry later",
          error
        )
      }
    })()
  }

  // With no stream association or saved-pair identity, completion alone cannot
  // prove which recorded row answers an optimistic bubble. Preserve that bubble
  // rather than drop user input after a possibly stale or empty REST response.

  // A queue row that ended without its turn ever streaming (a Ditto Code
  // follow-up stopped or failed while its continuation job was starting)
  // gets no stream terminal, so the placeholder the send opened for it would
  // stay live. Settle it like a stopped stream; a started stream ends on its
  // own terminal frame instead.
  //
  // `canceled`: the row was stopped before it ran. Nothing was recorded for
  // it — a turn that never started has no pair, so a reload shows no trace of
  // it — and its optimistic bubble, still unanswered, is dropped with the
  // placeholder rather than left as a row that only this tab shows. A bubble
  // that holds an answer (a "Stopped" reply, streamed text) is kept.
  const settleUnstartedRemoteStream = (
    sessionId: string,
    graphID = activeConversationGraphID(),
    turnID?: string,
    options: { canceled?: boolean; canceledQueueRow?: boolean } = {}
  ) => {
    if (!turnID) return
    clearRunningCommandTurn(sessionId, graphID, turnID)
    // Commit any same-task stream.start/placeholder write before matching so a
    // one-task reconnect burst cannot miss and latch the streaming slot.
    flush()
    const key = getConversationStreamKey(sessionId, graphID)
    const slot = latestStoreSnapshot(() => streamingStore.bySession[key])
    const clearedPlaceholder =
      slot?.pendingMessageId?.startsWith("remote-") &&
      !slot.remoteStreamID &&
      slot.remoteTurnID === turnID
    if (clearedPlaceholder) {
      clearRemoteStream(sessionId, graphID, { turnID })
    }
    const pendingMessageId = `remote-${turnID}`
    const bubble = pendingCommandMessages
      .get(
        pendingCommandScopeKey(
          user()?.uid ?? "",
          graphID,
          getConversationSessionId(sessionId)
        )
      )
      ?.find((message) => message.id === pendingMessageId)
    if (!options.canceled && !(options.canceledQueueRow && bubble?.isCodeTask))
      return
    if (!bubble || (bubble.output?.length ?? 0) > 0) return
    // This input has already reached a Router stream. A late queue settle may
    // follow loss of that transient slot, but cannot prove the input was saved.
    if (bubble.answeringStreamID || bubble.answeringTurnID) return
    const live = clearedPlaceholder
      ? undefined
      : latestStoreSnapshot(() => streamingStore.bySession[key])
    // A stream that took this bubble over is still answering it.
    if (
      live?.pendingMessageId === pendingMessageId ||
      live?.queueTurnID === turnID
    )
      return
    discardCommandMessage(sessionId, graphID, turnID)
  }

  // Drop a matching session stream without finalizing (explicit stop or a
  // resume miss). Identity is optional for deliberate user-driven cleanup.
  const clearRemoteStream = (
    sessionId: string,
    graphID = activeConversationGraphID(),
    identity?: RemoteStreamIdentity
  ) => {
    // Commit any same-task stream.start write before matching so a one-task
    // stream.start + resume.miss replay cannot miss and latch the slot.
    flush()
    const key = getConversationStreamKey(sessionId, graphID)
    const slot = latestStoreSnapshot(() => streamingStore.bySession[key])
    if (!remoteStreamMatches(slot, identity)) {
      const retired = identity ? findRetiredRemoteStream(identity) : undefined
      if (!retired) return
      if (retired.pairID) {
        finishRetiredRemoteStream(retired.pairID, identity)
        return
      }
      forgetRetiredRemoteStream(retired)
      finalizeCommandMessage(
        retired.sessionID,
        retired.graphID,
        retired.pendingID,
        "",
        retired.snapshot.output
      )
      queryClient.setQueryData(
        retired.conversationKey,
        (oldData: InfiniteData<ConversationResponse> | undefined) =>
          removeMemoryFromAllPages(oldData, retired.pendingID)
      )
      notifyConversationCacheMutation()
      return
    }
    const pendingMessageId = slot?.pendingMessageId ?? ""
    const output = slot?.output
    clearRemoteStreamingArgs(key)
    clearSessionStream(key)
    finalizeCommandMessage(sessionId, graphID, pendingMessageId, "", output)
  }

  // Use accessor functions for query properties to maintain SolidJS reactivity.
  // Getters lose reactivity when destructured; accessors are safe in all contexts.
  const value = {
    setConnectorPrivateHistory,
    resolveConversationFeedKey,
    messages,
    streamingAssistant,
    hasActivePendingMessage,
    isLoading: () =>
      !isOptimisticAgentId(currentConversationSessionId()) &&
      query.isPending &&
      !hasActivePendingMessage(),
    isPlaceholderData: () => query.isPlaceholderData,
    hasCachedFeed: () =>
      queryClient.getQueryData(
        conversationKeys.list(
          user()?.uid ?? "",
          activeConversationGraphID(),
          currentConversationSessionId()
        )
      ) !== undefined,
    isError: () => query.isError,
    isFetching: isFetchingFeed,
    isCatchingUp,
    isFetchingNextPage: isFetchingOlderPage,
    hasNextPage: () => {
      // Has unrevealed cached pages OR has more on server
      if (query.isPending) return false
      return visiblePageCount() < cachedPageCount() || query.hasNextPage
    },
    hasUnrevealedPages: () => {
      // More cached pages than currently visible
      if (query.isPending) return false
      return visiblePageCount() < cachedPageCount()
    },
    fetchNextPage: async () => {
      await loadMore()
    },
    fetchNextPageIfIdle: loadMoreIfIdle,
    cancelOlderPageFetch,
    releaseScrolledHistory,
    releaseBlocked: () =>
      hasActivePendingMessage() || query.fetchStatus !== "idle",
    refetch: query.refetch,
    setRollbackData,
    addOptimisticMessage,
    addCommandMessage,
    addSendingCommandMessage,
    discardSendingCommandMessage,
    adoptSendingCommandMessage,
    updateOptimisticResponse,
    addPendingModerationResponse,
    approvePendingModerationResponse,
    revealPendingModerationResponse,
    flagOptimisticInputForAndroidModeration,
    finalizeOptimisticMessage,
    rollbackOptimisticMessage,
    interruptOptimisticMessage,
    removeInterruptedMessage,
    setImagePartial,
    setImageCompleted,
    addToolCalls,
    addToolCallProgress,
    addToolCallCompleted,
    addToolResult,
    addReasoningContent,
    setReasoningComplete,
    addSeedMemories,
    setTokenUsage,
    cancelPrompt,
    isSessionStreaming,
    isAnySessionStreaming,
    streamingSessionIds,
    isLocalEcho,
    completeOptimisticMessageWithoutPair,
    markCommandMessageRunning,
    startRemoteStream,
    appendRemoteStream,
    addRemoteUserMessage,
    releaseJoinedMessage,
    appendRemoteReasoning,
    addRemoteSeedMemories,
    setRemoteAutoDecision,
    setAutoDecision,
    flagRemoteInputForAndroidModeration,
    setRemoteTokenUsage,
    completeRemoteReasoning,
    addRemoteToolCallProgress,
    addRemoteToolCallCompleted,
    addRemoteToolResult,
    setRemoteImagePartial,
    setRemoteImageCompleted,
    presentRemoteArtifact,
    setRemotePairID,
    restartCommandMessage,
    adoptQueuedTurnPair,
    discardCommandMessage,
    finishRemoteStream,
    confirmRemoteStreamCompletion,
    settleUnstartedRemoteStream,
    clearRemoteStream,
    invalidateConversation,
    invalidateAllConversations,
  }

  return (
    <ConversationContext value={value}>{props.children}</ConversationContext>
  )
}

export function useOptionalConversationHistory() {
  return useContext(ConversationContext)
}

export function useConversationHistory() {
  const context = useContext(ConversationContext)
  if (!context) {
    throw new Error(
      "useConversationHistory must be used within a ConversationProvider"
    )
  }
  return context
}

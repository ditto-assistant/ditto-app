/**
 * App-session owner of the realtime chat socket (src/api/chatSocket.ts).
 *
 * Responsibilities:
 * - ONE ChatSocketClient per authenticated app session (created on login,
 *   closed on logout / uid swap). Reconnect/backoff/resume live inside the
 *   client (modeled on the LiveModeContext reconnect precedent) — this layer
 *   only wires lifecycle, topics, and cache invalidation.
 * - Keeps the topic set aligned with the app's focus: always the user's own
 *   topic, plus the ACTIVE thread's topic derived from the active graph's
 *   kg namespace owner + active thread id.
 * - Bridges server events to solid-query via three tiers (mapping logic is pure
 *   in src/lib/chatSocketBridge.ts): (1) queue snapshots WRITE the per-agent
 *   ["chatQueue", agentID] cache, wrapped in chat-scroll capture/restore; (2)
 *   stream frames drive a per-thread PLAN — suppress echoes of this device's own
 *   in-flight turn, render a remote stream's tokens LIVE on the thread the user
 *   is viewing (per-session streaming slot), rehydrate a remote stream's feed on
 *   its terminal frame; (3) everything else falls back to INVALIDATION (the safe
 *   refresh primitive for the scroll-anchored feed), suppressed while this
 *   device has its own optimistic pending pair in flight.
 *
 * In simulator builds createChatSocketClient returns the no-network stub, and
 * the ws-session endpoint is mocked in src/simulator/mockFetchDittoAPI.ts, so
 * mounting this provider in SimulatorEntry is inert.
 */

import {
  type InfiniteData,
  type QueryClient,
  type QueryKey,
  useQueryClient,
} from "@tanstack/solid-query"
import {
  type Accessor,
  createContext,
  createEffect,
  createSignal,
  onCleanup,
  useContext,
} from "solid-js"
import { sharedAgentNoteWasShown } from "@/lib/sharedAgentNote"
import { toast } from "@/lib/toast"
import { applyChatCardRealtimeEvent } from "@/lib/chatCardState"
import {
  applyGroupChatRealtimeEvent,
  clearGroupChatStreams,
  GROUP_CHAT_MESSAGES_QUERY_KEY,
  GROUP_CHAT_QUERY_KEY,
  GROUP_CHATS_QUERY_KEY,
} from "@/lib/groupChatState"
import {
  type ChatSocketClient,
  type ChatSocketEvent,
  type ChatSocketStatus,
  createChatSocketClient,
  parseThreadTopic,
  publishChatSocketCapabilities,
  publishChatSocketConnected,
  publishConnectorProjectionUpdated,
  userTopic,
} from "@/api/chatSocket"
import type { ChatSidebarList } from "@/api/chatSidebar"
import type { ConnectorMessagesPage } from "@/api/connectors"
import type { Session } from "@/api/sessions"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import {
  ACCOUNT_MERGE_REQUESTS_KEY,
  invalidateAfterAccountMerge,
  isPostMoveMergeState,
} from "@/hooks/useAccountMerge"
import { COMPUTERS_QUERY_KEY } from "@/hooks/useComputers"
import { msg, type TranslateFn, useT } from "@/i18n"
import {
  errorPrimaryAction,
  fileErrorNotification,
  isOutOfCreditsErrorCode,
  isProviderKeyFundsErrorCode,
  notifyError,
  sendErrorFeedback,
  toUserFacingError,
} from "@/lib/errors"
import {
  requestSettings,
  requestThread,
  setMainSurface,
} from "@/hooks/useHomeScreen"
import { setActiveGraphAlias } from "@/hooks/activeGraphParam"
import { runAfterSurfaceLeave } from "@/lib/surfaceLeaveGuard"
import { openProviderKeys } from "@/lib/providerKeys"
import { toggleNotificationsPopover } from "@/components/notifications/notificationList"
import { FLAG_COMPOSER_SINGLE_SEND_GUARD } from "@/api/features"
import { useAuth } from "@/hooks/useAuth"
import { useConversationHistory } from "@/hooks/useConversationHistory"
import { useCachedFeature } from "@/hooks/useFeatures"
import { handleNotificationEvent } from "@/hooks/useNotifications"
import { useThreads } from "@/hooks/useThreads"
import {
  activeThreadChatTopic,
  activeThreadChatTopicForGraph,
  chatEventInvalidations,
  chatQueueKey,
  type ChatQueueState,
  connectorEventInvalidations,
  connectorMessageEventUpdates,
  connectorTypingEventNotices,
  createQueryInvalidationQueue,
  eventGraphID,
  finalizedEventScope,
  invalidateConnectorQuery,
  isPairFinalizedEvent,
  isTerminalQueueMessage,
  joinedTurnIDOf,
  MAIN_SESSION_ID,
  planQueueMessage,
  planQueueSnapshot,
  planStreamEvent,
  queueSnapshotCompletedPairs,
  type QueueSnapshotPatch,
  SESSIONS_HEAD_REFRESH,
  streamSessionIDForEvent,
  workflowSuggestionFromChatEvent,
} from "@/lib/chatSocketBridge"
import {
  refreshAgentDirectoryAfterDeletes,
  refreshAgentDirectoryHeads,
  refreshSessionsKeepingDirectoryPages,
} from "@/hooks/useChatAgentDirectory"
import { applyWorkflowSuggestion } from "@/lib/workflowSuggestions"
import { mergeConnectorMessagePages } from "@/lib/connectorChat"
import { reconcileConnectorReactionMessage } from "@/lib/connectorReactionReconciliation"
import { recordConnectorTyping } from "@/lib/connectorTyping"
import { shouldToastFailedMessage } from "@/lib/chatTimeline"
import { isOptimisticAgentId } from "@/lib/optimisticAgentCreation"
import { wasTurnStopRequested } from "@/lib/stopRequestedTurns"
import { wasUnreadableThreadReported } from "@/lib/chat/unreadableThreads"
import {
  failedAgainAfterRetry,
  isTurnStillFailed,
  retryFailedTurn,
} from "@/lib/retryFailedTurn"
import { isWorkflowRunWake, workflowRunWakeError } from "@/lib/workflowRunWake"
import { announceStrongestModel } from "@/lib/strongestModelNotice"
import { applyChatEmoteEvent } from "@/lib/chatEmote"
import {
  applyChatProgressEvent,
  beginChatProgressTurn,
  clearChatProgress,
  pauseChatProgressForContent,
} from "@/lib/chatProgress"
import { recordBackgroundTaskStatus } from "@/lib/backgroundTaskStatus"
import { activeCodeThreadId, codeThreadJobId } from "@/lib/codeThreads"
import type { JSX } from "@solidjs/web"

interface ChatSocketContextValue {
  /** Live connection status (idle when signed out). */
  status: Accessor<ChatSocketStatus>
  /** The session's socket client, or null when signed out. */
  client: Accessor<ChatSocketClient | null>
  /** Reactive capability check negotiated by the ticket/ready handshake. */
  supports: (capability: string) => boolean
}

const ChatSocketContext = createContext<ChatSocketContextValue | null>(null)

const recentSessionsKey = (kgID: string, uid: string) =>
  ["sessions", kgID, uid, "recent", ""] as const
const pinnedSessionsKey = (kgID: string, uid: string) =>
  ["sessions", kgID, uid, "pinned", ""] as const
const unreadSessionsKey = (kgID: string, uid: string) =>
  ["sessions", kgID, uid, "unread", ""] as const
const countsKey = (kgID: string, uid: string) =>
  ["sessions", kgID, uid, "counts", ""] as const
const selectedSessionKey = (kgID: string, uid: string, id: string) =>
  ["sessions", kgID, uid, "selected", id] as const

/**
 * How long a refused chat topic waits for the selected-chat lookup to report
 * the same chat before it gets its own notice. The two requests leave within
 * milliseconds of each other, but either can answer first.
 */
export const THREAD_REFUSAL_GRACE_MS = 3_000

/** A refused subscription to one chat's topic. */
export function isThreadTopicRefusal(event: ChatSocketEvent): boolean {
  return (
    event.code === "topic_forbidden" && !!parseThreadTopic(event.topic ?? "")
  )
}

/**
 * Whether an `error` frame deserves its own "chat connection" notice.
 *
 * A refused subscription to a chat's topic means that chat can't be read. When
 * it is the chat a link opened, useThreads already says "Couldn't open that
 * chat" and moves to Main; a second, generic "Something went wrong with the
 * chat connection" for the same link only adds noise (DITTO-3828). So a
 * refusal is quiet only for a chat that notice was filed for. Refusals for
 * other subscriptions, such as a group chat whose access was revoked, and
 * every other error still surface.
 */
export function shouldSurfaceChatSocketError(
  event: ChatSocketEvent,
  wasReported: (threadID: string) => boolean = wasUnreadableThreadReported
): boolean {
  if (event.code !== "topic_forbidden") return true
  const thread = parseThreadTopic(event.topic ?? "")
  return !thread || !wasReported(thread.threadID)
}

export function useOptionalChatSocket(): ChatSocketContextValue | null {
  return useContext(ChatSocketContext)
}

export function useChatSocket(): ChatSocketContextValue {
  const context = useContext(ChatSocketContext)
  if (!context) {
    throw new Error("useChatSocket must be used within a ChatSocketProvider")
  }
  return context
}

interface ChatSocketProviderProps {
  children: JSX.Element
}

/**
 * Surface a live durable message failure (toast + notification drawer) and
 * deduplicate user/thread-topic deliveries and history replays per failure
 * attempt (`messageID`, `failedAt`, `revision`).
 *
 * Keying by failure attempt rather than clearing state on `queued`/`running`
 * ensures replayed progress frames can never re-arm an already-surfaced
 * failure while a genuinely new retry attempt (new `failedAt`/`revision`)
 * still surfaces a fresh toast if it fails again.
 */
export function surfaceFailedMessageEvent(
  event: ChatSocketEvent,
  uid: string,
  failedMessageToasts: Set<string>,
  t: TranslateFn,
  retryTurn?: (event: ChatSocketEvent) => Promise<void | false>
): void {
  if (!shouldToastFailedMessage(event, uid)) return
  const messageID = event.messageID || event.id || event.clientMessageID
  if (!messageID) return
  const dedupKey = `${messageID}:${event.failedAt ?? ""}:${event.revision ?? 0}`
  if (failedMessageToasts.has(dedupKey)) return
  failedMessageToasts.add(dedupKey)
  // Ditto's own turn about a workflow run: the person sent nothing, so there is
  // no message to call unsent or to try again.
  const workflowWake = isWorkflowRunWake(event)
  const cause = toUserFacingError(
    {
      code: event.code ?? "generation_failed",
      ref: event.ref,
      spendLimitCompanyId: event.spendLimitCompanyId,
    },
    t
  )
  const failure = workflowWake
    ? workflowRunWakeError(cause, event.code, t)
    : cause
  const title = workflowWake ? failure.title : t(msg("Message not sent"))
  const openBilling = () => {
    toggleNotificationsPopover(false)
    requestSettings("usage")
  }
  const openKeys = () => {
    toggleNotificationsPopover(false)
    openProviderKeys(undefined, { allowDuringSetup: true })
  }
  if (isOutOfCreditsErrorCode(event.code)) {
    const addCreditsLabel = t(msg("Add credits"))
    const connectKeyLabel = t(msg("Connect API key"))
    toast.error(title, {
      description: failure.message,
      duration: 10_000,
      retention: "transient",
      action: { label: addCreditsLabel, onClick: openBilling },
      cancel: { label: connectKeyLabel, onClick: openKeys },
    })
    fileErrorNotification(
      { ...failure, title },
      {
        where: "Chat",
        actions: [
          { id: "add_credits", label: addCreditsLabel, role: "primary" },
          {
            id: "connect_api_key",
            label: connectKeyLabel,
            role: "secondary",
          },
        ],
        runtime: {
          actions: {
            add_credits: openBilling,
            connect_api_key: openKeys,
          },
        },
      }
    )
    return
  }
  if (
    isProviderKeyFundsErrorCode(event.code) ||
    event.code === "provider_authentication_failed"
  ) {
    const manageKeysLabel = t(msg("Manage API keys"))
    toast.error(title, {
      description: failure.message,
      duration: 10_000,
      retention: "transient",
      action: { label: manageKeysLabel, onClick: openKeys },
    })
    fileErrorNotification(
      { ...failure, title },
      {
        where: "Chat",
        actions: [
          { id: "manage_keys", label: manageKeysLabel, role: "primary" },
        ],
        runtime: {
          actions: {
            manage_keys: openKeys,
          },
        },
      }
    )
    return
  }
  // The copy says to try again, so the notice has to offer it: the person may
  // be in another chat, away from the failed card and its Retry button.
  // A failure with its own fix (a plan, a key) keeps that fix below.
  const retryIsTheFix =
    !failure.action || failure.action === "retry" || failure.action === "wait"
  if (
    !workflowWake &&
    retryTurn &&
    event.retryable &&
    failure.retryable &&
    retryIsTheFix
  ) {
    const retryLabel = t(msg("Try again"))
    const feedbackLabel = t(msg("Send feedback"))
    const failedAt = new Date(event.failedAt ?? "")
    const retry = () => retryTurn(event)
    const sendFeedback = () => {
      toggleNotificationsPopover(false)
      sendErrorFeedback(failure, t, "Chat", failedAt)
    }
    const notice = failedAgainAfterRetry(event)
      ? {
          ...failure,
          message: t(
            msg(
              "It failed again, so this may not be temporary. Try a different model, or send feedback. Your message is saved."
            )
          ),
        }
      : failure
    // One entry, no separate toast: filing it already shows it. A second notice
    // would still offer "Try again" after the first one was used.
    fileErrorNotification(notice, {
      where: "Chat",
      occurrence: dedupKey,
      actions: [
        { id: "retry", label: retryLabel, role: "primary" },
        ...(notice.reportable
          ? [
              {
                id: "send_feedback",
                label: feedbackLabel,
                role: "secondary" as const,
              },
            ]
          : []),
      ],
      runtime: { actions: { retry, send_feedback: sendFeedback } },
    })
    return
  }
  const primary = !retryIsTheFix
    ? errorPrimaryAction(failure, t, { where: "Chat" })
    : undefined
  toast.error(title, {
    description: failure.message,
    duration: 10_000,
    retention: "transient",
    ...(primary ? { action: primary } : {}),
  })
  // The toast is brief; the drawer keeps it, with its reference.
  fileErrorNotification({ ...failure, title }, { where: "Chat" })
}

/**
 * Apply connector projection frames before the generic chat-event routing.
 *
 * Connector reaction/edit/delete events may be refresh-only (the durable row
 * is already committed) or may carry canonical message rows. Keeping this
 * path in one callable unit prevents an early connector-event return from
 * bypassing both cache writes and REST recovery invalidations.
 */
export function applyConnectorRealtimeEvent(
  event: ChatSocketEvent,
  uid: string,
  queryClient: Pick<
    QueryClient,
    "getQueryData" | "getQueryState" | "setQueryData"
  >,
  invalidations: Pick<
    ReturnType<typeof createQueryInvalidationQueue>,
    "enqueue"
  >
): boolean {
  recordConnectorTyping(connectorTypingEventNotices(event, uid))

  const pushedConnectorMessages = connectorMessageEventUpdates(event, uid)
  const pendingMessageKeys: QueryKey[] = []
  const messagesBySession = new Map<
    string,
    (typeof pushedConnectorMessages)[number]["message"][]
  >()
  for (const { sessionID, message } of pushedConnectorMessages) {
    const messages = messagesBySession.get(sessionID) ?? []
    messages.push(message)
    messagesBySession.set(sessionID, messages)
  }
  for (const [sessionID, messages] of messagesBySession) {
    const key = ["connector-messages", uid, sessionID] as const
    const cached =
      queryClient.getQueryData<InfiniteData<ConnectorMessagesPage>>(key)
    if (cached) {
      queryClient.setQueryData<InfiniteData<ConnectorMessagesPage>>(
        key,
        (current) =>
          current
            ? mergeConnectorMessagePages(
                current,
                messages.flatMap((message) => {
                  const reconciled = reconcileConnectorReactionMessage(
                    { uid, sessionID, messageID: message.messageId },
                    message,
                    "socket"
                  )
                  return reconciled ? [reconciled] : []
                })
              )
            : current
      )
    }
    // A response already in flight could overwrite this write (or could have
    // started before an empty cache existed). Refresh once after it settles so
    // that race cannot drop a pushed row.
    if (queryClient.getQueryState(key)?.fetchStatus === "fetching") {
      pendingMessageKeys.push(key)
    }
  }
  invalidations.enqueue([
    ...connectorEventInvalidations(event, uid),
    ...pendingMessageKeys,
  ])

  if (
    event.type !== "connector.messages.updated" &&
    event.type !== "connector.threads.updated" &&
    event.type !== "connector.connection.updated"
  ) {
    return false
  }
  if (event.topic !== userTopic(uid)) return false
  publishConnectorProjectionUpdated()
  return true
}

/**
 * Apply account-merge realtime frames on the user's own topic (DITTO-3163).
 * Pending requests, approvals, stage advances, cancellations and failures
 * refresh the active Merge requests query immediately without a manual reload;
 * once data has moved (stage === "data_moved") or the merge completes, all
 * target-account caches (Spaces, memories, files, credits) invalidate too.
 */
export function applyAccountMergeRealtimeEvent(
  event: ChatSocketEvent,
  uid: string,
  queryClient: Pick<QueryClient, "invalidateQueries">
): boolean {
  if (event.type !== "account_merge.updated") return false
  if (event.topic !== userTopic(uid)) return false
  const payload =
    event.data && typeof event.data === "object" && !Array.isArray(event.data)
      ? (event.data as Record<string, unknown>)
      : undefined
  const status = typeof payload?.status === "string" ? payload.status : ""
  const stage = typeof payload?.stage === "string" ? payload.stage : ""
  if (isPostMoveMergeState(status, stage)) {
    void invalidateAfterAccountMerge(queryClient as QueryClient)
  } else {
    void queryClient.invalidateQueries({
      queryKey: [ACCOUNT_MERGE_REQUESTS_KEY],
    })
  }
  return true
}

/**
 * Refresh the unified computers list and enrolled hosts whenever a Mac's
 * presence or enrollment changes on the user's own topic (DITTO-3256).
 */
export function applyHostPresenceRealtimeEvent(
  event: ChatSocketEvent,
  uid: string,
  queryClient: Pick<QueryClient, "invalidateQueries">
): boolean {
  if (
    event.type !== "host.presence" &&
    event.type !== "host.enrollment.updated"
  ) {
    return false
  }
  if (event.topic !== userTopic(uid)) return false
  void queryClient.invalidateQueries({
    queryKey: [COMPUTERS_QUERY_KEY],
    refetchType: "active",
  })
  void queryClient.invalidateQueries({
    queryKey: ["localComputersHosts"],
    refetchType: "active",
  })
  void queryClient.invalidateQueries({
    queryKey: ["hosts"],
    refetchType: "active",
  })
  return true
}

export function ChatSocketProvider(props: ChatSocketProviderProps) {
  const t = useT()
  const auth = useAuth()
  const queryClient = useQueryClient()
  const activeGraph = useActiveGraphState()
  const activeKgID = () => activeGraph().kgID
  const { activeThreadId, refreshSelectedThreadMetadata } = useThreads()
  const conversation = useConversationHistory()
  const singleSendGuardEnabled = useCachedFeature(
    FLAG_COMPOSER_SINGLE_SEND_GUARD
  )

  const [status, setStatus] = createSignal<ChatSocketStatus>("idle")
  const [client, setClient] = createSignal<ChatSocketClient | null>(null)
  const [capabilities, setCapabilities] = createSignal<readonly string[]>([])
  const [needsReconnectCatchup, setNeedsReconnectCatchup] = createSignal(false)
  const connectorInvalidations = createQueryInvalidationQueue((queryKey) =>
    queryKey[0] === SESSIONS_HEAD_REFRESH[0]
      ? refreshSessionsKeepingDirectoryPages(queryClient)
      : invalidateConnectorQuery(queryClient, queryKey)
  )

  // Lifecycle state lives OUTSIDE signals so the create/teardown effect does
  // not track its own writes (reading client() there would re-trigger it).
  let currentClient: ChatSocketClient | null = null
  let currentUid = ""
  let currentThreadTopic = ""
  let connectorUserTopicHydrated = false
  let groupChatsHydratedOnOpen = false
  let disposeStatus: (() => void) | null = null
  let disposeEvents: (() => void) | null = null
  let disposeCapabilities: (() => void) | null = null
  const failedMessageToasts = new Set<string>()

  // Write a batch of per-agent queue patches. The column-reverse feed keeps
  // a mid-history reader's spot through the panel reflow by itself.
  function applyQueuePatches(uid: string, patches: QueueSnapshotPatch[]) {
    for (const patch of patches) {
      queryClient.setQueryData<ChatQueueState>(
        chatQueueKey(uid, patch.graphID, patch.agentID),
        (old) => patch.apply(old)
      )
    }
  }

  // Trailing-coalesced invalidation of the sessions LIST. A completing queued
  // turn bumps its thread's updatedAt (reorders the list), but a burst of
  // terminals — N queued turns finishing back-to-back — would otherwise fire one
  // sessions refetch per terminal (the refetch storm the user saw, which also
  // churned the app shell into a remount loop). Collapse a burst into a single
  // per-graph invalidation ~1.5s after the FIRST terminal so ordering still
  // refreshes without the flood. Keyed by kg_id (prefix-matches the query's
  // ["sessions", kgID, uid] key), NOT the broad ["sessions"] prefix.
  let sessionsInvalidateTimer: ReturnType<typeof setTimeout> | null = null
  let lightweightMetadataRefreshTimer: ReturnType<typeof setTimeout> | null =
    null
  const pendingSessionsRefreshes = new Map<string, Set<string>>()
  const pendingLightweightMetadataRefreshes = new Map<string, Set<string>>()
  function scheduleSessionsInvalidation(kgID: string, uid: string) {
    const uids = pendingSessionsRefreshes.get(kgID) ?? new Set<string>()
    uids.add(uid)
    pendingSessionsRefreshes.set(kgID, uids)
    if (sessionsInvalidateTimer !== null) return
    sessionsInvalidateTimer = setTimeout(() => {
      sessionsInvalidateTimer = null
      const refreshes = [...pendingSessionsRefreshes.entries()]
      pendingSessionsRefreshes.clear()
      for (const [kg, uids] of refreshes) {
        for (const queuedUid of uids) {
          queryClient.invalidateQueries({
            queryKey: recentSessionsKey(kg, queuedUid),
          })
          queryClient.invalidateQueries({
            queryKey: pinnedSessionsKey(kg, queuedUid),
          })
          queryClient.invalidateQueries({
            queryKey: unreadSessionsKey(kg, queuedUid),
          })
          queryClient.invalidateQueries({
            queryKey: countsKey(kg, queuedUid),
          })
        }
      }
      // The agent pane's unread counts and latest messages: the agent that
      // just replied sorts to the top, so its first page is enough.
      void refreshAgentDirectoryHeads(queryClient)
    }, 1500)
  }

  function scheduleLightweightMetadataRefresh(
    kgID: string,
    uid: string,
    sessionId: string
  ) {
    const scopeKey = `${kgID}\u0000${uid}`
    const sessions =
      pendingLightweightMetadataRefreshes.get(scopeKey) ?? new Set<string>()
    if (sessionId) sessions.add(sessionId)
    pendingLightweightMetadataRefreshes.set(scopeKey, sessions)
    if (lightweightMetadataRefreshTimer !== null) return
    lightweightMetadataRefreshTimer = setTimeout(() => {
      lightweightMetadataRefreshTimer = null
      const refreshes = [...pendingLightweightMetadataRefreshes.entries()]
      pendingLightweightMetadataRefreshes.clear()
      for (const [scope, sessionIds] of refreshes) {
        const [kg, queuedUid] = scope.split("\u0000")
        if (kg === undefined || queuedUid === undefined) continue
        queryClient.invalidateQueries({
          queryKey: countsKey(kg, queuedUid),
        })
        queryClient.invalidateQueries({
          queryKey: unreadSessionsKey(kg, queuedUid),
        })
        // One metadata item per selected row, coalesced with the burst: the
        // open chat's read token moves, and nothing else is refetched.
        for (const selectedId of sessionIds) {
          void refreshSelectedThreadMetadata(selectedId, kg, queuedUid).catch(
            () => {
              queryClient.invalidateQueries({
                queryKey: selectedSessionKey(kg, queuedUid, selectedId),
              })
            }
          )
        }
      }
      // A reply that lands outside the open chat reaches the pane here: the
      // agent that replied sorts to the top of the directory's first page.
      void refreshAgentDirectoryHeads(queryClient)
    }, 1500)
  }

  // Write-through for thread-list ordering. A completed turn only changes the
  // thread's updatedAt, so when the thread is already in the cached list we bump
  // that one row in place (the sidebar re-sorts reactively) and skip the network
  // entirely — an infinite sessions query refetches EVERY page on invalidation,
  // which for users with many (connector) threads was a multi-request storm after
  // each completion. Fall back to the coalesced refetch only when the thread is
  // not cached yet (created on another device / by a connector) or the list for
  // that graph was never loaded. The implicit "main" thread is not a sessions
  // row, so it never needs a list refresh.
  function refreshSessionOrdering(
    kgID: string,
    sessionId: string,
    uid: string
  ) {
    if (!sessionId) return
    if (sessionId === MAIN_SESSION_ID) {
      scheduleLightweightMetadataRefresh(kgID, uid, MAIN_SESSION_ID)
      return
    }
    const recentKey = recentSessionsKey(kgID, uid)
    const pinnedKey = pinnedSessionsKey(kgID, uid)
    const cachedRecent =
      queryClient.getQueryData<InfiniteData<ChatSidebarList>>(recentKey)
    const cachedPinned =
      queryClient.getQueryData<InfiniteData<ChatSidebarList>>(pinnedKey)
    const rowMatches = (session: Session) => session.id === sessionId
    const known =
      cachedRecent?.pages.some((page) => page.items.some(rowMatches)) ||
      cachedPinned?.pages.some(
        (page) =>
          page.items.some(rowMatches) || page.pinned.items.some(rowMatches)
      )
    if (!known) {
      scheduleLightweightMetadataRefresh(kgID, uid, sessionId)
      scheduleSessionsInvalidation(kgID, uid)
      return
    }
    const updatedAt = new Date().toISOString()
    const patch = (old: InfiniteData<ChatSidebarList> | undefined) => {
      if (!old) return old
      return {
        ...old,
        pages: old.pages.map((page) => ({
          ...page,
          items: page.items.map((session) =>
            session.id === sessionId ? { ...session, updatedAt } : session
          ),
          pinned: {
            ...page.pinned,
            items: page.pinned.items.map((session) =>
              session.id === sessionId ? { ...session, updatedAt } : session
            ),
          },
        })),
      }
    }
    queryClient.setQueryData(recentKey, patch)
    queryClient.setQueryData(pinnedKey, patch)
    scheduleLightweightMetadataRefresh(kgID, uid, sessionId)
  }

  // Refused chat topics waiting out THREAD_REFUSAL_GRACE_MS.
  const refusalTimers = new Set<ReturnType<typeof setTimeout>>()
  // A pending refusal belongs to the connection (and account) that got it.
  function clearRefusalTimers() {
    for (const timer of refusalTimers) clearTimeout(timer)
    refusalTimers.clear()
  }

  // Surface a server `error` frame. The copy comes from the frame's code and
  // status via the shared classifier, never its `error` text, which older
  // backends filled with raw database and provider errors.
  function surfaceChatError(event: ChatSocketEvent) {
    notifyError({ code: event.code, ref: event.ref }, t, {
      operation: t(msg("Something went wrong with the chat connection.")),
      where: "Chat connection",
      transient: true,
      background: true,
    })
  }

  function surfaceFailedMessage(event: ChatSocketEvent, uid: string) {
    surfaceFailedMessageEvent(event, uid, failedMessageToasts, t, (failed) =>
      retryFromNotice(failed, uid)
    )
  }

  function openPersonalChat(threadID: string) {
    runAfterSurfaceLeave(() => {
      setActiveGraphAlias("main")
      setMainSurface("chat")
      requestThread({ graphId: "", sessionId: threadID })
    })
  }

  /** "Try again" on a failure notice, for a turn in any chat. */
  async function retryFromNotice(
    event: ChatSocketEvent,
    uid: string
  ): Promise<void | false> {
    const agentID = event.agentID || event.threadID || MAIN_SESSION_ID
    const sessionID = agentID === MAIN_SESSION_ID ? null : agentID
    const graphID = event.graphID ?? ""
    if (!isTurnStillFailed(queryClient, event, uid, graphID, agentID)) {
      toast.info(t(msg("This message no longer needs a retry.")))
      return
    }
    const client = currentClient
    const isOpen = activeKgID() === "" && activeThreadId() === agentID
    try {
      if (
        !(await sharedAgentNoteWasShown(
          agentID,
          () => event.graphID,
          t,
          isOpen ? undefined : () => openPersonalChat(agentID)
        ))
      )
        return false
      if (
        currentUid !== uid ||
        currentClient !== client ||
        !isTurnStillFailed(queryClient, event, uid, graphID, agentID)
      )
        return false
      await retryFailedTurn({
        event,
        client: currentClient,
        queryClient,
        conversation,
        topic: activeThreadChatTopic(graphID, uid, sessionID),
        user: auth.user(),
        agentID,
        sessionID,
        graphID,
      })
      toast.success(t(msg("Message queued")))
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't retry this message")),
        where: "Chat › failure notice",
      })
      // Keeps the notice, so its button still works.
      return false
    }
  }

  function teardownClient() {
    disposeStatus?.()
    disposeStatus = null
    disposeEvents?.()
    disposeEvents = null
    disposeCapabilities?.()
    disposeCapabilities = null
    clearRefusalTimers()
    setCapabilities([])
    publishChatSocketCapabilities([])
    setNeedsReconnectCatchup(false)
    failedMessageToasts.clear()
    clearGroupChatStreams()
    currentThreadTopic = ""
    connectorUserTopicHydrated = false
    groupChatsHydratedOnOpen = false
    const closing = currentClient
    currentClient = null
    setClient(null)
    closing?.close()
    setStatus("idle")
    publishChatSocketConnected(false)
  }

  // Flush deferred reconnect history catch-up as soon as the in-flight local
  // pending turn finishes while the socket is open.
  createEffect(
    () => ({
      pending: needsReconnectCatchup(),
      open: status() === "open",
      hasLocalPending: conversation.hasActivePendingMessage(),
    }),
    ({ pending, open, hasLocalPending }) => {
      if (!pending || !open || hasLocalPending) return
      setNeedsReconnectCatchup(false)
      conversation.invalidateAllConversations()
    }
  )

  // The socket says nothing about a deleted message, so the agent pane's
  // latest messages are re-read here.
  onCleanup(refreshAgentDirectoryAfterDeletes(queryClient))

  // ONE socket per authed app session: create on sign-in, close on sign-out.
  // Keyed on the uid VALUE (not the user object identity) so auth-token
  // refreshes that re-emit the same user never churn the connection.
  createEffect(
    () => auth.user()?.uid ?? "",
    (uid) => {
      if (uid === currentUid) return
      currentUid = uid
      teardownClient()
      if (!uid) return

      const next = createChatSocketClient({
        userID: uid,
        replayActiveStreams: true,
      })
      let hasOpenedOnce = false
      disposeStatus = next.onStatus((nextStatus) => {
        setStatus(nextStatus)
        if (nextStatus !== "open") {
          connectorUserTopicHydrated = false
          groupChatsHydratedOnOpen = false
        } else {
          const isReconnect = hasOpenedOnce
          hasOpenedOnce = true
          if (!groupChatsHydratedOnOpen) {
            groupChatsHydratedOnOpen = true
            // Catch up any group-chat activity that landed while disconnected,
            // independently of the user-topic subscription acknowledgement.
            void queryClient.invalidateQueries({
              queryKey: [GROUP_CHATS_QUERY_KEY],
              refetchType: "active",
            })
            void queryClient.invalidateQueries({
              queryKey: [GROUP_CHAT_QUERY_KEY],
              refetchType: "active",
            })
            void queryClient.invalidateQueries({
              queryKey: [GROUP_CHAT_MESSAGES_QUERY_KEY],
              refetchType: "active",
            })
          }
          // On WebSocket reconnect, catch up card states and missed turns across
          // active and background cached threads using the conversation history
          // endpoint (which carries authoritative cardStates), rather than
          // per-card GET polling. If a local pending turn is active during
          // reconnect, defer catch-up until that turn finishes so it is never lost.
          if (isReconnect) {
            if (conversation.hasActivePendingMessage()) {
              setNeedsReconnectCatchup(true)
            } else {
              setNeedsReconnectCatchup(false)
              conversation.invalidateAllConversations()
            }
          }
        }
        // Mirror open/closed health to the module-level signal so background
        // pollers can back off while the socket delivers realtime updates.
        publishChatSocketConnected(nextStatus === "open")
      })
      disposeEvents = next.onEvent((event) => {
        // Socket callbacks run outside any reactive scope; these reads are
        // point-in-time snapshots, not subscriptions.

        // 0. Error frames → surface the failure. Enqueue/update rejections for a
        // specific clientMessageID are also observed by the composer's own ack
        // listener (which rejects its pending promise); this toast covers the
        // rest and gives a visible signal even when nothing is awaiting.
        if (event.type === "error") {
          if (!shouldSurfaceChatSocketError(event)) return
          if (!isThreadTopicRefusal(event)) {
            surfaceChatError(event)
            return
          }
          // The selected-chat lookup may report this same chat a moment later.
          const timer = setTimeout(() => {
            refusalTimers.delete(timer)
            if (shouldSurfaceChatSocketError(event)) surfaceChatError(event)
          }, THREAD_REFUSAL_GRACE_MS)
          refusalTimers.add(timer)
          return
        }
        // Internal notifications (file shares, turn-completed reminders, …) ride
        // the user:<uid> topic. Push into the notifications store, bump the RED
        // Files badge, and toast with a click-through to the shared file. The
        // persistent "you got a file" chat bubble arrives separately as a normal
        // message frame below.
        //
        // The active session id goes along for presence: a turn-completed
        // notification for the conversation already on screen is landed read
        // instead of surfaced (the server can't decide this — see
        // `handleNotificationEvent`).
        if (event.type === "notification") {
          handleNotificationEvent(event, activeThreadId() ?? MAIN_SESSION_ID)
          return
        }
        // Compaction is an internal backend detail; ignore status frames silently.
        if (event.type === "compaction.status") {
          return
        }
        // Subtle thread-level indicator while Ditto has work running in the
        // background for this conversation (DITTO-3155).
        if (event.type === "background.task.status") {
          const sessionID =
            streamSessionIDForEvent(event) || event.threadID || event.agentID
          if (sessionID) {
            recordBackgroundTaskStatus(
              sessionID,
              eventGraphID(event),
              event.data
            )
          }
          return
        }

        if (applyAccountMergeRealtimeEvent(event, uid, queryClient)) {
          return
        }

        if (applyHostPresenceRealtimeEvent(event, uid, queryClient)) {
          return
        }

        if (applyChatCardRealtimeEvent(event, uid, queryClient)) {
          return
        }

        if (applyGroupChatRealtimeEvent(event, queryClient)) {
          return
        }

        // Normal connector events carry committed canonical rows; merge them
        // directly into already-hydrated message caches so live traffic needs no
        // REST GET. Initial history, an old-server event, an oversized payload,
        // or a replay gap still rehydrates through REST.
        // The server re-acknowledges every already-subscribed topic whenever the
        // active thread expands the desired set. Rehydrate once per socket open,
        // not again on every thread switch; reconnect status resets this guard.
        const ownUserSubscriptionReady =
          event.type === "subscribed" && event.topic === userTopic(uid)
        if (ownUserSubscriptionReady && connectorUserTopicHydrated) return
        if (ownUserSubscriptionReady) {
          connectorUserTopicHydrated = true
          // Catch up any merge request activity that landed while disconnected.
          void queryClient.invalidateQueries({
            queryKey: [ACCOUNT_MERGE_REQUESTS_KEY],
            refetchType: "active",
          })
          void queryClient.invalidateQueries({
            queryKey: [COMPUTERS_QUERY_KEY],
            refetchType: "active",
          })
        }

        // Connector events have their own serialized invalidation queue. Do not
        // route their sessions refresh through the 1.5s queued-turn debounce:
        // delaying an initial socket rehydrate can land during unrelated composer
        // interaction and remount the shell well after connection setup.
        // Typing is ephemeral; connector projections either patch canonical
        // rows directly or invalidate the exact durable REST projection.
        if (
          applyConnectorRealtimeEvent(
            event,
            uid,
            queryClient,
            connectorInvalidations
          )
        ) {
          const kgID = event.graphID ?? ""
          scheduleSessionsInvalidation(kgID, uid)
          const selectedId = activeThreadId()
          if (selectedId && kgID === activeKgID()) {
            scheduleLightweightMetadataRefresh(kgID, uid, selectedId)
          }
          return
        }

        if (event.type === "resume.miss" && event.threadID) {
          conversation.clearRemoteStream(event.threadID, event.graphID, {
            streamID: event.streamID || undefined,
            turnID: event.turnID || event.messageID || undefined,
          })
          conversation.invalidateConversation(event.threadID, event.graphID)
          void queryClient.invalidateQueries({
            queryKey: chatQueueKey(uid, event.graphID, event.threadID),
            exact: true,
          })
          return
        }

        // Workflow suggestion: decided after the turn and sent on the author's
        // user stream (no streamID/seq), seconds after stream.done. Pair-keyed,
        // so it lands on the right turn whichever device ran it and however
        // long ago it finished; the chip renders under the reply in place.
        if (event.type === "workflow.suggestion") {
          const suggestion = workflowSuggestionFromChatEvent(event, uid)
          if (!suggestion) return
          // The chip lands under a reply the reader may be looking at; the
          // feed's scroll anchoring keeps that reply where it is.
          applyWorkflowSuggestion(queryClient, suggestion)
          return
        }

        // A durable failed queue row is never discarded. Surface one toast for
        // the author, then let the queue reducer retain the prompt below with its
        // per-message Retry action. Duplicate user/thread-topic deliveries are
        // deduped by message id.
        surfaceFailedMessage(event, uid)

        // 1. Queue writes → patch the per-agent ["chatQueue", agentID] cache that
        // the queued-messages panel + sidebar read. Cache writes are wrapped in
        // the chat-scroll capture/restore so a panel-driven reflow never steals a
        // mid-history reader's position.
        //  - queue.*.snapshot frames REPLACE the queue (authoritative) → return.
        //  - a live `message` frame UPSERTS/REMOVES a single row; a terminal one
        //    also finalizes the feed, so it must fall through to invalidation.
        const snapshotPatches = planQueueSnapshot(event)
        if (snapshotPatches) {
          applyQueuePatches(uid, snapshotPatches)
          for (const link of queueSnapshotCompletedPairs(event)) {
            if (link.joinedTurnID) {
              conversation.discardCommandMessage(
                link.agentID,
                link.graphID,
                link.turnID
              )
              continue
            }
            conversation.adoptQueuedTurnPair?.(
              link.agentID,
              link.graphID,
              link.turnID,
              link.pairID
            )
          }
          return
        }
        const messagePatches = planQueueMessage(event)
        if (messagePatches) {
          applyQueuePatches(uid, messagePatches)
        }

        if (event.type === "message") {
          const sessionID = event.agentID || event.threadID
          const turnID = event.turnID || event.messageID || event.id
          const joinedTurnID = joinedTurnIDOf(event)
          if (joinedTurnID && sessionID && turnID) {
            // This message was put into the reply of the turn that was running
            // when it was sent. It has no reply of its own to settle here.
            if (isTerminalQueueMessage(event)) {
              conversation.discardCommandMessage(
                sessionID,
                event.graphID,
                turnID
              )
            } else {
              conversation.addRemoteUserMessage?.(
                sessionID,
                {
                  id: turnID,
                  clientMessageID: event.clientMessageID,
                  content: event.content,
                },
                event.graphID,
                { turnID: joinedTurnID }
              )
            }
            return
          }
          // The reply it had joined ended without it: it runs by itself.
          if (turnID && event.status !== "queued")
            conversation.releaseJoinedMessage?.(turnID)
        }

        // A Code continuation starts with this exact durable queue row before
        // its first Router request. Preserve that identity for stream adoption;
        // a waiting bubble alone does not establish which turn is starting.
        if (event.type === "message" && event.status === "running") {
          const sessionID = event.agentID || event.threadID
          const turnID = event.turnID || event.messageID || event.id
          if (
            sessionID &&
            turnID &&
            (activeCodeThreadId() === sessionID || !!codeThreadJobId(sessionID))
          ) {
            conversation.markCommandMessageRunning(
              sessionID,
              event.graphID,
              turnID
            )
          }
        }

        // Queue completion is the durable fallback for a lost stream.done frame.
        // The worker only marks a row completed after PromptV2 persisted the
        // conversation pair, so a matching live slot can safely hydrate from the
        // feed now. Keep the synthetic row visible until that refetch succeeds.
        const progressTurnKeys = (
          ev: {
            streamID?: string
            turnID?: string
            clientMessageID?: string
            messageID?: string
            id?: string
          },
          identity?: {
            streamID?: string
            turnID?: string
          }
        ) => {
          const keys = [
            identity?.streamID,
            ev.streamID,
            identity?.turnID,
            ev.turnID,
            ev.clientMessageID,
            ev.messageID,
            ev.id,
          ].filter((value): value is string => Boolean(value))
          return keys.length > 0 ? keys : undefined
        }

        if (event.type === "message" && event.status === "completed") {
          const sessionID = event.agentID || event.threadID
          const progressSessionID = streamSessionIDForEvent(event) || sessionID
          const completedTurnKeys = progressTurnKeys(event)
          const completedTurnID =
            event.turnID || event.messageID || event.id || undefined
          const resultPairID =
            typeof (event.metadata as { resultPairID?: unknown } | null)
              ?.resultPairID === "string"
              ? (event.metadata as { resultPairID: string }).resultPairID
              : ""
          if (progressSessionID) {
            clearChatProgress(progressSessionID, event.graphID, {
              suppressUntilStart: true,
              turnKey: completedTurnKeys,
            })
          }
          if (sessionID) {
            if (completedTurnID && resultPairID) {
              conversation.adoptQueuedTurnPair(
                sessionID,
                event.graphID,
                completedTurnID,
                resultPairID
              )
            }
            conversation.confirmRemoteStreamCompletion(
              sessionID,
              event.graphID,
              {
                streamID: event.streamID || undefined,
                turnID: completedTurnID,
              }
            )
          }
        } else if (isTerminalQueueMessage(event)) {
          // Canceled or failed before its turn streamed: no stream terminal
          // will come for the placeholder its send opened.
          const sessionID = event.agentID || event.threadID
          const progressSessionID = streamSessionIDForEvent(event) || sessionID
          const terminalTurnKeys = progressTurnKeys(event)
          if (progressSessionID) {
            clearChatProgress(progressSessionID, event.graphID, {
              suppressUntilStart: true,
              turnKey: terminalTurnKeys,
            })
          }
          if (sessionID) {
            conversation.settleUnstartedRemoteStream(
              sessionID,
              event.graphID,
              event.turnID || event.messageID || event.id || undefined,
              // Only a Ditto Code thread: there a stopped follow-up leaves no
              // trace in the thread, while a chat thread's Stop keeps its
              // "Stopped" reply.
              {
                canceledQueueRow: event.status === "canceled",
                canceled:
                  event.status === "canceled" &&
                  (activeCodeThreadId() === sessionID ||
                    !!codeThreadJobId(sessionID)),
              }
            )
          }
        }

        // Realtime Pixel emote frames classified by Jev on the backend stream
        // on the thread/userstream topics. Always apply them (even on local
        // turns) so Pixel reacts immediately without waiting for SSE fallback.
        if (event.type === "chat.emote") {
          const emoteSessionID =
            event.threadID ||
            event.agentID ||
            activeThreadId() ||
            MAIN_SESSION_ID
          applyChatEmoteEvent(emoteSessionID, event.graphID, event.data, {
            draftSeq: event.seq || undefined,
          })
          return
        }

        // 2. Stream frames → per-thread streaming store. Suppress echoes of THIS
        // device's own in-flight turn (the local optimistic/finalize path owns
        // them); render a REMOTE stream LIVE on the thread the user is viewing;
        // rehydrate a REMOTE stream's feed on its terminal frame.
        const streamPlan = planStreamEvent(event, {
          isLocalEcho: (sessionId, clientMessageID, graphID) =>
            conversation.isLocalEcho(sessionId, clientMessageID, graphID),
          activeSessionId: activeThreadId() ?? MAIN_SESSION_ID,
          wasStopRequested: wasTurnStopRequested,
          t,
        })
        if (streamPlan.kind === "suppress" || streamPlan.kind === "ignore") {
          return
        }
        if (streamPlan.kind === "stream") {
          // Live token rendering for a queued turn on the active thread. The WS
          // stream mirrors the SSE surface, including visible reasoning deltas.
          const turnKey = progressTurnKeys(event, streamPlan.identity)
          if (streamPlan.phase === "start") {
            beginChatProgressTurn(
              streamPlan.sessionId,
              streamPlan.graphId,
              turnKey
            )
            const adoptedTurnID = streamPlan.identity?.turnID
            if (adoptedTurnID)
              conversation.releaseJoinedMessage?.(adoptedTurnID)
            const adoptedLocal =
              singleSendGuardEnabled() && event.clientMessageID && adoptedTurnID
                ? (conversation.adoptSendingCommandMessage?.(
                    streamPlan.sessionId,
                    streamPlan.graphId,
                    event.clientMessageID,
                    adoptedTurnID
                  ) ?? false)
                : false
            conversation.startRemoteStream(
              streamPlan.sessionId,
              streamPlan.content,
              streamPlan.graphId,
              streamPlan.identity,
              streamPlan.input,
              adoptedLocal
            )
          } else if (streamPlan.phase === "content") {
            if (streamPlan.content.trim().length > 0) {
              pauseChatProgressForContent(
                streamPlan.sessionId,
                streamPlan.graphId,
                turnKey
              )
            }
            conversation.appendRemoteStream(
              streamPlan.sessionId,
              streamPlan.content,
              streamPlan.graphId,
              streamPlan.identity
            )
          } else if (streamPlan.phase === "reasoning-content") {
            conversation.appendRemoteReasoning(
              streamPlan.sessionId,
              streamPlan.content,
              streamPlan.graphId,
              streamPlan.identity
            )
          } else if (streamPlan.phase === "seed-memories") {
            conversation.addRemoteSeedMemories(
              streamPlan.sessionId,
              streamPlan.data,
              streamPlan.graphId,
              streamPlan.identity
            )
          } else if (streamPlan.phase === "chat-emote") {
            applyChatEmoteEvent(
              streamPlan.sessionId,
              streamPlan.graphId,
              streamPlan.data
            )
          } else if (streamPlan.phase === "chat-progress") {
            applyChatProgressEvent(
              streamPlan.sessionId,
              streamPlan.graphId,
              streamPlan.data,
              turnKey
            )
          } else if (streamPlan.phase === "prompt-moderation") {
            conversation.flagRemoteInputForAndroidModeration(
              streamPlan.sessionId,
              streamPlan.data,
              streamPlan.graphId,
              streamPlan.identity
            )
          } else if (streamPlan.phase === "model-routing") {
            // A turn this device did not send (another tab, a queued or
            // connector turn) had its model chosen by Auto: show the choice on
            // its streaming reply, and warn when it went to the strongest
            // model. The sender's own tab hears it on its send stream. A frame
            // from a socket whose account is no longer signed in is not this
            // user's to hear.
            if (auth.user()?.uid === uid) {
              conversation.setRemoteAutoDecision(
                streamPlan.sessionId,
                streamPlan.data,
                streamPlan.graphId,
                streamPlan.identity
              )
              announceStrongestModel(streamPlan.data, t)
            }
          } else if (streamPlan.phase === "user-message") {
            conversation.addRemoteUserMessage?.(
              streamPlan.sessionId,
              streamPlan.data,
              streamPlan.graphId,
              streamPlan.identity
            )
          } else if (streamPlan.phase === "tool-call-progress") {
            conversation.addRemoteToolCallProgress(
              streamPlan.sessionId,
              streamPlan.data,
              streamPlan.graphId,
              streamPlan.identity
            )
          } else if (streamPlan.phase === "tool-call-completed") {
            conversation.addRemoteToolCallCompleted(
              streamPlan.sessionId,
              streamPlan.data,
              streamPlan.graphId,
              streamPlan.identity
            )
          } else if (streamPlan.phase === "tool-result") {
            conversation.addRemoteToolResult(
              streamPlan.sessionId,
              streamPlan.data,
              streamPlan.graphId,
              streamPlan.identity
            )
          } else if (streamPlan.phase === "image-partial") {
            conversation.setRemoteImagePartial(
              streamPlan.sessionId,
              streamPlan.data,
              streamPlan.graphId,
              streamPlan.identity
            )
          } else if (streamPlan.phase === "image-completed") {
            conversation.setRemoteImageCompleted(
              streamPlan.sessionId,
              streamPlan.data,
              streamPlan.graphId,
              streamPlan.identity
            )
          } else if (streamPlan.phase === "artifact-present") {
            conversation.presentRemoteArtifact(
              streamPlan.sessionId,
              streamPlan.data,
              streamPlan.graphId,
              streamPlan.identity
            )
          } else if (streamPlan.phase === "usage") {
            conversation.setRemoteTokenUsage(
              streamPlan.sessionId,
              streamPlan.usage,
              streamPlan.graphId,
              streamPlan.identity
            )
          } else if (streamPlan.phase === "pair-created") {
            conversation.setRemotePairID(
              streamPlan.sessionId,
              streamPlan.pairId,
              streamPlan.graphId,
              streamPlan.identity
            )
          } else {
            conversation.completeRemoteReasoning(
              streamPlan.sessionId,
              streamPlan.graphId,
              streamPlan.identity
            )
          }
          return
        }
        if (streamPlan.kind === "rehydrate") {
          clearChatProgress(streamPlan.sessionId, streamPlan.graphId, {
            suppressUntilStart: true,
            turnKey: progressTurnKeys(event, streamPlan.identity),
          })
          // Clear any live slot we were rendering for this session so the
          // refetched durable pair replaces the stream with no ghost/dupe (no-op
          // for a background session that never had a live slot).
          conversation.finishRemoteStream(
            streamPlan.sessionId,
            streamPlan.pairId,
            streamPlan.graphId,
            streamPlan.identity,
            streamPlan.errorMessage
          )
          // Refresh thread-list ordering (a completed stream bumps updatedAt):
          // bump the cached row in place, refetching only if the thread is unknown.
          refreshSessionOrdering(streamPlan.graphId, streamPlan.sessionId, uid)
          return
        }

        // 3. Fallback: invalidation bridge for events without a dedicated reducer
        // (finalized `message`, prompt.status, sync.required).
        const bridgeScope = {
          selfUid: uid,
          kgID: activeKgID(),
          sessionId: activeThreadId() ?? MAIN_SESSION_ID,
          hasActivePendingMessage: conversation.hasActivePendingMessage(),
        }
        const queryKeys = chatEventInvalidations(event, bridgeScope)
        for (const queryKey of queryKeys) {
          // The conversation FEED key is targeted to the one affected thread —
          // invalidate it immediately (a background thread just goes stale and
          // refetches when opened; the visible thread refetches now). The sessions
          // LIST is a write-through bump when possible; sync.required and connector
          // updates carry no thread and take the coalesced refetch.
          if (Array.isArray(queryKey) && queryKey[0] === "sessions") {
            const kgID = String(queryKey[1] ?? "")
            if (
              event.type === "sync.required" ||
              !isPairFinalizedEvent(event)
            ) {
              scheduleSessionsInvalidation(kgID, uid)
            } else {
              const target = finalizedEventScope(event, bridgeScope)
              refreshSessionOrdering(kgID, target.sessionId, uid)
            }
          } else {
            queryClient.invalidateQueries({ queryKey })
          }
        }
      })
      disposeCapabilities = next.onCapabilities((nextCapabilities) => {
        setCapabilities(nextCapabilities)
        publishChatSocketCapabilities(nextCapabilities)
      })
      next.subscribe(userTopic(uid))
      next.connect()
      currentClient = next
      setClient(next)
    }
  )

  // Keep the active thread's topic subscribed. Topic derivation: the thread
  // namespace owner comes from the active graph's kg_id (app_<id>_<uid> /
  // user_memories_<uid> → owner uid, else self); thread id defaults to
  // "main". Re-subscribes on graph/thread switches; unsubscribe is local
  // bookkeeping in the client (no server frame), so churn here is cheap.
  createEffect(
    () => {
      const uid = auth.user()?.uid ?? ""
      const threadId = activeThreadId()
      return {
        activeClient: client(),
        topic:
          uid && !isOptimisticAgentId(threadId)
            ? activeThreadChatTopicForGraph(activeGraph(), uid, threadId)
            : null,
      }
    },
    ({ activeClient, topic }) => {
      if (!activeClient) return
      if (topic === currentThreadTopic) return
      if (currentThreadTopic) activeClient.unsubscribe(currentThreadTopic)
      currentThreadTopic = topic ?? ""
      if (topic) activeClient.subscribe(topic)
    }
  )

  onCleanup(() => {
    currentUid = ""
    clearRefusalTimers()
    connectorInvalidations.dispose()
    if (sessionsInvalidateTimer !== null) {
      clearTimeout(sessionsInvalidateTimer)
      sessionsInvalidateTimer = null
    }
    if (lightweightMetadataRefreshTimer !== null) {
      clearTimeout(lightweightMetadataRefreshTimer)
      lightweightMetadataRefreshTimer = null
    }
    teardownClient()
  })

  return (
    <ChatSocketContext
      value={{
        status,
        client,
        supports: (capability) => capabilities().includes(capability),
      }}
    >
      {props.children}
    </ChatSocketContext>
  )
}

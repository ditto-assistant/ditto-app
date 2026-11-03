import { localSelection } from "@/desktop/local-chat-state"
import { LocalChatSurface } from "@/desktop/lazy-local-chats"
import { registerGenUIDeckCard } from "@/components/shell/genUIDeckIndex"
import { registerGenUIAnswer } from "@/lib/genUIAnswers"
import {
  type Component,
  createEffect,
  createMemo,
  createRenderEffect,
  createSignal,
  For,
  Loading,
  Match,
  onCleanup,
  onSettled,
  Show,
  Switch,
  untrack,
} from "solid-js"
import { Portal } from "@solidjs/web"
import { createHotkey } from "@/lib/hotkeys"
import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { queryData } from "@/lib/queryData"
import "./ChatFeed.css"
import {
  ArrowLeft,
  Bot as BotIcon,
  Check as CheckIcon,
  ChevronDown,
  Loader2,
} from "@/components/shell/AppIcons"
import type { Memory } from "@/api/memories"
import { notificationEventData, NotificationSchema } from "@/api/notifications"
import {
  cancelChatMessageREST,
  CHAT_FAILED_TURN_RETRY_CAPABILITY,
  chatSocketConnected,
  type ChatSocketEvent,
  chatSocketRoutesAvailable,
  listChatMessagesREST,
} from "@/api/chatSocket"
import {} from "@/api/sessions"
import type { ContentV2 } from "@/types/memory"
import {
  FLAG_CHAT_CONNECTORS,
  FLAG_FOLD_THREADS,
  FLAG_GEN_UI,
  FLAG_NOTIFICATIONS,
  FLAG_WORKFLOW_FROM_CHAT,
  FLAG_WORKFLOW_INLINE_SUGGESTIONS,
} from "@/api/features"
import {
  CompactionLiveIndicator,
  CompactionMarker,
  CompactionSummaryDialog,
} from "@/components/chat/ThreadCompactionGhost"
import { ConversationStartMarker } from "@/components/chat/ConversationStartMarker"
import { ChatDayDivider } from "@/components/chat/ChatDayDivider"
import { ChatTimePositionBar } from "@/components/chat/ChatTimePositionBar"
import { MovedFromMarker } from "@/components/chat/MovedFromMarker"
import {
  FoldedThreadBackBar,
  FoldedThreadPill,
} from "@/components/chat/FoldedThreadPill"
import { useChatAgentAllThreads } from "@/hooks/useChatAgents"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import {
  type FoldedThreadMarker,
  foldedThreadMarkers,
} from "@/lib/foldedThreads"
import { movedFromOrigin } from "@/lib/conversationMove"
import { resolveMainAgentIdentity } from "@/lib/mainAgentIdentity"
import { useHeldConversationMove } from "@/hooks/useHeldConversationMove"
import {
  type LiveCompaction,
  useThreadCompactions,
} from "@/hooks/useThreadCompaction"
import type { ThreadCompactionEntry } from "@/api/threadCompaction"
import SettingsSkeleton from "@/components/modals/skeletons/SettingsSkeleton"
import {
  agentTasksView,
  browserOpen,
  consumeRequestedThreadForScope,
  mainSurface,
  requestedThread,
  returnFromSettings,
  setMainSurface,
} from "@/hooks/useHomeScreen"
import { ModalId, useModal } from "@/hooks/useModal"
import {
  type NavigationSpace,
  navigationSpaceTitle,
} from "@/lib/navigationSpaces"
import { AgentTasksSurface } from "@/components/agent-tasks/AgentTasksSurface"
import { codeStartViewActive } from "@/components/code/codeModeState"
import { CodeTaskBar } from "@/components/code/CodeTaskBar"
import {
  codeThreadJobId,
  isCodeThreadMetadata,
  setActiveCodeThreadId,
} from "@/lib/codeThreads"
import { CodeSurface } from "@/components/code/CodeSurface"
import MemoriesSurface from "@/components/MemoriesSurface"
import BrowserSurface from "@/components/BrowserSurface"
import ErrorState from "@/components/ui/ErrorState"
import { LazyShow } from "@/lib/LazyShow"
import {
  detailsRowSaveSource,
  newestOpenSuggestionPairId,
  saveAsWorkflowSourceFor,
  workflowSuggestionOffer,
} from "@/lib/workflowSuggestions"
import { WorkflowSuggestionChip } from "@/components/chat-message/WorkflowSuggestionChip"
import { getMemoryText, isAgentSavedMemoryPair } from "@/lib/memory-utils"
import {
  APP_CONNECTED_ORIGIN,
  appConnectedMarker,
} from "@/lib/appConnectedEvent"
import {
  AGENT_WELCOME_ORIGIN,
  agentWelcomeMarker,
} from "@/lib/agentWelcomeEvent"
import {
  parseInferenceContext,
  projectInferenceTurns,
} from "@/lib/inferenceTrace"
import { hasActiveModalRoot } from "@/lib/modal-accessibility"
import { useChatSocket } from "@/contexts/ChatSocketContext"
import { useLiveMode } from "@/contexts/LiveModeContext"
import { useAccessibleKnowledgeGraphs } from "@/hooks/useAccessibleKnowledgeGraphs"
import { useActiveGraphKgID, useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { useCompanies } from "@/hooks/useCompanies"
import { usePersistentAvatarSrc } from "@/hooks/usePersistentAvatarSrc"
import { useUser, useUserAvatarSource } from "@/hooks/useUser"
import {
  type StreamingAssistant,
  useConversationHistory,
} from "@/hooks/useConversationHistory"
import { useScrollPreservation } from "@/hooks/useScrollPreservation"
import {
  type SenderResolver,
  useSenderTagResolver,
} from "@/hooks/useSenderTagResolver"
import { useThreads } from "@/hooks/useThreads"
import { useFeature, useFeatures } from "@/hooks/useFeatures"
import {
  expandFrozenMessage,
  messageHeightFreezes,
} from "@/lib/message-height-preservation"
import {
  captureChatScrollState,
  type ChatScrollSnapshot,
  clearChatStreamReaderSnapshot,
  clearGestureBuffer,
  collapseGestureBuffer,
  DEFAULT_CHAT_SCROLL_SELECTOR,
  expandGestureBuffer,
  getChatStreamReaderSnapshot,
  measureRetainedGestureBuffer,
  planPendingMessageSlide,
  rememberChatStreamReaderSnapshot,
  restoreReaderScrollAfterLayout,
  scrollChatFeedToBottom,
  setActiveChatFeedKey,
  shouldPreserveChatScroll,
  takeChatSurfaceReturn,
} from "@/lib/chat-scroll"
import {
  activeThreadChatTopicForGraph,
  applyQueueMessageEvent,
  chatHistoryToQueueState,
  chatQueueKey,
  type ChatQueueState,
  MAIN_SESSION_ID,
  withStoppedNotice,
} from "@/lib/chatSocketBridge"
import { buildChatTimeline } from "@/lib/chatTimeline"
import { retryChatQueueMessage } from "@/lib/chatQueueTransport"
import {
  installScrollResetGuard,
  type ScrollResetGuard,
} from "@/lib/scroll-reset-guard"
import { useMediaQuery, useReducedMotion } from "@/hooks/useMediaQuery"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"
import {
  presentForegroundNotification,
  socketNotificationPresentsInForeground,
} from "@/lib/foregroundNotifications"
import { SCROLL_CONSTANTS, UI_CONSTANTS } from "./ChatFeed/constants"
import { Card, CardContent } from "@/components/ui/card"
import CustomScrollToBottom, {
  type ScrollToBottomControl,
} from "./CustomScrollToBottom"
import InterruptedReplyNotice from "@/components/chat-message/InterruptedReplyNotice"
import ChatMessage from "./chat-message/ChatMessage"
import InferenceTraceTurn from "./chat-message/InferenceTraceTurn"
import FailedChatPrompt from "./chat-message/FailedChatPrompt"
import ConversationSkeleton from "./skeletons/ConversationSkeleton"
import {
  AgentTasksSkeleton,
  MemoriesSkeleton,
} from "./skeletons/SurfaceSkeletons"
import FriendsSurface from "@/components/shell/FriendsSurface"
import FilesSurface from "@/components/files/FilesSurface"
import StudioEntrySurface from "@/components/shell/StudioEntrySurface"
import { useFilesDirectory } from "@/components/files/FilesDirectory"
import AccountSurface from "@/components/shell/AccountSurface"
import { Glyph } from "@/components/shell/Brand"
import HomeSurface, { ThreadEmptyState } from "@/components/shell/HomeSurface"
import { pendingAgentThread } from "@/hooks/usePendingAgentThread"
import TemporaryChatSurface from "@/components/shell/TemporaryChatSurface"
import { temporaryChatScrollControl } from "@/components/shell/temporaryChatComposer"
import ConnectorChatSurface, {
  ConnectorChatSkeleton,
} from "@/components/shell/ConnectorChatSurface"
import ConnectorDestinationToggle from "@/components/shell/ConnectorDestinationToggle"
import {
  closeConnectorDittoChat,
  connectorDittoChatSessionID,
  openConnectorDittoChat,
} from "@/components/shell/connectorDittoChatState"
import { connectorThreadQualifiers } from "@/lib/connectorThreadTitles"
import { thinkingAgentName } from "@/components/shell/thinkingAgentName"
import { ThinkingAgentNameContext } from "@/components/chat-message/thinkingAgentContext"
import { connectorPrivateHistoryMessages } from "@/lib/connectorChat"
import type { Session } from "@/api/sessions"
import {
  useConnectorAutoSync,
  useConnectorSurfaceDecision,
} from "@/hooks/useConnectorMessages"
import SurfaceSkeleton from "@/components/shell/SurfaceSkeleton"
import { type AttentionCard } from "@/components/notifications/attentionCard"
import { GenUICardModal } from "@/components/shell/GenUICardModal"
import { openCardModal, openCardModalID } from "@/components/shell/cardModal"
import { NotificationsSurface } from "@/components/notifications/NotificationsPanel"
import {
  ingestSocketNotification,
  removeNotification,
  setNotificationScope,
  upsertNotification,
} from "@/components/notifications/notificationList"
import { useChatNotificationPresence } from "@/lib/notificationPresence"
import {
  refreshNotificationInbox,
  useNotificationInbox,
} from "@/hooks/useNotificationInbox"
import { useConnectorAttention } from "@/hooks/useConnectorAttention"
import {
  cardSurfaceView,
  setCardReceiptScope,
  setCardSurfaceScope,
  showChat,
} from "@/components/files/cardSurfaceState"
import {
  canOwnAttentionDeckSlot,
  generativeCardMetadata,
  genUICardSize,
  matchGenerativeCard,
  renderGenerativeCard,
} from "@/components/chat-message/GenerativeCardRuntime"
import { DESKTOP_MEDIA_QUERY, shouldShowComposer } from "@/lib/shell"
import {
  createChatFeedFailedPrompts,
  createChatFeedModeration,
} from "./ChatFeed/queryProjections"
import type { JSX } from "@solidjs/web"

// ============================================================================
// ChatFeed - Main Component
// ============================================================================

export interface LoadOlderMessagesControl {
  visible: boolean
  isLoading: boolean
  label: string
  description: string
  activate: () => void
}

interface ChatFeedProps {
  sendMessage: JSX.Element
  composerSupportsCompactionDrawer: boolean
  onScrollToBottomControlChange?: (
    control: ScrollToBottomControl | null
  ) => void
  onLoadOlderMessagesControlChange?: (
    control: LoadOlderMessagesControl | null
  ) => void
}

const ConnectorDittoContextBar: Component<{
  session: Session
  onBack: () => void
}> = (props) => {
  const t = useT()
  const threadLabel = () =>
    props.session.metadata?.chat || props.session.title || t(msg("this chat"))
  const providerLabel = () =>
    props.session.metadata?.connector ||
    props.session.metadata?.provider ||
    t(msg("the connected app"))

  return (
    <section
      class="connector-ditto-context"
      aria-label={t(msg("Private chat with Ditto"))}
      data-testid="connector-ditto-context"
    >
      <button
        type="button"
        class="connector-ditto-context-back"
        onClick={props.onBack}
        aria-label={t(msg("Back to {{thread}}"), { thread: threadLabel() })}
      >
        <ArrowLeft size={16} aria-hidden="true" />
      </button>
      <span class="connector-ditto-context-avatar" aria-hidden="true">
        <Glyph size={20} />
      </span>
      <div class="connector-ditto-context-copy">
        <strong>{t(msg("Private chat with Ditto"))}</strong>
        <span>
          {t(
            msg(
              "Using the synced conversation from {{thread}} as context. Nothing you send here is posted to {{provider}}."
            ),
            { thread: threadLabel(), provider: providerLabel() }
          )}
        </span>
      </div>
    </section>
  )
}

const ChatFeedSurface: Component<ChatFeedProps> = (props) => {
  const t = useT()
  const conversationHistory = useConversationHistory()
  const { messages, streamingAssistant, fetchNextPage } = conversationHistory
  const { isLoading: isAuthLoading, user: authUser } = useAuth()
  const userQuery = useUser()
  const userAvatarSource = useUserAvatarSource()
  const featuresQuery = useFeatures()
  const genUIEnabled = useFeature(FLAG_GEN_UI)
  // Conversation → workflow ships behind flags; with one off, its part of the
  // chat is simply not there (useFeature reads the cache and fails closed, so
  // it can never suspend the shell).
  const workflowFromChatEnabled = useFeature(FLAG_WORKFLOW_FROM_CHAT)
  const workflowSuggestionsEnabled = useFeature(
    FLAG_WORKFLOW_INLINE_SUGGESTIONS
  )
  const cardCollectorMountedAt = Date.now()
  const hasGenUICardSurface = () => genUIEnabled()
  const notificationsEnabled = useFeature(FLAG_NOTIFICATIONS)
  // The full-screen Notifications pane serves BOTH features, so it must render
  // whenever either can put something in it. Gating it on gen_ui alone left the
  // durable-inbox user with a working bell and popover whose "View all" opened
  // nothing. The card COLLECTOR below stays gen_ui-only — that part really is
  // Gen UI's.
  const hasNotificationsSurface = () => genUIEnabled() || notificationsEnabled()
  const {
    activeThreadId,
    setActiveThreadId,
    sessions,
    sidebarAgents,
    registerThreadMetadata,
  } = useThreads()
  // A Ditto Code task is a chat thread: it opens here, and the shell frames it
  // as Code (rail, task list) while it is on screen. The task list knows a
  // task's thread before the session list does; the thread's metadata covers
  // a reload straight onto it.
  const activeCodeTask = createMemo(() => {
    if (mainSurface() !== "chat") return null
    const id = activeThreadId()
    if (!id) return null
    const known = codeThreadJobId(id)
    if (known) return { threadId: id, jobId: known }
    const metadata = sessions().find((s) => s.id === id)?.metadata
    if (!isCodeThreadMetadata(metadata)) return null
    const jobId = metadata?.codeTask?.jobId
    if (!jobId) return null
    return { threadId: id, jobId }
  })
  // Synchronous, so the rail never paints Chats for a frame on the way in.
  createRenderEffect(
    () => activeCodeTask()?.threadId ?? null,
    (threadId) => {
      setActiveCodeThreadId(threadId)
    }
  )
  onCleanup(() => setActiveCodeThreadId(null))
  const filesDirectory = useFilesDirectory()
  const isDesktop = useMediaQuery(DESKTOP_MEDIA_QUERY)

  // --- Native connector chat (external threads with a connector origin) ---
  // A connector-backed thread renders the dedicated 1:1 view when the v5
  // per-message endpoint has rows. Empty WhatsApp chats use that view too so
  // they can show the history-recovery state; other empty chats or errors
  // fall through to the legacy batch-card ChatFeed unchanged. The
  // hook here and the one inside ConnectorChatSurface share a query key, so
  // this branch decision costs no extra fetch — and it `select`s down to a
  // count, so it does not also keep the whole transcript in a second store.
  const chatConnectorsEnabled = useFeature(FLAG_CHAT_CONNECTORS)
  const activeConnectorSession = createMemo(() => {
    if (mainSurface() !== "chat") return null
    const id = activeThreadId()
    if (!id) return null
    const session = sessions().find((s) => s.id === id)
    return session?.type === "external" && session.metadata?.provider
      ? session
      : null
  })
  const connectorDecision = useConnectorSurfaceDecision(
    () =>
      chatConnectorsEnabled() ? (activeConnectorSession()?.id ?? null) : null,
    () =>
      ["whatsapp", "groupme"].includes(
        activeConnectorSession()?.metadata?.provider?.toLowerCase() ?? ""
      )
  )
  // The provider owns this projection's request and every imperative cache write.
  // Pending connector decisions retain the ordinary feed until native/legacy is known.
  createRenderEffect(
    () =>
      [
        activeConnectorSession()?.id,
        connectorDecision(),
        chatConnectorsEnabled(),
      ] as const,
    ([sessionID, decision, enabled]) => {
      if (!sessionID || (enabled && decision === "pending")) return
      conversationHistory.setConnectorPrivateHistory(
        sessionID,
        enabled && decision === "native"
      )
    }
  )
  const connectorDittoSession = createMemo(() => {
    const session = activeConnectorSession()
    return session?.id === connectorDittoChatSessionID() ? session : null
  })
  createEffect(
    () =>
      [connectorDittoChatSessionID(), activeConnectorSession()?.id] as const,
    ([privateSessionID, activeSessionID]) => {
      if (privateSessionID && activeSessionID !== privateSessionID)
        closeConnectorDittoChat()
    }
  )
  // Keep the connector projection current while its ordinary ChatFeed is
  // open. The same external session already contains the synced transcript,
  // so the regular prompt pipeline receives that context without a second
  // private-history or streaming implementation.
  useConnectorAutoSync(() =>
    connectorDecision() === "legacy" ? connectorDittoSession() : null
  )
  // Session to hand the native surface: non-null while the decision is
  // "native" (render it) or still "pending" (hold a skeleton rather than
  // flashing the legacy cards and swapping). "legacy" — including flag off,
  // empty thread, or endpoint error — falls through to the normal feed.
  const connectorChatSession = createMemo(() => {
    const session = activeConnectorSession()
    if (!session || !chatConnectorsEnabled()) return null
    return connectorDecision() === "legacy" ? null : session
  })
  // The session the mounted surface reads: the last non-null one. A non-keyed
  // <Match> hands its child an accessor that THROWS ("Stale read from <Match>")
  // once the condition is null, and the surface's own computations re-run
  // against it in the same update that unmounts them. Measured on a failed
  // poll: the throw aborted the flush, escaped to the app-root ErrorBoundary
  // — whose recovery path reloads the page once per session — and left a
  // half-torn-down surface behind. A departing surface now reads a
  // stale-but-valid session instead; the <Match> still decides mounting.
  let lastConnectorChatSession: Session | null = null
  const mountedConnectorSession = createMemo(() => {
    const session = connectorChatSession()
    if (session) lastConnectorChatSession = session
    return lastConnectorChatSession as Session
  })
  // The sidebar disambiguates connector threads that share a name; the open
  // thread's header must agree, or the row you clicked and the title you land
  // on disagree. Only the qualifier travels — the header builds its own label
  // from metadata.chat — and it is empty for every non-colliding thread.
  const connectorTitleQualifier = createMemo(() => {
    const session = connectorChatSession()
    if (!session) return undefined
    return connectorThreadQualifiers(
      sessions().filter((s) => s.type === "external")
    ).get(session.id)
  })

  const showComposer = () =>
    !localSelection() &&
    shouldShowComposer(
      mainSurface(),
      filesDirectory.view(),
      isDesktop(),
      !!pendingAgentThread(),
      codeStartViewActive(authUser()?.uid ?? "", activeGraph().kgID)
    ) &&
    // The native connector chat surface brings its own platform composer;
    // the Ditto composer would send to the Ditto agent, not the platform.
    (!connectorChatSession() || !!connectorDittoSession()) &&
    // Full-screen Notifications owns the pane without a composer.
    cardSurfaceView() !== "cards"
  const keepComposerMounted = () =>
    showComposer() || (mainSurface() === "new-chat" && !isDesktop())
  const hasMobileCompactionDrawer = () =>
    !isDesktop() &&
    mainSurface() === "chat" &&
    showComposer() &&
    props.composerSupportsCompactionDrawer &&
    !pendingAgentThread()
  const attentionCardCache = new Map<
    string,
    { fingerprint: string; card: AttentionCard }
  >()
  const [mainScrollToBottomControl, setMainScrollToBottomControl] =
    createSignal<ScrollToBottomControl | null>(null)
  const [connectorScrollToBottomControl, setConnectorScrollToBottomControl] =
    createSignal<ScrollToBottomControl | null>(null)
  const [mainFeedAtTop, setMainFeedAtTop] = createSignal(false)
  // "" for main, else the active graph's kgID. Folded into the scroll-arming
  // keys so switching ?graph= re-pins the feed to newest instead of opening at
  // the top with the previous graph's latch still satisfied.
  const activeKgID = useActiveGraphKgID()
  // The failed-prompt queue below needs the raw state: `ready` to gate the
  // fetch, and the ungated `kgID` so its cache key matches the one
  // SendMessage/ThreadSidebarContent/the socket reducers already write.
  // Deliberately kept SEPARATE from `activeKgID` — that accessor is undefined
  // until the graph resolves, which is what the search-card scoping below
  // relies on to avoid labelling Personal Main data with a company's kgID.
  const activeGraph = useActiveGraphState()
  const queryClient = useQueryClient()
  const chatSocket = useChatSocket()
  const activeAgentID = createMemo(() => activeThreadId() ?? MAIN_SESSION_ID)
  // Desktop keeps compaction history in the timeline. On mobile the composer
  // owns both its history entry and live progress in the attached bottom drawer.
  const threadCompaction = useThreadCompactions(activeAgentID)
  // Queue rows are the durable source for failed prompts. Fetch them for every
  // visible thread (not only while a response is streaming), then share the
  // exact cache key the composer/socket reducers already maintain.
  const chatQueueQuery = useQuery(() => ({
    queryKey: chatQueueKey(activeGraph().kgID, activeAgentID()),
    queryFn: () =>
      listChatMessagesREST(activeAgentID(), activeGraph().kgID).then(
        (history) => chatHistoryToQueueState(activeAgentID(), history)
      ),
    enabled:
      !!authUser()?.uid && activeGraph().ready && chatSocketRoutesAvailable(),
    // The socket keeps this per-agent cache authoritative: every queue row
    // change rides the user topic as a `message` frame (ChatSocketContext
    // patches the exact same key), and each (re)connect hydrates a snapshot. So
    // while the socket is OPEN a thread switch serves the cache and skips the
    // REST round-trip that previously fired on EVERY switch; when it is down we
    // keep the unconditional refetch as the source of truth.
    refetchOnMount: () => (chatSocketConnected() ? true : "always"),
    refetchOnWindowFocus: false,
    retry: false,
  }))
  const failedPrompts = createChatFeedFailedPrompts(
    chatQueueQuery,
    activeAgentID,
    () => authUser()?.uid ?? ""
  )
  // Dismiss goes straight to the REST status endpoint, NOT the `turn.cancel`
  // command. The command's query filters `status IN ('queued','running')`, so a
  // FAILED turn matches nothing, the UPDATE touches zero rows, and the backend
  // answers `turn_not_editable` — "turn is missing or no longer editable".
  // Cancel is for turns still in flight; these are already terminal.
  // UpdateAgentChatMessageStatus has no status guard and accepts
  // completed/failed/canceled by id, which is the right path for moving a dead
  // turn to `canceled`.
  const dismissFailedPrompt = async (row: ChatSocketEvent) => {
    const graph = activeGraph()
    const agentID = activeAgentID()
    const messageID = row.messageID || row.id
    if (!messageID) {
      throw new Error(t(msg("This saved message couldn't be identified.")))
    }
    const event = await cancelChatMessageREST(agentID, messageID, graph.kgID)
    // The timeline hides this turn's live row only while it is failed; once
    // dismissed, that row (ending in the error text) must not reappear.
    conversationHistory.discardCommandMessage(
      activeThreadId() ?? null,
      graph.kgID,
      messageID
    )
    queryClient.setQueryData<ChatQueueState>(
      chatQueueKey(graph.kgID, agentID),
      (state) =>
        event
          ? applyQueueMessageEvent(state, agentID, event)
          : state
            ? {
                ...state,
                items: state.items.filter(
                  (item) => (item.messageID || item.id) !== messageID
                ),
              }
            : state
    )
  }

  const retryFailedPrompt = async (row: ChatSocketEvent) => {
    const graph = activeGraph()
    const agentID = activeAgentID()
    const uid = authUser()?.uid ?? ""
    const topic = activeThreadChatTopicForGraph(graph, uid, activeThreadId())
    const messageID = row.messageID || row.id
    if (!topic || !messageID) {
      throw new Error(t(msg("This saved message couldn't be identified.")))
    }
    // Retry re-runs the same turn in place. Reset its live row (keeping the
    // prompt) so the new attempt streams into it, not after the previous
    // attempt's error text. Done before sending: the `queued` frame can remove
    // the failed card before the ack resolves, and while the turn is still
    // failed the timeline hides this row anyway.
    const promptText = row.content.replaceAll("\u200b", "").trim()
    conversationHistory.restartCommandMessage(
      promptText ? [{ type: "text", content: promptText }] : [],
      activeThreadId() ?? null,
      graph.kgID,
      messageID
    )
    const result = await retryChatQueueMessage({
      client: chatSocket.client(),
      topic,
      agentID,
      graphID: graph.kgID,
      messageID,
      allowRestFallback: true,
    })
    if (result.event) {
      queryClient.setQueryData<ChatQueueState>(
        chatQueueKey(graph.kgID, agentID),
        (state) => applyQueueMessageEvent(state, agentID, result.event!)
      )
    }
  }

  // Persistent card selection is account + graph scoped, while action receipts
  // remain conversation scoped. Card-to-card session switches therefore keep
  // the Cards surface open without leaking receipts across chats or accounts.
  createEffect(
    () => [authUser()?.uid, activeKgID()] as const,
    ([uid, kgID]) => {
      setCardSurfaceScope(uid && kgID !== undefined ? `${uid}:${kgID}` : "")
      // Notification read-state follows the account, not the graph: seeing an
      // agent finish is seen regardless of which workspace is active.
      setNotificationScope(uid ?? "")
    }
  )
  // The DURABLE half of the same feed. Mounted next to the socket wiring below
  // on purpose: one place owns both halves of the notification store, so the
  // live frames and the rehydrated history can't drift apart.
  //
  // This is safe on an always-mounted path because the hook never reads
  // `.data` during render — it consumes its query inside a createEffect, and
  // effects don't participate in suspense. A `.data` read here would suspend
  // the app-wide boundary and remount `#main-content`, losing scroll and focus
  // on every surface at once.
  useNotificationInbox()
  // Broken chat-app connections surface in the same inbox. Client-derived
  // from durable connection state, refreshed by connection events —
  // see useConnectorAttention. Mounted here for the same reason as the inbox:
  // it must run whether or not Settings is open, and it never reads .data
  // during render.
  useConnectorAttention()
  // Live server-side notifications ride the existing chat WebSocket user
  // topic — the same pipeline agent-job realtime already publishes on. The
  // generic "notification" envelope and "agent.job" events both map in.
  createEffect(
    () => chatSocket.client(),
    (client) => {
      if (!client) return
      const stop = client.onEvent((event) => {
        ingestSocketNotification(event, {
          userId: authUser()?.uid ?? "",
        })
        // The frame already put the row in the store; this reconciles the
        // durable list so an in-flight refetch (started before the row was
        // written) can't resolve without it and wipe it back out.
        if (event.type === "notification") {
          refreshNotificationInbox()
          const parsed = NotificationSchema.safeParse(
            notificationEventData(event)
          )
          if (
            parsed.success &&
            socketNotificationPresentsInForeground(parsed.data.type)
          ) {
            presentForegroundNotification({
              id: parsed.data.notificationId,
              kind: parsed.data.kind || parsed.data.type,
              graphId: parsed.data.kgId,
              sessionId: parsed.data.agentId,
              title: parsed.data.title || "Ditto update",
              body: parsed.data.body || "Something changed.",
              severity: parsed.data.severity,
            })
          }
        }
      })
      return stop
    }
  )
  createEffect(
    () => `${authUser()?.uid ?? ""}:${activeKgID()}:${activeThreadId() ?? ""}`,
    (scope) => {
      setCardReceiptScope(scope)
    }
  )
  // Tell the notification store which conversation is on screen. The server
  // writes a turn_completed row for every queued turn — it cannot know whether
  // anyone is watching, because the chat broker's subscriber registry is
  // per-replica — so the client decides, here, where the answer is exact: a
  // reply that lands on the thread you are reading arrives already-read
  // instead of lighting the bell. Anything but an open conversation clears it,
  // so a reply that finishes while you are in Files or Settings still counts.
  useChatNotificationPresence(() => ({
    // undefined means the selected graph is still resolving, not Personal Main.
    graphId: activeKgID(),
    // null threadId is the default conversation, whose server id is "main".
    sessionId: activeAgentID(),
    userId: authUser()?.uid,
    surface: mainSurface(),
    cardsOpen: cardSurfaceView() === "cards",
    // Connector transcripts (and their loading skeleton) hide Ditto replies.
    // Only private mode on a resolved connector actually displays those rows.
    transcriptVisible:
      !connectorChatSession() ||
      (connectorDecision() === "native" && !!connectorDittoSession()),
  }))

  const returnToRegularConversation = (): void => {
    const target = showChat()
    if (target && target.threadId !== activeThreadId()) {
      setActiveThreadId(target.threadId)
    }
    if (target) setMainSurface(target.surface)
  }

  // A notification row asked for a conversation. ChatFeed is where that can be
  // honoured: it holds the thread context and the active graph, neither of
  // which a module-level row handler can reach.
  createEffect(
    () => [requestedThread(), activeKgID()] as const,
    ([, kgID]) => {
      // Scoped to the active graph: a session id only means something inside the
      // graph it came from, so a request for another graph waits rather than
      // opening the wrong conversation.
      const target = consumeRequestedThreadForScope(kgID)
      if (!target) return
      // Leave the notifications surface if it is covering the transcript,
      // otherwise the thread opens behind it and nothing appears to happen.
      if (cardSurfaceView() === "cards") showChat()
      // The main conversation is represented as a null threadId client-side
      // while the server names it "main"; translate back at the boundary.
      setActiveThreadId(
        target.sessionId === MAIN_SESSION_ID ? null : target.sessionId
      )
      setMainSurface("chat")
    }
  )

  const accessibleGraphs = useAccessibleKnowledgeGraphs()
  const companies = useCompanies()
  const canModerateActiveGraph = createChatFeedModeration(
    accessibleGraphs,
    companies,
    activeKgID
  )
  const liveMode = useLiveMode()
  // Cache projection avoids registering ChatFeed under app-root Suspense during
  // a profile-query reset, while preserving the auth-photo fallback.
  const userAvatarSrc = usePersistentAvatarSrc(userAvatarSource)
  // Display name for the reading user, used to right-align their own messages
  // inside an ingested Slack/Telegram transcript. Guarded read: never touch
  // .data while the query is pending (see AGENTS.md).
  const ownerName = createMemo(() => {
    const user = queryData(userQuery)
    const full = [user?.firstName, user?.lastName].filter(Boolean).join(" ")
    return full || user?.username || user?.handle || ""
  })
  // Group-chat sender attribution (shared/company graph feeds). Resolved ONCE
  // here — internally guarded against pending queries — and passed down as a
  // plain function so message rows never mount queries of their own.
  const resolveSenderTag = useSenderTagResolver()
  let pendingMessageScrollRun = 0
  let surfaceEntryScrollRun = 0
  let surfaceEntryScrollFrame: number | undefined

  // Track thread switches to show loading skeleton instead of stale messages.
  // placeholderData keeps old data visible during refetch, so we manually gate
  // on the thread ID changing and clear once isFetchingNextPage settles.
  const [switchingThread, setSwitchingThread] = createSignal(false)
  const [preserveNewChatSendPosition, setPreserveNewChatSendPosition] =
    createSignal(false)
  let switchTimer: ReturnType<typeof setTimeout> | undefined
  let pendingScrollTimeout: ReturnType<typeof setTimeout> | undefined
  const isNewChatSurface = createMemo(
    () => mainSurface() === "new-chat" && !activeThreadId()
  )

  onCleanup(() => {
    clearTimeout(switchTimer)
    clearTimeout(pendingScrollTimeout)
    surfaceEntryScrollRun += 1
    if (surfaceEntryScrollFrame !== undefined) {
      cancelAnimationFrame(surfaceEntryScrollFrame)
    }
  })

  const pinChatToBottomAfterSurfaceEntry = () => {
    const runId = ++surfaceEntryScrollRun
    let attempts = 0

    // Disengage the moment the reader shows scroll intent — this ~600ms pin must
    // never fight a user who returns to chat and scrolls up (standard: "move only
    // when the reader asked to move"). Mirror startReadyRepin's guards.
    const abort = new AbortController()
    const disengage = (event: Event) => {
      // Ignore keys aimed at the composer textarea/inputs — typing on return
      // isn't scroll intent (mirrors markUserKeyScroll's editable-target filter).
      if (event.type === "keydown") {
        const target = (event as KeyboardEvent).target as HTMLElement | null
        const tag = target?.tagName
        if (tag === "INPUT" || tag === "TEXTAREA" || target?.isContentEditable)
          return
      }
      abort.abort()
      if (runId === surfaceEntryScrollRun) surfaceEntryScrollRun += 1
    }
    for (const evt of ["wheel", "touchmove", "keydown", "pointerdown"]) {
      document.addEventListener(evt, disengage, {
        passive: true,
        once: true,
        signal: abort.signal,
      })
    }

    const run = () => {
      if (runId !== surfaceEntryScrollRun) {
        abort.abort()
        return
      }

      const scrollContainer = document.querySelector(
        DEFAULT_CHAT_SCROLL_SELECTOR
      ) as HTMLElement | null
      if (scrollContainer) {
        // Geometry self-guard: if the reader has scrolled away from the bottom,
        // stop — don't drag them back.
        const distanceFromBottom =
          scrollContainer.scrollHeight -
          scrollContainer.scrollTop -
          scrollContainer.clientHeight
        if (
          attempts > 0 &&
          distanceFromBottom > SCROLL_CONSTANTS.DISTANCE_FROM_BOTTOM_TOLERANCE
        ) {
          abort.abort()
          surfaceEntryScrollFrame = undefined
          return
        }
        scrollChatFeedToBottom(scrollContainer)
      }

      attempts += 1
      if (attempts < 36) {
        surfaceEntryScrollFrame = requestAnimationFrame(run)
        return
      }

      abort.abort()
      surfaceEntryScrollFrame = undefined
    }

    surfaceEntryScrollFrame = requestAnimationFrame(run)
  }

  // Mask on BOTH thread and graph switches: the conversations query keeps the
  // previous feed rendered via placeholderData, so without masking a kg change
  // the old graph's messages stay visible (wrong-graph flash) and the late row
  // swap lands at an arbitrary scroll position once the entry pin has retired.
  createEffect(
    () => `${activeKgID()}:${activeThreadId() ?? "main"}`,
    (_key, prevKey) => {
      if (_key !== prevKey && prevKey !== undefined) {
        // A thread we already hold in cache renders instantly from that cache
        // (Linear-style: the cache IS the UI, the network only revalidates).
        // Only an UNCACHED thread gets the skeleton, which masks the previous
        // thread's placeholder feed until this thread's first page lands.
        if (isNewChatSurface() || conversationHistory.hasCachedFeed()) {
          clearTimeout(switchTimer)
          setSwitchingThread(false)
          return
        }
        setSwitchingThread(true)
        // Safety timeout — clear after 2s even if query hangs
        clearTimeout(switchTimer)
        switchTimer = setTimeout(() => setSwitchingThread(false), 2000)
      }
    }
  )
  // Clear switching state once THIS thread's data is in the cache (the feed
  // memo recomputes when the observer receives the first real page; the
  // placeholder pass yields no cache entry and keeps the mask up).
  // Scroll-to-bottom is handled by CustomScrollToBottom scrollOnReady.
  createEffect(
    () => messages(),
    () => {
      if (switchingThread() && conversationHistory.hasCachedFeed()) {
        clearTimeout(switchTimer)
        setSwitchingThread(false)
      }
    }
  )

  // Scroll preservation for "Load more messages" pagination
  const { preserveScrollPosition } = useScrollPreservation({
    containerSelector: ".messages-scroll-view",
    isFetching: conversationHistory.isFetchingNextPage,
  })

  const fetchNextPageWithScrollPreservation = () => {
    if (
      conversationHistory.isLoading() ||
      conversationHistory.isFetchingNextPage() ||
      !conversationHistory.hasNextPage()
    ) {
      return
    }
    preserveScrollPosition()
    fetchNextPage()
  }

  const prefersReducedMotion = useReducedMotion()

  const isComposerFocused = () => {
    const activeElement = document.activeElement
    return (
      activeElement instanceof HTMLElement &&
      !!activeElement.closest(".composer-message-box-row")
    )
  }

  function scrollPendingMessageIntoView(
    pendingId: string,
    behavior?: ScrollBehavior,
    alignFromEitherDirection = false
  ) {
    const runId = ++pendingMessageScrollRun
    let attempts = 0
    const resolvedBehavior =
      behavior ?? (prefersReducedMotion() ? "auto" : "smooth")

    const run = () => {
      if (runId !== pendingMessageScrollRun) return
      const scrollContainer = document.querySelector(
        ".messages-scroll-view"
      ) as HTMLElement | null

      let userMessage = scrollContainer?.querySelector(
        `[data-message-id="${pendingId}"] .items-end`
      ) as HTMLElement | null

      if (!userMessage && scrollContainer && alignFromEitherDirection) {
        const userRows = scrollContainer.querySelectorAll<HTMLElement>(
          ".chat-message-row.is-user"
        )
        userMessage = userRows[userRows.length - 1] ?? null
      }

      if (!scrollContainer || !userMessage) {
        attempts += 1
        if (attempts <= 12) {
          pendingScrollTimeout = setTimeout(
            () => requestAnimationFrame(run),
            50
          )
        }
        return
      }

      const containerRect = scrollContainer.getBoundingClientRect()
      const userMessageRect = userMessage.getBoundingClientRect()

      const currentTopFromTop = userMessageRect.top - containerRect.top
      const desiredTopFromTop = SCROLL_CONSTANTS.USER_MESSAGE_TOP_INSET
      const scrollNeeded = currentTopFromTop - desiredTopFromTop

      if (scrollNeeded > 0 || alignFromEitherDirection) {
        settlePendingMessageSlideUp(
          scrollContainer,
          pendingId,
          resolvedBehavior
        )
      }
    }

    requestAnimationFrame(run)
  }

  // Own the viewport for the duration of the slide-up. Two things routinely
  // interrupt the smooth scroll on a fast reply (short answers, a late usage
  // delta re-finalizing the pair): finalize's anchor-preserving restore runs
  // mid-animation and freezes the prompt wherever it was, and finalize swaps
  // the optimistic pair for the durable one, so the element we started with is
  // gone. So for ~1s: re-resolve the prompt row every frame (the pending pair
  // while it exists, then the newest user row once finalize has replaced it),
  // re-issue the scroll whenever it stalls short of the target, and land it
  // without animation if time runs out. Real user scroll intent aborts
  // immediately — never fight the reader.
  function settlePendingMessageSlideUp(
    scrollContainer: HTMLElement,
    pendingId: string,
    behavior: ScrollBehavior
  ) {
    const runId = pendingMessageScrollRun
    const inset = SCROLL_CONSTANTS.USER_MESSAGE_TOP_INSET
    const SETTLE_WINDOW_MS = 1000
    const STALL_FRAMES = 4
    const startedAt = performance.now()
    let lastScrollTop = scrollContainer.scrollTop
    let stalledFrames = 0
    let aborted = false

    const promptRow = () => {
      const pending = scrollContainer.querySelector<HTMLElement>(
        `[data-message-id="${pendingId}"] .chat-message-row.is-user`
      )
      if (pending) return pending
      const rows = scrollContainer.querySelectorAll<HTMLElement>(
        ".chat-message-row.is-user"
      )
      return rows[rows.length - 1] ?? null
    }

    const targetTop = () => {
      const row = promptRow()
      if (!row) return null
      const delta =
        row.getBoundingClientRect().top -
        scrollContainer.getBoundingClientRect().top -
        inset
      const maxScroll = Math.max(
        0,
        scrollContainer.scrollHeight - scrollContainer.clientHeight
      )
      return {
        delta,
        top: Math.min(
          Math.max(0, scrollContainer.scrollTop + delta),
          maxScroll
        ),
      }
    }

    const issue = (mode: ScrollBehavior) => {
      const target = targetTop()
      if (!target) return
      scrollContainer.scrollTo({ top: target.top, behavior: mode })
    }

    const abort = () => {
      aborted = true
    }
    const abortEvents = ["wheel", "touchstart", "pointerdown"] as const
    for (const name of abortEvents) {
      scrollContainer.addEventListener(name, abort, { passive: true })
    }
    const cleanup = () => {
      for (const name of abortEvents) {
        scrollContainer.removeEventListener(name, abort)
      }
    }

    issue(behavior)

    const tick = () => {
      if (aborted || runId !== pendingMessageScrollRun) {
        cleanup()
        return
      }
      const target = targetTop()
      if (!target || Math.abs(target.delta) <= 2) {
        cleanup()
        return
      }
      if (performance.now() - startedAt > SETTLE_WINDOW_MS) {
        issue("auto")
        cleanup()
        return
      }
      if (Math.abs(scrollContainer.scrollTop - lastScrollTop) < 0.5) {
        stalledFrames += 1
        if (stalledFrames >= STALL_FRAMES) {
          stalledFrames = 0
          issue(behavior)
        }
      } else {
        stalledFrames = 0
      }
      lastScrollTop = scrollContainer.scrollTop
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }

  // The pending id the just-sent prompt was last slid into view for, so the
  // late-mark effect below never slides the same turn twice.
  let slidForPendingId: string | undefined

  // ChatGPT-style slide-up scroll when new message starts streaming
  createEffect(
    () => streamingAssistant()?.pendingMessageId,
    (pendingId, prevPendingId) => {
      if (!pendingId && prevPendingId) {
        setPreserveNewChatSendPosition(false)
        slidForPendingId = undefined
      }
      if (pendingId && !prevPendingId) {
        // Leave the New Chat surface when user sends a message.
        // The real new-agent path assigns its new thread ID before this
        // stream becomes active, so showHome()/isNewChatSurface() are already
        // false here. mainSurface remains "new-chat" until this effect moves
        // it, which makes it the stable signal for first-send intent.
        if (mainSurface() === "new-chat") {
          setPreserveNewChatSendPosition(true)
        }
        setMainSurface("chat")
        // A command-driven send streams under a `remote-<turnID>` id too;
        // the slot's localSend mark is what tells it from another device.
        const { isRemote, slide } = planPendingMessageSlide({
          pendingId,
          localSend: streamingAssistant()?.localSend,
          composerFocused: isComposerFocused(),
        })
        // A LOCAL send is explicit intent to see the new turn, so always
        // slide the just-sent prompt into view — the composer keeps (or
        // regains) focus on every Enter/tap send, and the sticky composer
        // sits outside the scroll view, so scrolling the feed never moves
        // the caret. Only a REMOTE stream detected from another device
        // must keep the viewport steady while the user is typing here:
        // yanking the feed under an unrelated stream fights the reader
        // and the textarea's own keyboard visibility adjustment.
        // A Ditto Code task's thread follows its runs from the send on
        // (MessagesList followStreamTail): nothing is lifted there.
        if (!activeCodeTask() && slide) {
          slidForPendingId = pendingId
          scrollPendingMessageIntoView(
            pendingId,
            isRemote ? "auto" : undefined,
            !isRemote
          )
        }
      }
    }
  )

  // The socket can announce a turn before the send's own acknowledgement
  // marks it as sent from here. The effect above then saw a remote stream
  // and, with the composer focused, left the feed where it was. When the
  // mark arrives for that same turn, slide the prompt into view after all.
  // The same holds when the slot goes straight from one turn to the next one
  // sent from here, without emptying in between: the effect above only acts on
  // a slot that was empty, so this one also watches the pending id.
  createEffect(
    () => {
      const assistant = streamingAssistant()
      return assistant?.localSend ? assistant.pendingMessageId : undefined
    },
    (pendingId) => {
      if (!pendingId || slidForPendingId === pendingId) return
      if (activeCodeTask()) return
      slidForPendingId = pendingId
      scrollPendingMessageIntoView(pendingId, undefined, true)
    },
    { defer: true }
  )

  // With normal column flow, we need to reverse messages for display
  // API returns newest-first, but DOM needs oldest-first for visual top-to-bottom
  const displayMessages = createMemo(() => messages().slice().reverse())
  const isLoading = createMemo(
    () =>
      !isNewChatSurface() &&
      (switchingThread() || conversationHistory.isLoading() || isAuthLoading())
  )
  const hasContentRaw = createMemo(
    () => messages().length > 0 || failedPrompts().length > 0
  )

  // One-way latch: once the feed has loaded content for this thread, stays true
  // until the thread changes. Prevents list unmount flicker and stops scrollOnReady
  // from re-firing during optimistic cache updates. See: #752
  const feedScopeKey = () => `${activeKgID()}:${activeThreadId() ?? "main"}`
  // On a scope switch, compute the latch for the NEW scope in one step instead
  // of reset-then-rearm across two effects. Effect order within a flush is not
  // creation order: the rearm effect could run before the reset, leaving the
  // latch false for a cached thread (its message count and loading state are
  // unchanged, so nothing re-ran the rearm) — scrollOnReady never fired and the
  // thread rendered at scrollTop 0 until something else nudged it.
  const feedReadiness = createMemo(
    (previous?: { scope: string; ready: boolean }) => {
      const scope = feedScopeKey()
      return {
        scope,
        ready:
          (previous?.scope === scope && previous.ready) ||
          (hasContentRaw() && !isLoading()),
      }
    }
  )
  const hasContent = () => feedReadiness().ready || hasContentRaw()
  // First-run setup lives on its own route (/onboarding) now; the feed only
  // ever renders real history.
  const chatDisplayMessages = displayMessages
  // Moving a conversation that was placed in the wrong chat into one of its
  // own, from the divider above it, and carrying out a request that had to
  // wait for its reply.
  const { moveConversation, queuedMove, moveConversationFrom } =
    useHeldConversationMove({
      messages: chatDisplayMessages,
      streaming: () => !!streamingAssistant(),
      uid: () => authUser()?.uid,
      kgID: activeKgID,
      threadId: activeThreadId,
      refetch: () => void conversationHistory.refetch(),
    })
  // Threads are folded into the agent's main chat (DITTO-2110): its other
  // chats are pills in the timeline, and one opened from a pill says so and
  // leads back. Off, nothing here is fetched or drawn.
  const foldThreadsEnabled = useFeature(FLAG_FOLD_THREADS)
  const surfaceCoordinator = useSurfaceCoordinator()
  // The agent whose main chat is on screen, or "" on any other thread. A
  // thread id is not an agent id: an agent's main thread can have its own.
  // A Space's Main is its own agent (`main:<kg>`), never personal Main.
  const foldedAgentID = createMemo(() => {
    const active = activeThreadId()
    if (active === null || active === MAIN_SESSION_ID)
      return (
        sidebarAgents().find((candidate) => candidate.kind === "main")?.id ??
        // Personal Main is "main"; a Space's waits for its agent to load.
        (activeKgID() ? "" : MAIN_SESSION_ID)
      )
    const agent = sidebarAgents().find(
      (candidate) =>
        candidate.mainThreadId === active ||
        (!candidate.mainThreadId && candidate.id === active)
    )
    if (agent) return agent.id
    const session = sessions().find((candidate) => candidate.id === active)
    return session?.threadKind === "main" && session.agentId
      ? session.agentId
      : ""
  })
  const agentAllThreads = useChatAgentAllThreads(
    foldedAgentID,
    () => activeKgID() ?? "",
    // Not before the graph resolves: an unresolved graph reads as personal.
    () =>
      foldThreadsEnabled() &&
      mainSurface() === "chat" &&
      activeKgID() !== undefined
  )
  const foldedThreads = createMemo<FoldedThreadMarker[]>(() =>
    foldThreadsEnabled() && foldedAgentID()
      ? foldedThreadMarkers(queryData(agentAllThreads)?.items ?? [])
      : []
  )
  const [openedFromPill, setOpenedFromPill] = createSignal<{
    threadId: string
    mainThreadId: string
  } | null>(null)
  const openFoldedThread = (threadId: string): void => {
    const thread = queryData(agentAllThreads)?.items.find(
      (item) => item.id === threadId
    )
    if (thread) registerThreadMetadata(thread)
    setOpenedFromPill({
      threadId,
      mainThreadId: activeThreadId() ?? MAIN_SESSION_ID,
    })
    surfaceCoordinator.openThread(threadId)
  }
  // Opening another chat forgets where this one was opened from. A null id
  // is not that: a sessions refresh resets it for a moment. The origin is
  // only ever shown on its own chat, and its Back leads to that chat's agent.
  createEffect(activeThreadId, (current, previous) => {
    const origin = openedFromPill()
    if (
      origin &&
      previous !== undefined &&
      current !== null &&
      current !== origin.threadId
    )
      setOpenedFromPill(null)
  })
  // The empty state waits for the pills lookup, or it flashes before them.
  const foldedLookupPending = () =>
    foldThreadsEnabled() &&
    mainSurface() === "chat" &&
    activeKgID() !== undefined &&
    foldedAgentID() !== "" &&
    agentAllThreads.isPending
  const foldedThreadOrigin = createMemo(() => {
    const origin = openedFromPill()
    return foldThreadsEnabled() &&
      origin &&
      origin.threadId === activeThreadId()
      ? origin
      : null
  })
  const backToMainChat = (): void => {
    const origin = openedFromPill()
    setOpenedFromPill(null)
    if (!origin || origin.mainThreadId === MAIN_SESSION_ID)
      surfaceCoordinator.openMainAgent()
    else surfaceCoordinator.openThread(origin.mainThreadId)
  }
  // The way back: a chat created by a move says where it came from, above its
  // first message, and offers to return there.
  const movedFrom = createMemo(() =>
    movedFromOrigin(
      activeThreadId(),
      sessions(),
      resolveMainAgentIdentity(activeKgID(), sidebarAgents(), sessions())
    )
  )
  const collectedAttentionCards = createMemo<{
    cards: AttentionCard[]
    freshCardIDs: string[]
    answers: { uiId: string; label: string; response: string }[]
  }>(() => {
    if (!hasGenUICardSurface())
      return { cards: [], freshCardIDs: [], answers: [] }
    const cards: AttentionCard[] = []
    const freshCardIDs: string[] = []
    const collect = (
      messageID: string,
      parts: readonly ContentV2[],
      fresh = false
    ) => {
      parts.forEach((part, index) => {
        if (part.type !== "tool_result") return
        const output = part.toolCallResponse?.output
        const match = matchGenerativeCard(output)
        if (!match || !canOwnAttentionDeckSlot(match)) return
        const metadata = generativeCardMetadata(match)

        const toolCallID = part.toolCallResponse?.id
        const id = `${messageID}:${toolCallID || part.id || index}:${match.kind}`
        const fingerprint = `${match.kind}:${output ?? ""}`
        const cached = attentionCardCache.get(id)
        if (cached?.fingerprint === fingerprint) {
          cards.push(cached.card)
          return
        }

        // Chat chips and the sent bubble's provenance chip address cards by
        // uiId; only this collector knows the deck id they map to.
        const uiId = (match.record as { uiId?: unknown }).uiId
        if (typeof uiId === "string") {
          registerGenUIDeckCard(uiId, id, metadata.title)
        }

        // Key the notification by uiId: one message identity churns through
        // optimistic → streaming → persisted ids, and keying by message id
        // stacked a duplicate row for each identity of the same card.
        const notificationID = `genui:${typeof uiId === "string" ? uiId : id}`
        if (!metadata.complete) {
          upsertNotification({
            id: notificationID,
            kind: "gen_ui",
            title: metadata.title,
            body: metadata.status,
            timestamp: Date.now(),
            cardUI: typeof uiId === "string" ? uiId : undefined,
          })
        } else {
          removeNotification(notificationID)
        }

        const card: AttentionCard = {
          id,
          kind: match.kind,
          uiId: typeof uiId === "string" ? uiId : undefined,
          sizeHint: genUICardSize(match.record),
          metadata: () => metadata,
          render: (controls) =>
            renderGenerativeCard(output, {
              toolCallId: toolCallID,
              placement: "deck",
              onResponseSubmitted: ({ label }) => {
                // Submitting resolves the card: the modal closes over the
                // conversation and the receipt is the confirmation. Its
                // notification is answered, so it stops counting as unread.
                controls.resolve({
                  title: "Sent to Ditto",
                  detail: `${metadata.title} · ${label}`,
                })
                removeNotification(notificationID)
              },
            }),
        }
        attentionCardCache.set(id, { fingerprint, card })
        cards.push(card)
        if (fresh && !metadata.complete && card.sizeHint !== "inline") {
          freshCardIDs.push(id)
        }
      })
    }

    const answers: { uiId: string; label: string; response: string }[] = []
    const mountedAt = cardCollectorMountedAt
    for (const message of chatDisplayMessages()) {
      // "Fresh" = the turn landed after this surface mounted. History
      // hydration (and reloads) predate the mount, so they never pop a
      // modal; a turn answered live does, however the sim or backend times
      // its stream.
      const at =
        message.timestamp instanceof Date
          ? message.timestamp.getTime()
          : new Date(message.timestamp).getTime()
      collect(message.id, message.output ?? [], at > mountedAt)
      // The backend stamps a2ui on the text part that answered a card
      // (backend#2224); harvesting it here is what makes "You answered"
      // survive a reload.
      for (const part of message.input ?? []) {
        if (part.a2ui?.uiId && part.content) {
          answers.push({
            uiId: part.a2ui.uiId,
            label: part.a2ui.actionLabel ?? "",
            response: part.content,
          })
        }
      }
    }
    const streaming = streamingAssistant()
    if (streaming) collect(streaming.pendingMessageId, streaming.output, true)
    return { cards, freshCardIDs, answers }
  })
  // Streaming rebuilds the answers array on every token; re-register only
  // when the answers themselves change.
  createEffect(
    () => JSON.stringify(collectedAttentionCards().answers),
    (serialized) => {
      const answers = JSON.parse(serialized) as ReturnType<
        typeof collectedAttentionCards
      >["answers"]
      for (const { uiId, label, response } of answers) {
        registerGenUIAnswer(uiId, { label, response })
      }
    }
  )
  const generatedAttentionCards = () => collectedAttentionCards().cards
  const freshAttentionCardIDs = () => collectedAttentionCards().freshCardIDs
  const attentionCards = createMemo<AttentionCard[]>(() =>
    generatedAttentionCards()
  )

  // A fresh card pops open so the user can fill it out or dismiss on the
  // spot. Closing one is a decision that sticks (the set remembers by uiId,
  // which survives the optimistic → persisted message-id churn). Inline-size
  // cards are exempt: they are already fully interactive in the bubble.
  const autoOpenedCardIDs = new Set<string>()
  createEffect(
    () =>
      [freshAttentionCardIDs(), attentionCards(), openCardModalID()] as const,
    ([freshIDs, cards, openModalID]) => {
      let modalOpened = !!openModalID
      for (const id of freshIDs) {
        const card = cards.find((candidate) => candidate.id === id)
        if (!card) continue
        const key = card.uiId ?? card.id
        if (autoOpenedCardIDs.has(key)) continue
        autoOpenedCardIDs.add(key)
        if (!modalOpened) {
          openCardModal(card.id)
          modalOpened = true
        }
      }
    }
  )

  // Search-card sessions no longer get a deck entry. They used to render the
  // session's conversation inside the drawer, so a Search turn appeared there
  // as a prompt-and-response transcript rather than a card — the drawer is for
  // Gen UI, and Search owns its own panel now. The gen_ui results from those
  // turns still stack here via generatedAttentionCards.

  const showLoadingSkeleton = createMemo(
    () =>
      !isNewChatSurface() &&
      (switchingThread() ||
        ((conversationHistory.isLoading() || isAuthLoading()) && !hasContent()))
  )

  // Backroom can revoke the experiment while the app is open. Return to the
  // stable chat surface immediately so a stale module-level Cards selection
  // cannot leave the conversation hidden.
  //
  // The pane is now shared: it holds Gen UI cards AND the full-screen
  // notification inbox. Revoking gen_ui must therefore only reclaim it when
  // nothing else can fill it — gated on gen_ui alone, this effect slammed the
  // pane shut on every render for a notifications-only user, so "View all"
  // opened and closed in the same tick and the surface never appeared.
  createEffect(
    () =>
      [
        featuresQuery.status === "success" && !hasNotificationsSurface(),
        cardSurfaceView(),
      ] as const,
    ([reclaimChat, surfaceView]) => {
      if (reclaimChat) {
        if (surfaceView === "cards") returnToRegularConversation()
        else showChat()
      }
    }
  )

  // Main surfaces are first-class views, not side effects of the chat feed.
  // A cold reload starts on "new-chat", but durable failed prompts must win over
  // that empty surface so a refresh can never hide the user's retry controls.
  const showHome = createMemo(
    () => isNewChatSurface() && !isLoading() && failedPrompts().length === 0
  )
  // Identity of the transcript on screen. Doubles as the reset key for the
  // fresh-load scroll and as the key the leave-and-return position is filed
  // under. Account scope is load-bearing because the remembered snapshot is
  // module-level and can otherwise survive a sign-out/account switch into the
  // same graph + thread identifiers.
  const feedKey = createMemo(
    () =>
      `${authUser()?.uid ?? ""}:${activeKgID()}:${activeThreadId() ?? "main"}`
  )
  createEffect(feedKey, (key) => {
    setActiveChatFeedKey(key)
  })
  onCleanup(() => setActiveChatFeedKey(null))

  const showFiles = createMemo(() => mainSurface() === "files")
  const showStudio = createMemo(() => mainSurface() === "studio")
  const showFriends = createMemo(() => mainSurface() === "friends")
  const showTemporary = createMemo(() => mainSurface() === "temporary")
  const showBrowser = browserOpen
  const showSettings = createMemo(() => mainSurface() === "settings")
  const showConfiguration = createMemo(
    () => mainSurface() === "ai" || mainSurface() === "connections"
  )
  const showArchive = createMemo(() => mainSurface() === "archived")
  const showAgentTasks = createMemo(() => mainSurface() === "agent-tasks")
  const showMemories = createMemo(() => mainSurface() === "memories")
  const activeScrollToBottomControl = createMemo<ScrollToBottomControl | null>(
    () => {
      // Temporary Chats own their own scroller; while that surface is up its
      // control is the one the composer shelf should show.
      if (mainSurface() === "temporary") return temporaryChatScrollControl()
      const control = connectorDittoSession()
        ? connectorScrollToBottomControl()
        : mainScrollToBottomControl()
      if (!control) return null

      // The Cards drawer overlays the chat surface, so mainSurface() still
      // reads "chat" while it is open — "Jump to latest" was floating over a
      // card deck that has no conversation to jump within.
      const isConversationVisible =
        (mainSurface() === "chat" || mainSurface() === "new-chat") &&
        cardSurfaceView() !== "cards" &&
        !showHome() &&
        showComposer()

      return {
        ...control,
        visible: control.visible && isConversationVisible,
      }
    }
  )
  const activeLoadOlderMessagesControl = createMemo<LoadOlderMessagesControl>(
    () => {
      const isConversationVisible =
        mainSurface() === "chat" && !showHome() && hasContent()

      return {
        visible:
          isConversationVisible &&
          mainFeedAtTop() &&
          conversationHistory.hasNextPage(),
        isLoading: conversationHistory.isFetchingNextPage(),
        label: t(msg("Load older messages")),
        description: t(
          msg(
            "Loads earlier messages while keeping your current reading position."
          )
        ),
        activate: fetchNextPageWithScrollPreservation,
      }
    }
  )

  createEffect(
    () =>
      [
        props.onScrollToBottomControlChange,
        activeScrollToBottomControl(),
      ] as const,
    ([notify, control]) => {
      notify?.(control)
    }
  )

  createEffect(
    () =>
      [
        props.onLoadOlderMessagesControlChange,
        activeLoadOlderMessagesControl(),
      ] as const,
    ([notify, control]) => {
      notify?.(control)
    }
  )

  onCleanup(() => {
    props.onScrollToBottomControlChange?.(null)
    props.onLoadOlderMessagesControlChange?.(null)
  })

  createEffect(
    () => mainSurface(),
    (surface, previousSurface) => {
      if (surface !== "chat") setPreserveNewChatSendPosition(false)
      if (
        surface === "chat" &&
        previousSurface !== undefined &&
        previousSurface !== "chat" &&
        previousSurface !== "new-chat"
      ) {
        pinChatToBottomAfterSurfaceEntry()
      }
    }
  )

  // Scroll to bottom when dismissing the New Chat surface.
  createEffect(showHome, (showing, prev) => {
    if (prev === true && showing === false) {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          // Read at execution time: the active thread ID can hide the home
          // surface just before the streaming effect marks this as a send.
          if (preserveNewChatSendPosition()) {
            return
          }
          scrollChatFeedToBottom()
        })
      })
    }
  })

  // Slide-up scroll when switching threads mid-stream (bottom scroll is handled
  // by the switchingThread effect once the new thread's messages render).
  createEffect(
    () => activeThreadId(),
    (_id, prevId) => {
      if (_id !== prevId) {
        const pendingId = streamingAssistant()?.pendingMessageId
        if (pendingId && !preserveNewChatSendPosition() && !activeCodeTask()) {
          scrollPendingMessageIntoView(pendingId)
        }
      }
    }
  )

  // Scroll the summarizing indicator into view when it first appears
  createEffect(
    () => liveMode.isSummarizing(),
    (isSummarizing) => {
      if (isSummarizing) {
        requestAnimationFrame(() => {
          const el = document.querySelector(
            ".messages-scroll-view"
          ) as HTMLElement | null
          const behavior = prefersReducedMotion() ? "auto" : "smooth"
          el?.scrollTo({ top: el.scrollHeight, behavior })
        })
      }
    }
  )

  // Auto-clear the summarizing indicator when new messages arrive.
  // Track the newest message's ID rather than array length because the
  // conversation query uses a fixed page size — new items push old ones
  // off the page, keeping the count constant and preventing the old
  // length-based check from ever firing.
  createEffect(
    () => messages()[0]?.id,
    (id, prevId) => {
      if (liveMode.isSummarizing() && prevId !== undefined && id !== prevId) {
        liveMode.clearSummarizing()
      }
    }
  )

  let feedRoot: HTMLDivElement | undefined
  const composerSpaces = {
    sessionId: "",
    native: 0,
    nativeNatural: 0,
    private: 0,
  }
  createEffect(
    () =>
      [
        connectorChatSession()?.id,
        connectorDittoSession()?.id,
        isDesktop(),
      ] as const,
    ([sessionId]) => {
      if (!sessionId || !feedRoot) return
      if (composerSpaces.sessionId !== sessionId) {
        composerSpaces.sessionId = sessionId
        composerSpaces.native = 0
        composerSpaces.nativeNatural = 0
        composerSpaces.private = 0
      }
      const root = feedRoot
      const measured = new Set<Element>()
      const measure = () => {
        const bottom = root.getBoundingClientRect().bottom
        const destination = root.querySelector<HTMLElement>(
          ".connector-destination-shelf"
        )
        if (destination) {
          if (!measured.has(destination)) {
            measured.add(destination)
            observer.observe(destination)
          }
          root.style.setProperty(
            "--connector-destination-space",
            `${Math.ceil(destination.getBoundingClientRect().height) + 16}px`
          )
        }
        let nativeContent = 0
        let privateContent = 0
        const regions = root.querySelectorAll<HTMLElement>(
          ".connector-composer > *, .primary-compose-shell .composer-form-body, .primary-compose-shell .connector-private-context-label"
        )
        for (const region of regions) {
          const isPrivate = !!region.closest(".primary-compose-shell")
          if (isPrivate !== !!connectorDittoSession()) continue
          if (!measured.has(region)) {
            measured.add(region)
            observer.observe(region)
          }
          const rect = region.getBoundingClientRect()
          if (!rect.width || !rect.height) continue
          const position = getComputedStyle(region).position
          if (position === "absolute" || position === "fixed") continue
          // Only reserve the context deck when it actually has content. The idle
          // deck is invisible and must not leave a blank shelf above the input.
          const deck = region.querySelector<HTMLElement>(
            '.composer-context-deck[data-layout="context"], .composer-context-deck[data-layout="model"]'
          )
          const deckSpace =
            isDesktop() &&
            deck &&
            getComputedStyle(deck).visibility !== "hidden"
              ? deck.getBoundingClientRect().height + 8
              : 8
          const height = Math.ceil(bottom - rect.top + deckSpace)
          if (isPrivate) privateContent = Math.max(privateContent, height)
          else nativeContent = Math.max(nativeContent, height)
        }
        const nativeComposer = root.querySelector<HTMLElement>(
          ".connector-composer"
        )
        const nativeBounds = nativeComposer?.getBoundingClientRect()
        if (nativeComposer && !measured.has(nativeComposer)) {
          measured.add(nativeComposer)
          observer.observe(nativeComposer)
        }
        // The idle state removes its destination shelf padding. Measuring that
        // short state as the natural focused height makes the first focus paint
        // overlap 64px too far, then jump when ResizeObserver publishes 121px.
        const expandedNativeDock =
          nativeComposer?.parentElement &&
          Number.parseFloat(
            getComputedStyle(nativeComposer.parentElement).minHeight
          ) >= 188
        if (
          expandedNativeDock &&
          nativeComposer &&
          nativeBounds?.width &&
          nativeBounds.height
        ) {
          const style = getComputedStyle(nativeComposer)
          const outerHeight =
            nativeBounds.height +
            Number.parseFloat(style.marginTop) +
            Number.parseFloat(style.marginBottom)
          composerSpaces.nativeNatural = Math.ceil(outerHeight)
          nativeContent = Math.max(nativeContent, composerSpaces.nativeNatural)
        }
        if (composerSpaces.nativeNatural)
          root.style.setProperty(
            "--connector-native-natural-space",
            `${composerSpaces.nativeNatural}px`
          )
        // Keep both destinations' measured heights across a toggle while
        // allowing a changed draft to replace its previous measurement.
        if (nativeContent) composerSpaces.native = nativeContent
        if (privateContent) composerSpaces.private = privateContent
        const reserved = Math.max(
          isDesktop() ? 86 : 64,
          composerSpaces.native,
          composerSpaces.private
        )
        root.style.setProperty("--connector-composer-space", `${reserved}px`)
      }
      const observer = new ResizeObserver(measure)
      const mutations = new MutationObserver(measure)
      mutations.observe(root, { childList: true, subtree: true })
      untrack(measure)
      return () => {
        observer.disconnect()
        mutations.disconnect()
        root.style.removeProperty("--connector-composer-space")
        root.style.removeProperty("--connector-destination-space")
        root.style.removeProperty("--connector-native-natural-space")
      }
    }
  )

  return (
    <div
      ref={(element) => {
        feedRoot = element
      }}
      class={[
        "chat-feed-container",
        {
          "has-inline-connector":
            !!connectorChatSession() || !!localSelection(),
          "is-private-connector": !!connectorDittoSession(),
        },
      ]}
    >
      {/*
        Coarse, polite status announcer. The transcript itself is held quiet
        during streaming via aria-busy on the role="log" container (so screen
        readers aren't spammed token-by-token); this region gives one calm cue
        when a response starts/finishes — "announce important events at a
        comfortable pace".
      */}
      <div class="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {liveMode.isSummarizing() ? (
          <T>Summarizing the conversation…</T>
        ) : streamingAssistant() ? (
          <T>Ditto is responding…</T>
        ) : (
          ""
        )}
      </div>
      <div class="chat-feed-surface-stack">
        <Switch>
          <Match
            when={
              localSelection() &&
              (mainSurface() === "chat" || mainSurface() === "new-chat")
            }
          >
            <Loading fallback={<ConnectorChatSkeleton />}>
              <LocalChatSurface surface={ConnectorChatSurface} />
            </Loading>
          </Match>
          {/*
            Each surface gets its OWN <Suspense> so that a cold/pending query read
            inside it suspends only THIS region — not the single app-wide
            <Suspense fallback={<AppSkeleton/>}> at FullApp.tsx:426. Without these
            inner boundaries, any descendant re-entering `pending` tore down the
            whole shell (incl. #main-content), losing scroll position AND input
            focus across every surface at once (the recurring app-wide regression).
            SettingsSurface already has its own boundary via LazyShow.
          */}
          <Match when={showFiles()}>
            <Loading fallback={<SurfaceSkeleton />}>
              <FilesSurface />
            </Loading>
          </Match>

          <Match when={showStudio()}>
            <Loading fallback={<SurfaceSkeleton />}>
              <StudioEntrySurface />
            </Loading>
          </Match>

          <Match when={showFriends()}>
            <Loading fallback={<SurfaceSkeleton />}>
              <FriendsSurface />
            </Loading>
          </Match>

          <Match when={showTemporary()}>
            <Loading fallback={<SurfaceSkeleton />}>
              <TemporaryChatSurface />
            </Loading>
          </Match>

          <Match when={showSettings()}>
            {/* Belt-and-suspenders boundary matching the sibling surfaces:
                LazyShow provides the inner Settings boundary, but nothing else
                stands between SettingsSurface and the app-wide AppSkeleton. */}
            <Loading fallback={<SettingsSkeleton />}>
              <AccountSurface settingsSurface={<SettingsSurface />} />
            </Loading>
          </Match>

          <Match when={showConfiguration()}>
            <Loading fallback={<SettingsSkeleton />}>
              <section
                class="depth-surface settings-surface"
                data-main-surface={mainSurface()}
              >
                <div class="settings-detail">
                  <SettingsSurface
                    space={mainSurface() === "ai" ? "ai" : "connections"}
                  />
                </div>
              </section>
            </Loading>
          </Match>

          <Match when={showArchive()}>
            <section
              class="depth-surface settings-surface"
              data-main-surface="archived"
            >
              <header class="depth-header navigation-space-header">
                <h1 class="settings-depth-title">
                  <T>Archived conversations</T>
                </h1>
              </header>
              <div class="settings-detail overflow-auto">
                <LazyShow
                  load={() =>
                    import("@/components/modals/Settings/ArchivedTabContent")
                  }
                  cacheKey="archived-conversations-surface"
                  fallback={<SettingsSkeleton />}
                >
                  {(ArchiveContent) => <ArchiveContent />}
                </LazyShow>
              </div>
            </section>
          </Match>

          <Match when={showAgentTasks()}>
            <Loading fallback={<AgentTasksSkeleton />}>
              <Show
                when={agentTasksView() === "code"}
                fallback={<AgentTasksSurface />}
              >
                <CodeSurface />
              </Show>
            </Loading>
          </Match>

          <Match when={showMemories()}>
            <Loading fallback={<MemoriesSkeleton />}>
              <MemoriesSurface />
            </Loading>
          </Match>

          {/* Native connector chat: a connector-backed external thread whose
              per-message endpoint has rows renders the dedicated 1:1 view.
              Own <Suspense> per the surface-boundary rule, so a cold read here
              can never reach the app-wide AppSkeleton and remount
              #main-content. While the messages query is still deciding, hold
              the surface skeleton instead of flashing the legacy cards. */}
          <Match when={connectorChatSession()}>
            <Loading fallback={<ConnectorChatSkeleton />}>
              <Show
                when={connectorDecision() === "native"}
                fallback={<ConnectorChatSkeleton />}
              >
                <ConnectorChatSurface
                  session={mountedConnectorSession()}
                  titleQualifier={connectorTitleQualifier()}
                  onOpenDittoChat={() =>
                    openConnectorDittoChat(mountedConnectorSession().id)
                  }
                  privateMode={!!connectorDittoSession()}
                  onScrollControlChange={setConnectorScrollToBottomControl}
                  externalDestinationToggle
                  privatePendingMessageId={
                    streamingAssistant()?.pendingMessageId
                  }
                  hasOlderPrivateMessages={conversationHistory.hasNextPage()}
                  isLoadingOlderPrivateMessages={conversationHistory.isFetchingNextPage()}
                  onLoadOlderPrivateMessages={fetchNextPage}
                  privateMessages={connectorPrivateHistoryMessages(
                    chatDisplayMessages()
                  )}
                  renderPrivateMessage={(message) => (
                    <MessageRow
                      message={message}
                      streamingAssistant={streamingAssistant()}
                      userAvatarSrc={userAvatarSrc()}
                      resolveSender={resolveSenderTag()}
                      actorUID={authUser()?.uid}
                      kgID={activeKgID()}
                      canModerate={canModerateActiveGraph()}
                      genUIEnabled={genUIEnabled()}
                      workflowFromChat={false}
                      workflowSuggestions={false}
                      latestMessageId={chatDisplayMessages().at(-1)?.id}
                    />
                  )}
                />
              </Show>
            </Loading>
          </Match>

          <Match when={true}>
            <div
              class={hasNotificationsSurface() ? "chat-card-stage" : "contents"}
            >
              {/*
                One expression owns the whole class string. A dynamic `class`
                compiles to `el.className = …`, which wipes anything `classList`
                added; classList then diffs against its own last value and skips
                re-adding a key that did not change. So `is-active` — true from
                first paint — was dropped the moment the gen_ui flag resolved
                and flipped this class from "contents" to the layer, leaving an
                opacity:0 transcript over an empty stage: a black chat feed.
              */}
              <div
                class={
                  // The stage and this layer must use the SAME predicate as the
                  // surface's own <Show>: they are what makes the pane a stack
                  // rather than a column. Gated on gen_ui alone, a
                  // notifications-only user got the surface rendered UNDER a
                  // still-active transcript, so "View all" hid the composer and
                  // otherwise appeared to do nothing.
                  !hasNotificationsSurface()
                    ? "contents"
                    : cardSurfaceView() === "chat"
                      ? "chat-transcript-layer is-active"
                      : "chat-transcript-layer"
                }
                aria-hidden={
                  hasNotificationsSurface() && cardSurfaceView() === "cards"
                    ? "true"
                    : "false"
                }
                inert={
                  hasNotificationsSurface() && cardSurfaceView() === "cards"
                }
              >
                <Show when={connectorDittoSession()}>
                  {(session) => (
                    <ConnectorDittoContextBar
                      session={session()}
                      onBack={closeConnectorDittoChat}
                    />
                  )}
                </Show>
                <Show when={activeCodeTask()?.jobId}>
                  {(jobId) => (
                    <Loading fallback={null}>
                      <CodeTaskBar jobId={jobId()} />
                    </Loading>
                  )}
                </Show>
                <CustomScrollToBottom
                  class={cn(
                    "messages-container",
                    showHome() && "home-surface-active"
                  )}
                  scrollViewClassName="messages-scroll-view"
                  scrollOnReady={feedReadiness().ready && !showHome()}
                  skipReadyScroll={preserveNewChatSendPosition()}
                  resetKey={feedKey()}
                  resumeReadingPosition={() => takeChatSurfaceReturn(feedKey())}
                  isStreaming={!!streamingAssistant()}
                  externalScrollControl
                  onScrollControlChange={setMainScrollToBottomControl}
                  onAtTopChange={setMainFeedAtTop}
                  overlay={(controls) => (
                    <ChatTimePositionBar
                      {...controls}
                      olderMessages={() => ({
                        available:
                          conversationHistory.hasNextPage() &&
                          !conversationHistory.isFetchingNextPage(),
                        activate: fetchNextPageWithScrollPreservation,
                      })}
                    />
                  )}
                  style={{
                    // opacity: messagesVisible() ? 1 : 0,
                    transition: UI_CONSTANTS.OPACITY_TRANSITION,
                  }}
                  role="log"
                  aria-label={t(msg("Chat messages"))}
                >
                  {/*
                Inner boundary for the message list so a conversation-history
                re-suspend repaints only the messages (ConversationSkeleton) and
                never the composer below — the composer subtree stays mounted, so
                the user keeps focus and caret while typing. Also keeps any such
                suspend off the app-wide AppSkeleton boundary.
              */}
                  <Loading fallback={<ConversationSkeleton />}>
                    <Switch>
                      <Match when={showLoadingSkeleton()}>
                        <ConversationSkeleton />
                      </Match>

                      <Match when={showHome() && !activeThreadId()}>
                        <HomeSurface />
                      </Match>

                      {/* Failed cold load: no rendered messages to fall back on, so
                      surface a retryable error instead of an empty state. Gated
                      on !hasContent() so a failed BACKGROUND refetch never
                      clears an already-rendered message list. */}
                      <Match
                        when={conversationHistory.isError() && !hasContent()}
                      >
                        <ErrorState
                          class="flex-1"
                          title={t(msg("Couldn't load this conversation"))}
                          message={t(
                            msg(
                              "Something went wrong while loading your messages. Check your connection and try again."
                            )
                          )}
                          onRetry={() => void conversationHistory.refetch()}
                        />
                      </Match>

                      {/* A main chat whose only history is folded chats still
                          shows their pills (DITTO-2110), not the empty state. */}
                      <Match
                        when={
                          !hasContent() &&
                          foldedThreads().length === 0 &&
                          !foldedLookupPending() &&
                          activeThreadId()
                        }
                      >
                        <ThreadEmptyState />
                      </Match>

                      <Match
                        when={
                          !hasContent() &&
                          foldedThreads().length === 0 &&
                          !foldedLookupPending() &&
                          chatDisplayMessages().length === 0
                        }
                      >
                        <ThreadEmptyState />
                      </Match>

                      <Match
                        when={
                          hasContent() ||
                          chatDisplayMessages().length > 0 ||
                          foldedThreads().length > 0
                        }
                      >
                        {/* ServerMessages are oldest-first for display. Pagination
                            is owned by the fixed header shelf so it can reveal at
                            the same boundary where the reader encounters it. */}
                        {/* User messages are stable DOM, assistant messages swap between streaming/finalized */}
                        {/* Wrapper provides bottom padding for swipe affordance above sticky SendMessage */}
                        <MessagesList
                          resetKey={`${activeKgID()}:${activeThreadId() ?? "main"}`}
                          messages={chatDisplayMessages()}
                          failedPrompts={failedPrompts()}
                          streamingAssistant={streamingAssistant()}
                          userAvatarSrc={userAvatarSrc()}
                          ownerName={ownerName()}
                          resolveSender={resolveSenderTag()}
                          actorUID={authUser()?.uid}
                          kgID={activeKgID()}
                          canModerate={canModerateActiveGraph()}
                          genUIEnabled={genUIEnabled()}
                          workflowFromChat={workflowFromChatEnabled()}
                          workflowSuggestions={
                            workflowFromChatEnabled() &&
                            workflowSuggestionsEnabled()
                          }
                          sessionId={activeAgentID()}
                          isStreaming={!!streamingAssistant()}
                          followStreamTail={
                            !!activeCodeTask() ||
                            !!parseInferenceContext(
                              streamingAssistant()?.sourceContext
                            )
                          }
                          isSummarizing={liveMode.isSummarizing()}
                          compactions={
                            hasMobileCompactionDrawer()
                              ? []
                              : threadCompaction.entries()
                          }
                          liveCompaction={
                            hasMobileCompactionDrawer()
                              ? null
                              : threadCompaction.live()
                          }
                          hasEarlierMessages={
                            conversationHistory.hasNextPage() ||
                            conversationHistory.hasUnrevealedPages()
                          }
                          movingConversationPairId={moveConversation.movingPairId()}
                          queuedConversationPairId={queuedMove()?.id ?? null}
                          onMoveConversation={moveConversationFrom}
                          movedFrom={movedFrom()}
                          foldedThreads={foldedThreads()}
                          onOpenFoldedThread={openFoldedThread}
                          foldedThreadOrigin={foldedThreadOrigin() !== null}
                          onBackToMainChat={backToMainChat}
                          movingConversationBack={moveConversation.movingBack()}
                          onMoveConversationBack={() =>
                            void moveConversation.moveBack()
                          }
                          retryAvailable={chatSocket.supports(
                            CHAT_FAILED_TURN_RETRY_CAPABILITY
                          )}
                          onRetryFailed={retryFailedPrompt}
                          onDismissFailed={dismissFailedPrompt}
                        />
                      </Match>
                    </Switch>
                  </Loading>
                </CustomScrollToBottom>
              </div>
              <Show
                when={
                  hasNotificationsSurface() && cardSurfaceView() === "cards"
                }
              >
                {/* The old Cards drawer slot, repurposed: full-screen
                    Notifications (Aug 28 redesign — swipe deck removed). The
                    same inner Suspense keeps any cold read here off the
                    app-wide AppSkeleton boundary; see AGENTS.md. Mounted only
                    while it owns the pane — an always-mounted copy doubled
                    every list the popover rendered. */}
                <Loading fallback={<SurfaceSkeleton />}>
                  <NotificationsSurface onDone={returnToRegularConversation} />
                </Loading>
              </Show>
              {/* Gen UI renders as a modal over the live conversation — a
                  chip, a provenance chip, or a notification row opens the one
                  card it points at without leaving the chat. */}
              <Show when={genUIEnabled()}>
                <GenUICardModal cards={attentionCards()} />
              </Show>
            </div>
          </Match>
        </Switch>
      </div>

      <Show when={keepComposerMounted()}>
        {/* Primary navigation lives in the mobile drawer. Keep the composer
            mounted while returning to the directory so its draft survives. */}
        <footer
          class={[
            "mobile-command-region",
            { "is-composer-hidden": !showComposer() },
          ]}
          aria-hidden={showComposer() ? undefined : "true"}
          aria-label={t(msg("Ditto commands"))}
        >
          <Show when={keepComposerMounted()}>
            <div
              class={["primary-compose-shell", { hidden: !showComposer() }]}
              aria-hidden={showComposer() ? undefined : "true"}
            >
              <Show when={connectorDittoSession()}>
                <span class="connector-private-context-label">
                  {t(msg("Private · thread included as context"))}
                </span>
              </Show>
              <Loading
                fallback={
                  <div class="h-[68px] w-full animate-pulse rounded-xl bg-muted/40" />
                }
              >
                {props.sendMessage}
              </Loading>
            </div>
          </Show>
        </footer>
      </Show>
      <Show when={connectorChatSession()}>
        {(session) => (
          <div class="connector-destination-shelf">
            <ConnectorDestinationToggle
              session={session()}
              privateMode={!!connectorDittoSession()}
              onThread={closeConnectorDittoChat}
              onDitto={() => openConnectorDittoChat(session().id)}
            />
          </div>
        )}
      </Show>
      <Show when={showBrowser()}>
        <Portal>
          <BrowserSurface />
        </Portal>
      </Show>
    </div>
  )
}

/**
 * Names the agent behind every in-progress line in the feed ("Ditto is
 * thinking…", DITTO-1996) for the rows below it.
 */
const ChatFeed: Component<ChatFeedProps> = (props) => {
  const { activeThreadId, sessions, sidebarAgents } = useThreads()
  const activeKgID = useActiveGraphKgID()
  const thinkingName = createMemo(() =>
    thinkingAgentName(
      activeThreadId(),
      sessions(),
      sidebarAgents(),
      activeKgID()
    )
  )
  return (
    <ThinkingAgentNameContext value={thinkingName}>
      <ChatFeedSurface {...props} />
    </ThinkingAgentNameContext>
  )
}

export default ChatFeed

// ============================================================================
// Subcomponents
// ============================================================================

const SettingsSurface: Component<{ space?: NavigationSpace }> = (props) => {
  const t = useT()
  const modal = useModal()

  const closeSettingsSurface = (entry: string) => {
    track("settings", {
      action: "close",
      context: "surface",
      entry,
    })
    returnFromSettings()
  }

  const hasOpenModal = () =>
    Object.values(ModalId).some((id) => modal.getModalState(id))

  createHotkey(
    "Escape",
    (event: KeyboardEvent) => {
      if (event.defaultPrevented || hasOpenModal() || hasActiveModalRoot()) {
        return
      }
      event.preventDefault()
      closeSettingsSurface("keyboard_escape")
    },
    {
      ignoreInputs: false,
      preventDefault: false,
      stopPropagation: false,
    }
  )

  return (
    <section
      class="main-surface-shell"
      aria-label={t(navigationSpaceTitle(props.space ?? "settings"))}
      data-main-surface={props.space ?? "settings"}
    >
      <div class="main-surface-body">
        <LazyShow
          load={() =>
            import("@/components/modals/Settings").then((mod) => ({
              default: mod.SettingsSurfaceContent,
            }))
          }
          cacheKey="settings-surface"
          fallback={<SettingsSkeleton />}
        >
          {(SettingsSurfaceContent) => (
            <SettingsSurfaceContent
              showDesktopSidebar={false}
              studioNavigation={true}
              space={props.space ?? "settings"}
            />
          )}
        </LazyShow>
      </div>
    </section>
  )
}

// ----------------------------------------------------------------------------
// AgentEmptyState - Shown when a new agent has no messages yet.
// Fetches dynamic starter prompts from the backend based on agent context.
// Unlike OnboardingEmptyState, this acknowledges the user's existing memories.
// ----------------------------------------------------------------------------

// ----------------------------------------------------------------------------
// MessagesList - Wrapper that activates gesture buffer on first stream
// ----------------------------------------------------------------------------

interface MessagesListProps {
  messages: Memory[]
  failedPrompts: ChatSocketEvent[]
  streamingAssistant: StreamingAssistant | null
  userAvatarSrc: string
  ownerName?: string
  resolveSender: SenderResolver
  actorUID?: string
  kgID?: string
  canModerate?: boolean
  genUIEnabled: boolean
  /** "Save as workflow" is switched on (the workflow_from_chat flag). */
  workflowFromChat: boolean
  /**
   * The end-of-turn offer is switched on (workflow_inline_suggestions, and
   * workflow_from_chat, which its one action needs).
   */
  workflowSuggestions: boolean
  /**
   * Server id of the conversation these rows belong to ("main" for the main
   * chat). Lets a finished turn offer "Save as workflow".
   */
  sessionId?: string
  isStreaming: boolean
  /**
   * The live turn is a recorded agent run streamed from Ditto Router, or any
   * turn in a Ditto Code task's thread (a follow-up included, from its send
   * until the run's turn takes over): its activity grows at the bottom for
   * minutes, so a reader at the bottom follows it like a log instead of the
   * prompt being lifted to the top of the feed.
   */
  followStreamTail?: boolean
  isSummarizing: boolean
  compactions?: ThreadCompactionEntry[]
  liveCompaction?: LiveCompaction | null
  /** Older messages exist beyond the loaded window (see buildChatTimeline). */
  hasEarlierMessages: boolean
  /** The conversation being moved to a new chat, by its first pair, if any. */
  movingConversationPairId: string | null
  /** The conversation that will move when its reply finishes, if any. */
  queuedConversationPairId: string | null
  /** Move the conversation that starts at this pair to a new chat. */
  onMoveConversation: (pairId: string) => void
  /** Set when this chat was created by a move: where its conversation came from. */
  movedFrom?: { threadId: string; title?: string }
  /** The agent's other chats, drawn as pills in its main chat (DITTO-2110). */
  foldedThreads?: readonly FoldedThreadMarker[]
  onOpenFoldedThread?: (threadId: string) => void
  /** This chat was opened from a pill in its agent's main chat. */
  foldedThreadOrigin?: boolean
  onBackToMainChat?: () => void
  /** The move back is in flight. */
  movingConversationBack: boolean
  /** Return everything in this chat to the chat it was moved from. */
  onMoveConversationBack: () => void
  retryAvailable: boolean
  onRetryFailed: (message: ChatSocketEvent) => Promise<void>
  onDismissFailed: (message: ChatSocketEvent) => Promise<void>
  // Thread identity. A retained gesture buffer belongs to one thread's last
  // exchange; it must not carry over as dead space under another thread.
  resetKey: string
}

// How far above the bottom still counts as "at the bottom" for a followed run.
const STREAM_TAIL_PIN_TOLERANCE_PX = 24

const MessagesList: Component<MessagesListProps> = (props) => {
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let containerRef!: HTMLDivElement
  // Which compaction summary is open (key from compactionEntryKey), if any.
  const [openCompactionKey, setOpenCompactionKey] = createSignal<string | null>(
    null
  )
  let collapseTimer: ReturnType<typeof setTimeout> | undefined
  let streamGuardResetTimer: ReturnType<typeof setTimeout> | undefined
  let collapseCleanup: (() => void) | undefined
  let streamScrollResetGuard: ScrollResetGuard | undefined
  let streamReaderSnapshot: ChatScrollSnapshot | null = null
  let userScrollDuringStream = false
  let readerWasAwayBeforeStream = false
  let streamScrollGuardActive = false
  let lastStreamScrollIntentAt = 0
  let streamTailObserver: ResizeObserver | undefined
  const prefersReducedMotion = useReducedMotion()
  const PROGRAMMATIC_TOP_RESET_GRACE_MS = 120
  // The backend intentionally paces queued turns by one second. Keep the
  // streaming spacer alive across that handoff so it does not begin collapsing
  // just before the next turn expands it again.
  const STREAM_END_COLLAPSE_GRACE_MS = 1400

  const getStreamScrollContainer = () =>
    (containerRef?.closest(DEFAULT_CHAT_SCROLL_SELECTOR) ??
      document.querySelector(
        DEFAULT_CHAT_SCROLL_SELECTOR
      )) as HTMLElement | null

  // Bumped whenever the reader goes back to following, so a restore already
  // waiting on its frames cannot pull them back to where they had been.
  let streamReaderRestoreRun = 0

  const stopRestoringStreamReader = () => {
    userScrollDuringStream = false
    streamReaderSnapshot = null
    streamReaderRestoreRun += 1
  }

  const restoreStreamReaderSnapshotAfterLayout = (frames = 2) => {
    if (!userScrollDuringStream) return
    const scrollContainer = getStreamScrollContainer()
    if (!scrollContainer) return
    const run = streamReaderRestoreRun
    // Decide when the frames have passed, not now: the reader may have come
    // back to the bottom in between, and the anchor to use is the latest one.
    const restore = (remaining: number) => {
      if (run !== streamReaderRestoreRun || !userScrollDuringStream) return
      if (remaining > 0) {
        requestAnimationFrame(() => restore(remaining - 1))
        return
      }
      const snapshot = streamReaderSnapshot ?? getChatStreamReaderSnapshot()
      restoreReaderScrollAfterLayout(snapshot, {
        container: scrollContainer,
        frames: 0,
      })
    }
    restore(frames)
  }

  const captureStreamReaderSnapshot = () => {
    if (!userScrollDuringStream) return
    const scrollContainer = getStreamScrollContainer()
    // A followed run: scrolling back down to the bottom by hand is following
    // again, exactly like "Jump to latest". The anchor from the earlier
    // scroll-up must go with it, or the next content change restores it.
    if (
      props.followStreamTail &&
      scrollContainer &&
      scrollContainer.scrollHeight -
        scrollContainer.clientHeight -
        scrollContainer.scrollTop <=
        STREAM_TAIL_PIN_TOLERANCE_PX
    ) {
      stopRestoringStreamReader()
      clearChatStreamReaderSnapshot()
      return
    }
    const existingSnapshot =
      streamReaderSnapshot ?? getChatStreamReaderSnapshot()
    const snapshot = captureChatScrollState(scrollContainer)
    if (
      snapshot?.wasAtTop &&
      existingSnapshot &&
      performance.now() - lastStreamScrollIntentAt >
        PROGRAMMATIC_TOP_RESET_GRACE_MS
    ) {
      restoreStreamReaderSnapshotAfterLayout(1)
      return
    }
    if (shouldPreserveChatScroll(snapshot)) {
      streamReaderSnapshot = rememberChatStreamReaderSnapshot(snapshot)
    }
  }

  const shouldTrackStreamReaderScroll = () => streamScrollGuardActive

  const clearCollapseTimer = () => {
    if (!collapseTimer) return
    clearTimeout(collapseTimer)
    collapseTimer = undefined
  }

  const clearStreamGuardResetTimer = () => {
    if (!streamGuardResetTimer) return
    clearTimeout(streamGuardResetTimer)
    streamGuardResetTimer = undefined
  }

  const disposeStreamScrollResetGuard = () => {
    streamScrollResetGuard?.dispose()
    streamScrollResetGuard = undefined
  }

  const runCollapseCleanup = () => {
    collapseCleanup?.()
    collapseCleanup = undefined
  }

  onSettled(() => {
    const isFromChatScroll = (event: Event) => {
      const scrollContainer = getStreamScrollContainer()
      return (
        !!scrollContainer &&
        event.target instanceof Node &&
        scrollContainer.contains(event.target)
      )
    }

    const markUserScroll = (event: Event) => {
      const scrollContainer = getStreamScrollContainer()
      if (!scrollContainer || !isFromChatScroll(event)) return
      if (!shouldTrackStreamReaderScroll()) return
      scrollContainer.scrollTo({
        top: scrollContainer.scrollTop,
        behavior: "auto",
      })
      userScrollDuringStream = true
      lastStreamScrollIntentAt = performance.now()
      requestAnimationFrame(captureStreamReaderSnapshot)
    }
    const handleScroll = () => {
      if (!shouldTrackStreamReaderScroll()) {
        readerWasAwayBeforeStream = shouldPreserveChatScroll(
          captureChatScrollState(getStreamScrollContainer())
        )
        return
      }
      if (!userScrollDuringStream) return
      captureStreamReaderSnapshot()
    }

    // Keyboard is intent too. A reader scrolling back with PageUp/Arrows/Home
    // during a stream must disengage follow exactly like wheel/touch — otherwise
    // their position isn't preserved and the next token disturbs it. Ignore keys
    // aimed at an editable (the composer): those aren't scroll intent.
    const SCROLL_KEYS = new Set([
      "ArrowUp",
      "ArrowDown",
      "PageUp",
      "PageDown",
      "Home",
      "End",
      " ",
      "Spacebar",
    ])
    const markUserKeyScroll = (event: KeyboardEvent) => {
      if (!shouldTrackStreamReaderScroll()) return
      if (!SCROLL_KEYS.has(event.key)) return
      const target = event.target as HTMLElement | null
      const tag = target?.tagName
      if (tag === "INPUT" || tag === "TEXTAREA" || target?.isContentEditable)
        return
      userScrollDuringStream = true
      lastStreamScrollIntentAt = performance.now()
      requestAnimationFrame(captureStreamReaderSnapshot)
    }

    // "Jump to latest" (CustomScrollToBottom) dispatches this to resume following
    // mid-stream: drop the stored reader anchor so the per-token restore stops
    // pulling the reader back to where they had scrolled.
    const resumeFollow = () => {
      stopRestoringStreamReader()
      readerWasAwayBeforeStream = false
    }

    document.addEventListener("wheel", markUserScroll, {
      passive: true,
    })
    document.addEventListener("keydown", markUserKeyScroll, {
      passive: true,
    })
    document.addEventListener("ditto:resume-follow", resumeFollow)
    document.addEventListener("touchstart", markUserScroll, {
      passive: true,
    })
    document.addEventListener("pointerdown", markUserScroll, {
      passive: true,
    })
    getStreamScrollContainer()?.addEventListener("scroll", handleScroll, {
      passive: true,
    })
    document.addEventListener("scroll", handleScroll, {
      passive: true,
      capture: true,
    })
    document.addEventListener("ditto:simulated-user-scroll", markUserScroll)

    return () => {
      document.removeEventListener("wheel", markUserScroll)
      document.removeEventListener("touchstart", markUserScroll)
      document.removeEventListener("pointerdown", markUserScroll)
      document.removeEventListener("keydown", markUserKeyScroll)
      document.removeEventListener("ditto:resume-follow", resumeFollow)
      getStreamScrollContainer()?.removeEventListener("scroll", handleScroll)
      document.removeEventListener("scroll", handleScroll, {
        capture: true,
      })
      document.removeEventListener(
        "ditto:simulated-user-scroll",
        markUserScroll
      )
    }
  })

  createEffect(
    () => props.resetKey,
    () => {
      if (!containerRef) return
      clearCollapseTimer()
      runCollapseCleanup()
      clearGestureBuffer(containerRef)
    },
    { defer: true }
  )

  // Gesture buffer: extra space below the feed during streaming so users can
  // scroll the latest exchange above the sticky composer. Collapse after stream
  // end; smooth animation when pinned to bottom, instant + anchor preserve when reading history.
  createEffect(
    () => props.isStreaming,
    (isStreaming, wasStreaming) => {
      if (!containerRef) return

      if (isStreaming) {
        // A followed run that takes over a live slot (a follow-up's Router
        // turn replacing its send's placeholder) is the same run: keep the
        // reader as classified at its start. Re-classifying here read a
        // reader parked under the placeholder as one reading history and
        // restored them upward, away from the run.
        if (wasStreaming && props.followStreamTail) return
        clearStreamGuardResetTimer()
        clearCollapseTimer()
        runCollapseCleanup()
        disposeStreamScrollResetGuard()
        // A reader already in older history needs an anchor before the
        // streaming spacer changes layout, even without another scroll input.
        const scrollContainer = getStreamScrollContainer()
        const initialSnapshot = captureChatScrollState(scrollContainer)
        const wasReadingHistory =
          readerWasAwayBeforeStream && shouldPreserveChatScroll(initialSnapshot)
        streamReaderSnapshot = wasReadingHistory
          ? rememberChatStreamReaderSnapshot(initialSnapshot)
          : null
        if (!wasReadingHistory) clearChatStreamReaderSnapshot()
        userScrollDuringStream = wasReadingHistory
        streamScrollGuardActive = true
        streamScrollResetGuard = scrollContainer
          ? installScrollResetGuard(scrollContainer, {
              restoreFrames: 1,
              restoreWindowFrames: 45,
            })
          : undefined
        // A followed run needs no room to lift a prompt into; the buffer
        // would only put a viewport of blank space under the reader.
        if (!props.followStreamTail) expandGestureBuffer(containerRef)
        if (wasReadingHistory) restoreStreamReaderSnapshotAfterLayout()
      } else if (wasStreaming) {
        clearCollapseTimer()
        collapseTimer = setTimeout(() => {
          collapseTimer = undefined
          if (!containerRef) return
          runCollapseCleanup()
          // Capture intent BEFORE the reset below: if the reader took over
          // scrolling during the stream, the collapse must not snap to bottom
          // and hijack their upward scroll (#1709).
          const readerMovedDuringStream = userScrollDuringStream
          // Keep whatever empty space is already on screen below the last
          // exchange (ChatGPT-style): a short answer stays lifted at the top
          // of the feed instead of being dragged down to the composer.
          collapseCleanup = collapseGestureBuffer(containerRef, {
            instant: prefersReducedMotion() === true,
            preserveSnapshot: streamReaderSnapshot,
            userScrolled: readerMovedDuringStream,
            retainPx: measureRetainedGestureBuffer(containerRef),
          })
          streamReaderSnapshot = null
          userScrollDuringStream = false
          clearStreamGuardResetTimer()
          streamGuardResetTimer = setTimeout(() => {
            streamScrollGuardActive = false
            disposeStreamScrollResetGuard()
            streamGuardResetTimer = undefined
          }, 1000)
        }, STREAM_END_COLLAPSE_GRACE_MS)
      }
    }
  )

  const disposeStreamTailObserver = () => {
    streamTailObserver?.disconnect()
    streamTailObserver = undefined
  }

  // Follow a live Router run: every time the feed grows (or the viewport
  // shrinks), a reader who has not scrolled away by hand is moved to the new
  // bottom. Scrolling up by hand
  // stops the follow; coming back to the bottom (by hand or "Jump to latest")
  // resumes it.
  createEffect(
    () => props.isStreaming && !!props.followStreamTail,
    (following) => {
      disposeStreamTailObserver()
      if (!following || !containerRef) return
      const scrollContainer = getStreamScrollContainer()
      if (!scrollContainer) return
      // The run may take over a slot that opened as a plain send, whose
      // stream start expanded the gesture buffer.
      clearGestureBuffer(containerRef)
      const pinToBottom = () => {
        scrollChatFeedToBottom(scrollContainer)
        streamScrollResetGuard?.remember()
        lastScrollHeight = scrollContainer.scrollHeight
      }
      let lastScrollHeight = scrollContainer.scrollHeight
      const observer = new ResizeObserver(() => {
        const wasAtBottom =
          lastScrollHeight -
            scrollContainer.clientHeight -
            scrollContainer.scrollTop <=
          STREAM_TAIL_PIN_TOLERANCE_PX
        lastScrollHeight = scrollContainer.scrollHeight
        // Only the reader's own scrolling (wheel, touch, keys) stops the
        // follow; a programmatic anchor restore elsewhere does not.
        if (userScrollDuringStream && !wasAtBottom) return
        // Back at the bottom is following again: a reader anchor kept from
        // an earlier scroll-up must not pull them up on the next token.
        stopRestoringStreamReader()
        clearChatStreamReaderSnapshot()
        pinToBottom()
      })
      streamTailObserver = observer
      observer.observe(containerRef)
      // The composer or queue panel growing shrinks the viewport too.
      observer.observe(scrollContainer)
      // Decide once the stream-start effect has classified the reader: one
      // who was reading history, or scrolled while the send was starting,
      // stays where they are.
      queueMicrotask(() => {
        if (streamTailObserver !== observer || userScrollDuringStream) return
        pinToBottom()
      })
    }
  )

  createEffect(
    () => [
      props.messages.map((message) => message.id).join("|"),
      props.failedPrompts
        .map((message) => message.messageID || message.id)
        .join("|"),
      props.streamingAssistant?.output.length ?? 0,
    ],
    () => {
      if (!shouldTrackStreamReaderScroll()) return
      restoreStreamReaderSnapshotAfterLayout(2)
    },
    { defer: true }
  )

  onCleanup(() => {
    clearCollapseTimer()
    clearStreamGuardResetTimer()
    disposeStreamScrollResetGuard()
    disposeStreamTailObserver()
    runCollapseCleanup()
  })

  // props.messages is oldest-first (ServerMessages/ChatFeed reverse the
  // newest-first cache for top-to-bottom rendering), so the last entry is the
  // latest pair — the only one Edit is allowed on.
  const latestMessageId = createMemo(
    () => props.messages[props.messages.length - 1]?.id
  )
  // Only the newest unanswered "save as a workflow?" offer asks; older ones
  // left open stay quiet rather than stacking up the thread.
  // An offer that lands after the next message was sent stays quiet.
  const openSuggestionPairId = createMemo(() =>
    props.workflowSuggestions
      ? newestOpenSuggestionPairId(
          props.messages,
          { sessionId: props.sessionId, actorUID: props.actorUID },
          { newerTurnPending: props.isStreaming }
        )
      : undefined
  )

  return (
    <div ref={containerRef} class="messages-list">
      <Show when={props.foldedThreadOrigin && props.onBackToMainChat}>
        {(onBack) => <FoldedThreadBackBar onBack={onBack()} />}
      </Show>
      {/* Above the chat's first message, so only once that message is loaded:
          while older pages remain, the top of the window is not the top of the
          chat. Not while a reply is being written, which the backend refuses. */}
      <Show when={!props.hasEarlierMessages && props.movedFrom}>
        {(origin) => (
          <MovedFromMarker
            from={origin().title}
            onMoveBack={
              props.streamingAssistant
                ? undefined
                : props.onMoveConversationBack
            }
            moving={props.movingConversationBack}
          />
        )}
      </Show>
      <ServerMessages
        messages={props.messages}
        foldedThreads={props.foldedThreads}
        onOpenFoldedThread={props.onOpenFoldedThread}
        compactions={props.compactions ?? []}
        hasEarlierMessages={props.hasEarlierMessages}
        movingConversationPairId={props.movingConversationPairId}
        queuedConversationPairId={props.queuedConversationPairId}
        onMoveConversation={props.onMoveConversation}
        onOpenCompaction={setOpenCompactionKey}
        streamingAssistant={props.streamingAssistant}
        userAvatarSrc={props.userAvatarSrc}
        ownerName={props.ownerName}
        resolveSender={props.resolveSender}
        actorUID={props.actorUID}
        kgID={props.kgID}
        canModerate={props.canModerate}
        genUIEnabled={props.genUIEnabled}
        workflowFromChat={props.workflowFromChat}
        workflowSuggestions={props.workflowSuggestions}
        sessionId={props.sessionId}
        openSuggestionPairId={openSuggestionPairId()}
        latestMessageId={latestMessageId()}
        failedPrompts={props.failedPrompts}
        retryAvailable={props.retryAvailable}
        onRetryFailed={props.onRetryFailed}
        onDismissFailed={props.onDismissFailed}
      />
      <Show when={props.isSummarizing}>
        <SummarizingIndicator />
      </Show>
      <CompactionLiveIndicator
        live={props.liveCompaction ?? null}
        latest={props.compactions?.[0] ?? null}
        onOpen={setOpenCompactionKey}
      />
      <CompactionSummaryDialog
        open={openCompactionKey() !== null}
        onOpenChange={(open) => {
          if (!open) setOpenCompactionKey(null)
        }}
        entries={props.compactions ?? []}
        activeKey={openCompactionKey()}
        onActiveKeyChange={setOpenCompactionKey}
      />
    </div>
  )
}

// ----------------------------------------------------------------------------
// SummarizingIndicator - Animated bubble shown while backend generates a
// session summary after live mode ends
// ----------------------------------------------------------------------------

const SummarizingIndicator: Component = () => {
  const t = useT()
  return (
    <div class="flex flex-col w-full items-start">
      <div class="max-w-[95%] pt-2 overflow-visible relative">
        <Card class="py-0 bg-muted text-card-foreground border-border rounded-tl-2xl rounded-tr-2xl rounded-br-2xl rounded-bl-sm">
          <CardContent class="p-3 sm:p-4 relative">
            <div class="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 class="h-4 w-4 animate-spin" />
              <span>
                <T>Generating session summary...</T>
              </span>
            </div>
          </CardContent>
        </Card>
      </div>
      <div class="mt-1.5 mb-1.5 flex items-center gap-2 w-full flex-row">
        <div
          class="shrink-0"
          role="img"
          aria-label={t(msg("Ditto assistant message"))}
        >
          <span class="message-glyph-avatar" aria-hidden="true">
            <Glyph thinking />
          </span>
        </div>
      </div>
    </div>
  )
}

// ----------------------------------------------------------------------------
// ServerMessages - Renders all messages (user messages always from cache,
// assistant messages either streaming or finalized)
// ----------------------------------------------------------------------------

interface ServerMessagesProps {
  messages: Memory[]
  foldedThreads?: readonly FoldedThreadMarker[]
  onOpenFoldedThread?: (threadId: string) => void
  failedPrompts: ChatSocketEvent[]
  /** Compaction history (newest first); rendered as markers in the timeline. */
  compactions?: ThreadCompactionEntry[]
  hasEarlierMessages: boolean
  movingConversationPairId: string | null
  queuedConversationPairId: string | null
  onMoveConversation: (pairId: string) => void
  onOpenCompaction?: (key: string) => void
  streamingAssistant: StreamingAssistant | null
  userAvatarSrc: string
  ownerName?: string
  resolveSender: SenderResolver
  actorUID?: string
  kgID?: string
  canModerate?: boolean
  genUIEnabled: boolean
  workflowFromChat: boolean
  workflowSuggestions: boolean
  /** Server id of the conversation ("main" for the main chat). */
  sessionId?: string
  /** The one pair whose open workflow suggestion may ask. */
  openSuggestionPairId?: string
  /** id of the latest (most recent) message pair — gates the Edit action. */
  latestMessageId?: string
  retryAvailable: boolean
  onRetryFailed: (message: ChatSocketEvent) => Promise<void>
  onDismissFailed: (message: ChatSocketEvent) => Promise<void>
}

// ----------------------------------------------------------------------------
// MessageRow - Isolated row component so each message can memoize its own
// derived values. This prevents finalized messages from re-rendering when the
// streaming assistant store updates (e.g. on every streamed token).
// ----------------------------------------------------------------------------

interface MessageRowProps {
  inferencePresentation?: { hidePrompt: boolean; skipOutput: number }
  message: Memory
  streamingAssistant: StreamingAssistant | null
  userAvatarSrc: string
  ownerName?: string
  resolveSender: SenderResolver
  actorUID?: string
  kgID?: string
  canModerate?: boolean
  genUIEnabled: boolean
  workflowFromChat: boolean
  workflowSuggestions: boolean
  /** Server id of the conversation ("main" for the main chat). */
  sessionId?: string
  /** The one pair whose open workflow suggestion may ask. */
  openSuggestionPairId?: string
  /** id of the latest (most recent) message pair — gates the Edit action. */
  latestMessageId?: string
}

const MessageRow: Component<MessageRowProps> = (props) => {
  const t = useT()
  // Reactive check: is this specific message currently streaming?
  // Recalculates only when streamingAssistant changes — not when other messages update.
  const isPending = createMemo(
    () => props.streamingAssistant?.pendingMessageId === props.message.id
  )
  // A pending row whose turn the server already completed still shows the
  // slot's output until the durable row hydrates, which can take a refetch or
  // wait for reconnect. It is a finished reply: rendered as streaming, the
  // compact layout keeps the answer inside Details (DITTO-1938).
  const isLiveStreaming = createMemo(
    () => isPending() && !props.streamingAssistant?.completed
  )

  // Edit is only offered on the latest pair, and never while its assistant
  // response is still streaming in (deleting a pair mid-stream would desync
  // the in-flight request from the feed).
  const isLatestEditablePair = createMemo(
    () => props.message.id === props.latestMessageId && !isPending()
  )

  // An agent-saved memory (e.g. MCP save_memory from claude-code/cursor, or a
  // passport import) — the user never typed it, so the bubble gets provenance
  // decoration instead of masquerading as a sent message. Backend-computed
  // (v2 conversations `agentSaved`) with a local-heuristic fallback; see
  // isAgentSavedMemoryPair.
  const isAgentSavedMemory = createMemo(
    () => !isPending() && isAgentSavedMemoryPair(props.message)
  )
  // Ditto's reply to a newly connected app: its prompt is an app event, drawn
  // as a marker rather than as something the person said. The text fallback
  // (a turn still streaming, before history carries the origin) only applies
  // to the viewer's own turns, so a shared-feed member cannot pass a message
  // off as a system marker.
  const appConnected = createMemo(() => {
    const origin = props.message.messageOrigin
    const ownTurn =
      !props.message.authorUID || props.message.authorUID === props.actorUID
    if (origin !== APP_CONNECTED_ORIGIN && !ownTurn) return null
    return appConnectedMarker(getMemoryText(props.message).prompt, origin)
  })
  // A new agent's greeting: its prompt is the "Created <name>" event, so the
  // agent appears to speak first. Same own-turn rule for the text fallback.
  const agentWelcome = createMemo(() => {
    const origin = props.message.messageOrigin
    const ownTurn =
      !props.message.authorUID || props.message.authorUID === props.actorUID
    if (origin !== AGENT_WELCOME_ORIGIN && !ownTurn) return null
    return agentWelcomeMarker(getMemoryText(props.message).prompt, origin)
  })
  // Turns recorded through an inference endpoint carry their provenance in
  // sourceContext; other pairs parse to null and render as usual.
  const inferenceContext = createMemo(() =>
    parseInferenceContext(props.message.sourceContext, props.message.input)
  )

  // Group-chat attribution for the USER half of this pair: non-null only on a
  // shared-graph feed when another member authored it (the resolver gates on
  // shared feed + author != self; optimistic pairs have no authorUID = self).
  const senderTag = createMemo(() =>
    props.resolveSender(props.message.authorUID)
  )

  // Memoize the finalized outputParts array so that:
  // 1. When seedMemories are present, the combined array is only rebuilt when
  //    message.seedMemories or message.output actually changes (not on every
  //    streaming tick from an unrelated message).
  // 2. When no seedMemories, we return the stable message.output reference
  //    directly — no new array allocation on re-evaluation.
  const finalizedOutputParts = createMemo(() => {
    const msg = props.message
    let parts = msg.output || []
    if (msg.seedMemories && msg.seedMemories.length > 0) {
      parts = [
        {
          type: "seed_memories" as const,
          content: JSON.stringify({
            memories: msg.seedMemories,
            ...(msg.retrievalMetadata && {
              retrieval: msg.retrievalMetadata,
            }),
          }),
        },
        ...parts,
      ]
    }
    // A saved stopped turn keeps its marker across refetches and reloads.
    parts = withStoppedNotice(parts, msg.tokenUsage?.stopped)
    // Persisted usage snapshot (conversations endpoint). Messages streamed
    // this session already carry a token_usage part from the live chat.usage
    // event — don't double-render.
    if (msg.tokenUsage && !parts.some((part) => part.type === "token_usage")) {
      parts = [
        ...parts,
        {
          type: "token_usage" as const,
          content: JSON.stringify(msg.tokenUsage),
        },
      ]
    }
    return parts
  })

  const heightFreeze = () => messageHeightFreezes[props.message.id]

  // Read by the time-position bar. A feed restored from the persisted cache
  // holds its timestamps as the strings they were saved as, not as Dates.
  const messageTime = () => {
    const time = new Date(props.message.timestamp).getTime()
    return Number.isFinite(time) ? time : undefined
  }
  // "Save as workflow" and the end-of-turn workflow suggestion: only on a
  // saved turn the signed-in person wrote, in a known conversation.
  // Behind their flags: with workflow_from_chat off there is no save action
  // at all, and with workflow_inline_suggestions off no offer, whatever the
  // pair's metadata says.
  const saveAsWorkflow = createMemo(() =>
    props.workflowFromChat
      ? saveAsWorkflowSourceFor({
          sessionId: props.sessionId,
          pairId: props.message.id,
          actorUID: props.actorUID,
          authorUID: props.message.authorUID,
        })
      : undefined
  )
  const workflowSuggestion = createMemo(() =>
    props.workflowSuggestions
      ? workflowSuggestionOffer(
          saveAsWorkflow(),
          props.message.metadata,
          props.openSuggestionPairId
        )
      : undefined
  )
  const detailsSaveAsWorkflow = () =>
    detailsRowSaveSource(
      saveAsWorkflow(),
      workflowSuggestion(),
      props.workflowSuggestions ? props.message.metadata : undefined,
      props.message.output
    )

  return (
    <div
      class={cn(
        "message-pair",
        heightFreeze()?.overflow &&
          !heightFreeze()?.expanded &&
          "message-pair-height-frozen"
      )}
      data-message-id={props.message.id}
      data-message-time={messageTime()}
      data-streaming={isLiveStreaming() ? "true" : undefined}
      style={
        heightFreeze() && !heightFreeze()?.expanded
          ? {
              "max-height": `${heightFreeze()!.height}px`,
              overflow: "hidden",
            }
          : undefined
      }
    >
      <Show when={inferenceContext()}>
        {(context) => (
          <InferenceTraceTurn
            context={context()}
            input={
              props.inferencePresentation?.hidePrompt
                ? []
                : props.message.input || []
            }
            output={
              isPending()
                ? props.streamingAssistant!.output
                : finalizedOutputParts().slice(
                    props.inferencePresentation?.skipOutput || 0
                  )
            }
            streaming={isLiveStreaming()}
            streamingArgs={props.streamingAssistant?.streamingArgs}
          />
        )}
      </Show>
      <Show when={!inferenceContext()}>
        <Show when={appConnected()}>
          {(marker) => (
            <p class="app-connected-marker" data-app-connected-marker>
              <CheckIcon size={14} aria-hidden="true" />
              <span>{marker()}</span>
            </p>
          )}
        </Show>
        <Show when={agentWelcome()}>
          {(marker) => (
            <p class="app-connected-marker" data-agent-welcome-marker>
              <BotIcon size={14} aria-hidden="true" />
              <span>{marker()}</span>
            </p>
          )}
        </Show>
        {/* User message - always from cache (stable DOM) */}
        <Show
          when={
            !appConnected() &&
            !agentWelcome() &&
            props.message.input &&
            props.message.input.length > 0
          }
        >
          <ChatMessage
            inputParts={props.message.input}
            timestamp={props.message.timestamp}
            isUser={true}
            source={props.message.source}
            memoryMetadata={props.message.metadata}
            messageOrigin={props.message.messageOrigin}
            isAgentSaved={isAgentSavedMemory()}
            inference={inferenceContext()}
            userAvatarSrc={props.userAvatarSrc}
            senderTag={senderTag()}
            authorUID={props.message.authorUID}
            actorUID={props.actorUID}
            kgID={props.kgID}
            canModerate={props.canModerate}
            genUIEnabled={props.genUIEnabled}
            isLatestMessagePair={isLatestEditablePair()}
            menuProps={{
              id: props.message.id,
            }}
          />
        </Show>

        {/* Assistant message - streaming OR finalized */}
        <Show
          when={isPending()}
          fallback={
            <Show
              when={
                (props.message.output && props.message.output.length > 0) ||
                (props.message.seedMemories &&
                  props.message.seedMemories.length > 0)
              }
            >
              {/* Finalized assistant response — uses memoized outputParts */}
              <ChatMessage
                outputParts={finalizedOutputParts()}
                timestamp={props.message.timestamp}
                isUser={false}
                source={props.message.source}
                inference={inferenceContext()}
                feedbackType={props.message.feedbackType}
                feedbackComment={props.message.feedbackComment}
                authorUID={props.message.authorUID}
                actorUID={props.actorUID}
                kgID={props.kgID}
                canModerate={props.canModerate}
                genUIEnabled={props.genUIEnabled}
                saveAsWorkflow={detailsSaveAsWorkflow()}
                afterReply={
                  <Show when={workflowSuggestion()}>
                    {(offer) => (
                      <WorkflowSuggestionChip
                        source={offer().source}
                        suggestion={offer().suggestion}
                      />
                    )}
                  </Show>
                }
                menuProps={{
                  id: props.message.id,
                }}
              />
            </Show>
          }
        >
          {/* Streaming assistant response - no spacer needed with normal column flow */}
          <ChatMessage
            outputParts={props.streamingAssistant!.output}
            streamingArgs={props.streamingAssistant!.streamingArgs}
            pendingModerationText={
              props.streamingAssistant!.pendingModerationText
            }
            timestamp={props.message.timestamp}
            isUser={false}
            isOptimistic={true}
            isStreaming={isLiveStreaming()}
            imagePartial={props.streamingAssistant!.generatedImagePartial}
            // Ditto tuning the request shows only while the reply starts; a
            // finished reply keeps the details in its ⋯ menu instead.
            autoDecision={props.streamingAssistant!.autoDecision}
            actorUID={props.actorUID}
            kgID={props.kgID}
            canModerate={props.canModerate}
            genUIEnabled={props.genUIEnabled}
            menuProps={{
              id: props.message.id,
            }}
          />
        </Show>
        <Show when={props.message.interrupted && !isPending()}>
          <InterruptedReplyNotice message={props.message} />
        </Show>
      </Show>
      <Show when={heightFreeze()?.overflow && !heightFreeze()?.expanded}>
        <button
          type="button"
          class="message-pair-expand"
          onClick={() => expandFrozenMessage(props.message.id)}
          aria-label={t(msg("Show full message"))}
        >
          <span>
            <T>Show more</T>
          </span>
          <ChevronDown class="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </Show>
    </div>
  )
}

const ServerMessages: Component<ServerMessagesProps> = (props) => {
  // With normal column flow, content grows downward (away from scroll origin)
  // No spacer or ResizeObserver needed - scroll position is structurally stable
  //
  // Keep row identity tied to prefixed durable IDs, not Memory/event object
  // references. Background refetches parse fresh objects from both APIs;
  // Solid's <For> keys by item identity, so using those objects here would
  // remount every row and could clamp scrollTop while the timeline is replaced.
  const timeline = createMemo(() =>
    buildChatTimeline(
      props.messages,
      props.failedPrompts,
      props.compactions ?? [],
      {
        hasEarlierMessages: props.hasEarlierMessages,
        dayDividers: true,
        foldedThreads: props.foldedThreads,
      }
    )
  )
  const timelineKeys = createMemo(() => timeline().map((entry) => entry.key))
  const inferencePresentation = createMemo(() =>
    projectInferenceTurns(
      timeline().flatMap((entry) =>
        entry.kind === "memory" ? [entry.message] : []
      )
    )
  )
  const timelineByKey = createMemo(
    () => new Map(timeline().map((entry) => [entry.key, entry]))
  )

  return (
    <For each={timelineKeys()}>
      {(entryKey) => {
        const entry = () => timelineByKey().get(entryKey)
        const memory = () => {
          const current = entry()
          return current?.kind === "memory" ? current.message : undefined
        }
        const failedMessage = () => {
          const current = entry()
          return current?.kind === "failed" ? current.message : undefined
        }
        const compaction = () => {
          const current = entry()
          return current?.kind === "compaction" ? current.entry : undefined
        }
        const conversationStart = () => {
          const current = entry()
          return current?.kind === "conversation-start" ? current : undefined
        }
        const dayStart = () => {
          const current = entry()
          return current?.kind === "day" ? current.at : undefined
        }
        const foldedThread = () => {
          const current = entry()
          return current?.kind === "folded-thread" ? current.thread : undefined
        }
        return (
          <>
            <Show when={foldedThread()}>
              {(thread) => (
                <FoldedThreadPill
                  thread={thread()}
                  onOpen={(id) => props.onOpenFoldedThread?.(id)}
                />
              )}
            </Show>
            <Show when={dayStart()}>
              {(at) => <ChatDayDivider at={at()} />}
            </Show>
            <Show when={conversationStart()}>
              {(start) => (
                <ConversationStartMarker
                  at={start().at}
                  // Offered from the moment the message is sent. While its
                  // reply is being written the press is held and carried out
                  // when the reply finishes (see moveConversationFrom).
                  onMove={() => props.onMoveConversation(start().pairId)}
                  moving={props.movingConversationPairId === start().pairId}
                  // One move at a time: while another conversation is being
                  // moved this one's action is visibly unavailable, not a
                  // press that silently does nothing.
                  disabled={
                    props.movingConversationPairId !== null &&
                    props.movingConversationPairId !== start().pairId
                  }
                  queued={props.queuedConversationPairId === start().pairId}
                />
              )}
            </Show>
            <Show when={compaction()}>
              {(item) => (
                <CompactionMarker
                  entry={item()}
                  onOpen={(key) => props.onOpenCompaction?.(key)}
                />
              )}
            </Show>
            <Show when={memory()}>
              {(message) => (
                <MessageRow
                  message={message()}
                  inferencePresentation={inferencePresentation().get(
                    message().id
                  )}
                  streamingAssistant={props.streamingAssistant}
                  userAvatarSrc={props.userAvatarSrc}
                  resolveSender={props.resolveSender}
                  actorUID={props.actorUID}
                  kgID={props.kgID}
                  canModerate={props.canModerate}
                  genUIEnabled={props.genUIEnabled}
                  workflowFromChat={props.workflowFromChat}
                  workflowSuggestions={props.workflowSuggestions}
                  sessionId={props.sessionId}
                  openSuggestionPairId={props.openSuggestionPairId}
                  latestMessageId={props.latestMessageId}
                />
              )}
            </Show>
            <Show when={failedMessage()}>
              {(message) => (
                <div class="message-pair">
                  <FailedChatPrompt
                    message={message()}
                    userAvatarSrc={props.userAvatarSrc}
                    retryAvailable={props.retryAvailable}
                    onRetry={() => props.onRetryFailed(message())}
                    onDismiss={() => props.onDismissFailed(message())}
                  />
                </div>
              )}
            </Show>
          </>
        )
      }}
    </For>
  )
}

import { PageHeading } from "@/components/shell/PageHeading"
import { useConversationalOnboarding } from "@/components/onboarding/conversationalOnboardingState"
import { CONVERSATIONAL_ONBOARDING_MARKER } from "@/lib/conversationalOnboarding"
import {
  onboardingLocalRevision,
  readLocalOnboarding,
} from "@/lib/onboardingLocalState"
import { scanKey, scanOffers } from "@/lib/connectorScan"
import {
  CodeSurface,
  MemoriesSurface,
  TemporaryChatSurface,
} from "./shell/lazyTools"
import { createPRHandoff } from "./code/prHandoff"
import { OptionalLazyBoundary } from "@/components/ChatFeedErrorBoundary"
import { CardUnavailable } from "@/components/chat-message/feedCards"
import { chatQueueOptions } from "@/lib/chatQueueOptions"
import { useChatQueueSnapshot } from "@/lib/chatQueueSnapshot"
import { localSelection } from "@/desktop/local-chat-state"
import { LocalChatSurface } from "@/desktop/lazy-local-chats"
import { registerGenUIDeckCard } from "@/components/shell/genUIDeckIndex"
import {
  type GenUIAnswer,
  genUIAnswerFor,
  registerGenUIAnswer,
} from "@/lib/genUIAnswers"
import { type MessageReplyRole, parseReplyMetadata } from "@/lib/messageReply"
import { sharedAgentNoteWasShown } from "@/lib/sharedAgentNote"
import { toast } from "@/lib/toast"
import { useThinkingAgentName } from "@/components/chat-message/thinkingAgentContext"
import {
  resolvePixelLookForThread,
  threadOfAgent,
} from "@/components/live/livePixelLook"
import { TypingPixelLookContext } from "@/components/pixel3d/PixelTyping"
import {
  type Component,
  createEffect,
  createMemo,
  createRenderEffect,
  createSignal,
  flush,
  For,
  lazy,
  Loading,
  Match,
  onCleanup,
  onSettled,
  Show,
  Switch,
  untrack,
} from "solid-js"
import { Portal } from "@solidjs/web"

// DITTO-2802: surfaces that are not on screen until the reader opens them
// stay out of the boot bundle (Files alone pulls in the TipTap document
// editor). Each renders inside its own <Loading> in the surface <Switch>.
// The Files destination: the Library, or a course Space's course home (DITTO-4054).
import { Button as RetryPrivacyButton } from "@/components/ui/button"
import { FLAG_SOVEREIGN_MEMORY } from "@/api/features"
import { useDittoQuery } from "@/lib/useDittoQuery"
import {
  SOVEREIGN_STATUS_URL,
  SovereignStatusSchema,
} from "@/api/sovereignMemory"
const PrivateChat = lazy(() => import("@/components/memories/PrivateChat"))
const CodeTaskBar = lazy(() => import("@/components/code/CodeTaskBar"), {
  export: "CodeTaskBar",
})
const PersonalPRBar = lazy(() => import("@/components/code/PersonalPRBar"), {
  export: "PersonalPRBar",
})
const WorkflowQuestionCard = lazy(
  () => import("@/components/workflows/WorkflowQuestionCard"),
  { export: "WorkflowQuestionCard" }
)
const AwayActions = lazy(() => import("@/components/continuity/AwayActions"))
const DiscordEventView = lazy(() => import("./chat-message/DiscordEventView"))
const BrowserSurface = lazy(() => import("@/components/BrowserSurface"))
const FilesSurface = lazy(() => import("@/components/course/CourseFilesGate"))
const AccountSurface = lazy(() => import("@/components/shell/AccountSurface"))
const FriendsSurface = lazy(() => import("@/components/shell/FriendsSurface"))
const TodosSurface = lazy(() => import("@/components/shell/TodosSurface"))
const StudioEntrySurface = lazy(
  () => import("@/components/shell/StudioEntrySurface")
)
const AgentTasksSurface = lazy(() =>
  import("@/components/agent-tasks/AgentTasksSurface").then((module) => ({
    default: module.AgentTasksSurface,
  }))
)
// A connector chat (Telegram, Slack, GroupMe, ...), the Code surface and
// Memories are only on screen once opened; each renders inside its own
// <Loading>.
const ConnectorChatSurface = lazy(
  () => import("@/components/shell/ConnectorChatSurface")
)
const GroupChatSurface = lazy(
  () => import("@/components/group-chat/GroupChatSurface")
)
import { createHotkey } from "@/lib/hotkeys"
import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { latestQueryData, queryData } from "@/lib/queryData"
import {
  activeGroupChatId,
  clearActiveGroupChat,
  clearGroupChatStreams,
} from "@/lib/groupChatState"
import "./ChatFeed.css"
import {
  ArrowLeft,
  Bot as BotIcon,
  Check as CheckIcon,
  Loader2,
  Workflow as WorkflowIcon,
  X as XIcon,
} from "@/components/shell/AppIcons"
import type { Memory } from "@/api/memories"
import { notificationEventData, NotificationSchema } from "@/api/notifications"
import {
  cancelChatMessageREST,
  CHAT_FAILED_TURN_RETRY_CAPABILITY,
  chatSocketConnected,
  type ChatSocketEvent,
  chatSocketRoutesAvailable,
} from "@/api/chatSocket"
import {} from "@/api/sessions"
import type { ContentV2 } from "@/types/memory"
import {
  FLAG_AGENT_GROUP_CHATS,
  FLAG_AWAY_DIGEST,
  FLAG_COLLAPSE_CROSS_AGENT_MESSAGES,
  FLAG_DEFER_HIDDEN_CHAT_FEED,
  FLAG_FOLD_THREADS,
  FLAG_WORKFLOW_FROM_CHAT,
  FLAG_WORKFLOW_INLINE_SUGGESTIONS,
} from "@/api/features"
import { ConversationStartMarker } from "@/components/chat/ConversationStartMarker"
import { ChatDayDivider } from "@/components/chat/ChatDayDivider"
import {
  BAR_CLEARANCE_PX,
  ChatTimePositionBar,
} from "@/components/chat/ChatTimePositionBar"
import { MovedFromMarker } from "@/components/chat/MovedFromMarker"
import { OlderHistoryErrorRow } from "@/components/chat/OlderHistoryErrorRow"
import {
  FoldedThreadBackBar,
  FoldedThreadPill,
} from "@/components/chat/FoldedThreadPill"
import { useChatAgentAllThreads } from "@/hooks/useChatAgents"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import {
  type FoldedThreadMarker,
  foldedThreadMarkers,
  mainChatAgentId,
} from "@/lib/foldedThreads"
import { movedFromOrigin } from "@/lib/conversationMove"
import {
  createReleaseScheduler,
  MAX_INITIAL_SAVES,
} from "@/lib/conversationRetention"
import { resolveMainAgentIdentity } from "@/lib/mainAgentIdentity"
import { useHeldConversationMove } from "@/hooks/useHeldConversationMove"
import SettingsSkeleton from "@/components/modals/skeletons/SettingsSkeleton"
import {
  agentTasksView,
  browserMinimized,
  browserOpen,
  mainSurface,
  requestedThread,
  type RequestedThread,
  returnFromSettings,
  setMainSurface,
  settingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { ModalId, useModal } from "@/hooks/useModal"
import { codeStartViewActive } from "@/components/code/codeModeState"
import "@/components/code/PRPanel.css"
import { PersonalPREmptyState } from "@/components/code/PersonalPREmptyState"
import {
  activePersonalPRThreadId,
  codeThreadJobId,
  isCodeThreadMetadata,
  isKnownPersonalPRThread,
  isPersonalPRThreadMetadata,
  setActiveCodeRouterThreadId,
  setActiveCodeThreadId,
  setActivePersonalPRThreadId,
} from "@/lib/codeThreads"
import { isRouterThread } from "@/components/shell/dittoCodeFilter"
// Its lazy chunk would load this after the app stylesheet.
import "@/components/computers/ComputerPicker.css"
import ErrorState from "@/components/ui/ErrorState"
import { LazyShow } from "@/lib/LazyShow"
import {
  detailsRowSaveSource,
  newestOpenSuggestionPairId,
  saveAsWorkflowSourceFor,
  workflowSuggestionOffer,
} from "@/lib/workflowSuggestions"
import { WorkflowSuggestionChip } from "@/components/chat-message/WorkflowSuggestionChip"
import {
  agentSaveSourceLabel,
  getMemoryText,
  isAgentSavedMemoryPair,
  isDittoNotice,
} from "@/lib/memory-utils"
import {
  type AgentActivityNoteKind,
  agentActivityNoteKind,
  agentActivityPreview,
  settleAgentActivityNoteKind,
} from "@/lib/agentActivityNote"
import { AgentActivityNote } from "./chat-message/AgentActivityNote"
import { AgentActivityGroupRow } from "./chat-message/AgentActivityGroup"
import { CrossAgentReplyPreview } from "./chat-message/CrossAgentReplyPreview"
import {
  type CrossAgentCollapseState,
  crossAgentReplyPreviewText,
  resolveActiveHostAgentId,
  settleCrossAgentCollapse,
  shouldCollapseCrossAgentReply,
} from "@/lib/crossAgentReply"
import { sessionAgentId } from "@/components/threads/agentFolders"
import {
  agentActivityGroups,
  agentActivityMemberHidden,
} from "@/lib/agentActivityGroups"
import { mcpSenderName } from "@/lib/mcpHarness"
import { hasAndroidExplicitContentSafety } from "@/lib/androidModeration"
import {
  discordEventMentionsAgent,
  discordEventOf,
  discordEventOutcome,
} from "@/lib/discordEvent"
import { getPlatformInfo, isNativePlatform } from "@/lib/platform"
import {
  discordEventDescription,
  discordEventPreview,
  discordEventTitle,
  discordGroupSource,
} from "./chat-message/discordEventCopy"
import { FeedTextTail } from "./chat-message/FeedLazy"
import {
  APP_CONNECTED_ORIGIN,
  appConnectedMarker,
} from "@/lib/appConnectedEvent"
import {
  approvalOutcomeMarker,
  approvalOutcomeTone,
} from "@/lib/approvalOutcomeEvent"
import {
  AGENT_WELCOME_ORIGIN,
  agentWelcomeMarker,
} from "@/lib/agentWelcomeEvent"
import { AWAY_DIGEST_ORIGIN } from "@/lib/awayDigest"
import { digestSchema, hasAwayRows } from "@/lib/awaySnapshot"
import { awayMoment, awaySpan } from "@/lib/awayDigestTime"
import { AwayDigestLabel } from "@/components/continuity/AwayDigestLabel"
import { chatPlatformActivity } from "@/lib/chatPlatformActivity"
import {
  isWorkflowAuthoringFailureMarker,
  workflowAuthoringMarker,
} from "@/lib/workflowAuthoringEvent"
import {
  approvalJumpTarget,
  consumeChatThreadRequest,
  deferQuestionJump,
  mayFindNearer,
  refreshAuthoringRunsAtPair,
} from "@/components/workflows/workflowQuestionNavigation"
import { workflowQuestionFor } from "@/lib/workflowQuestion"
import {
  activeBackgroundTask,
  BACKGROUND_TASK_ORIGIN,
} from "@/lib/backgroundTaskStatus"
import BackgroundTaskIndicator from "./chat/BackgroundTaskIndicator"
import { systemNotificationMarker } from "@/lib/systemNotificationEvent"
import { ChatPlatformActivityRow } from "@/components/chat-message/ChatPlatformActivityRow"
import {
  type FeedInferencePresentation,
  parseInferenceContext,
  projectFeedInferenceTurns,
} from "@/lib/inferenceTrace"
import { hasActiveModalRoot } from "@/lib/modal-accessibility"
import { yieldEscapeToFilledField } from "@/lib/fieldOwnsEscape"
import { runSettingsEscapeStep } from "@/lib/settingsEscapeStep"
import { useChatSocket } from "@/contexts/ChatSocketContext"
import { useLiveMode } from "@/contexts/LiveModeContext"
import {
  AccessibleKnowledgeGraphsContext,
  useFeedAccessibleKnowledgeGraphs,
} from "@/hooks/useAccessibleKnowledgeGraphs"
import { useActiveGraphKgID, useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { useCompanies } from "@/hooks/useCompanies"
import { usePersistentAvatarSrc } from "@/hooks/usePersistentAvatarSrc"
import { useUser, useUserAvatarSource } from "@/hooks/useUser"
import {
  type StreamingAssistant,
  useConversationHistory,
} from "@/hooks/useConversationHistory"
import {
  type SenderResolver,
  useSenderTagResolver,
} from "@/hooks/useSenderTagResolver"
import { useThreads } from "@/hooks/useThreads"
import {
  agentHistoryWindow,
  type AgentHistoryWindow,
  hasHiddenReply,
  SETTLED_ROWS_MAX,
  settledTrimTarget,
} from "@/lib/chat/agentHistoryWindow"
import { readableText, skipRowWhenFar, wakeRow } from "@/lib/chat/farRows"
import { shouldDeferHiddenChatWork } from "@/lib/chat/hiddenChatFeedGate"
import { useFeature } from "@/hooks/useFeatures"
import {
  type ChatScrollController,
  planPendingMessageSlide,
  setActiveChatFeedKey,
  takeChatSurfaceReturn,
} from "@/lib/chat/scrollController"
import {
  activeThreadChatTopicForGraph,
  applyQueueMessageEvent,
  chatQueueKey,
  type ChatQueueState,
  MAIN_SESSION_ID,
  withStoppedNotice,
} from "@/lib/chatSocketBridge"
import { buildChatTimeline, turnRowKey } from "@/lib/chatTimeline"
import {
  isTurnPendingDelete,
  linkPendingDeleteTurn,
  withoutPendingDeletes,
} from "@/lib/pendingMessageDeletes"
import { messageRenderKey } from "@/lib/messageRenderKeys"
import { isOptimisticAgentId } from "@/lib/optimisticAgentCreation"
import { scheduleRestoreFocusIfDropped } from "@/lib/restoreFocusIfDropped"
import { retryFailedTurn } from "@/lib/retryFailedTurn"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { msg, T, useAppLocale, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"
import {
  presentForegroundNotification,
  socketNotificationPresentsInForeground,
} from "@/lib/foregroundNotifications"
import { UI_CONSTANTS } from "./ChatFeed/constants"
import { Card, CardContent } from "@/components/ui/card"
import {
  getSharedAgentForThread,
  isSharedOwnerPending,
} from "@/api/agentShares"
import { useChatHeldForConsent } from "@/components/onboarding/conversationalOnboardingState"
import HistoryImportTurn from "./chat-message/HistoryImportTurn"
import {
  createHistoryImportChat,
  HistoryImportContext,
  privateHistoryScope,
} from "./chat-message/historyImportChat"
import ChatScroller from "./chat/ChatScroller"
import InterruptedReplyNotice from "@/components/chat-message/InterruptedReplyNotice"
import StoppedReplyRetry from "@/components/chat-message/StoppedReplyRetry"
import { hasResendablePrompt, isStoppedReply } from "@/lib/stoppedReply"
import WorkflowAuthoringRetryNotice from "@/components/chat-message/WorkflowAuthoringRetryNotice"
import ChatMessage, {
  type AssistantFrame,
  AssistantFrameContext,
} from "./chat-message/ChatMessage"
import InferenceTraceTurn from "./chat-message/InferenceTraceTurn"
import { CardChatProvider } from "./chat-message/cardOutcome"
import FailedChatPrompt from "./chat-message/FailedChatPrompt"
import ConversationSkeleton from "./skeletons/ConversationSkeleton"
import {
  AgentTasksSkeleton,
  MemoriesSkeleton,
} from "./skeletons/SurfaceSkeletons"
import { useFilesDirectory } from "@/components/files/FilesDirectory"
import { Glyph } from "@/components/shell/Brand"
import HomeSurface, { EmptyThread } from "@/components/shell/HomeSurface"
const ConnectorScanQuestion = lazy(
  () => import("@/components/chat-message/ConnectorScanQuestion")
)
const PersistedSetupTranscript = lazy(
  () => import("@/components/onboarding/PersistedSetupTranscript")
)
import { pendingAgentThread } from "@/hooks/usePendingAgentThread"
import { ConnectorChatSkeleton } from "@/components/shell/ConnectorChatSkeleton"
import ConnectorDestinationToggle from "@/components/shell/ConnectorDestinationToggle"
import {
  closeConnectorDittoChat,
  connectorDittoChatSessionID,
  openConnectorDittoChat,
} from "@/components/shell/connectorDittoChatState"
import { connectorThreadQualifiers } from "@/lib/connectorThreadTitles"
import { thinkingAgentName } from "@/components/shell/thinkingAgentName"
import { CONVERSATION_PAGE_SIZE_MAX } from "@/lib/conversationRefresh"
import { ThinkingAgentNameContext } from "@/components/chat-message/thinkingAgentContext"
import { connectorPrivateHistoryMessages } from "@/lib/connectorChat"
import type { Session } from "@/api/sessions"
import {
  useConnectorAutoSync,
  useConnectorSurfaceDecision,
} from "@/hooks/useConnectorMessages"
import SurfaceSkeleton from "@/components/shell/SurfaceSkeleton"
import {
  type AttentionCard,
  genUICardNotification,
} from "@/components/notifications/attentionCard"
import { GenUICardModal } from "@/components/shell/GenUICardModal"
import { openCardModal, openCardModalID } from "@/components/shell/cardModal"
import { NotificationsSurface } from "@/components/notifications/NotificationsPanel"
import {
  getNotification,
  ingestSocketNotification,
  notificationsPopoverOpen,
  removeNotification,
  setNotificationScope,
  upsertNotification,
} from "@/components/notifications/notificationList"
import { useChatNotificationPresence } from "@/lib/notificationPresence"
import {
  refreshNotificationInbox,
  useNotificationInbox,
} from "@/hooks/useNotificationInbox"
import { useNotificationAgentNames } from "@/hooks/useNotificationAgentNames"
import { useConnectorAttention } from "@/hooks/useConnectorAttention"
import {
  cardSurfaceView,
  setCardReceiptScope,
  setCardSurfaceScope,
  showChat,
  useCloseCardsOnNavigation,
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
import {
  isRequestCancelledError,
  notifyError,
  type UserFacingError,
} from "@/lib/errors"
import { getErrorCode } from "@/types/errors"

// ============================================================================
// ChatFeed - Main Component
// ============================================================================

/** How long the reader stays at the latest message before older history goes. */
const HISTORY_RELEASE_DELAY_MS = 1500

interface ChatFeedProps {
  canSendSovereign?: boolean
  sendMessage: JSX.Element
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
  const { messages, streamingAssistant } = conversationHistory
  const {
    isLoading: isAuthLoading,
    user: authUser,
    isCurrentPrincipal,
  } = useAuth()
  const userQuery = useUser()
  const userAvatarSource = useUserAvatarSource()
  const groupChatsEnabled = useFeature(FLAG_AGENT_GROUP_CHATS)
  createEffect(
    () => groupChatsEnabled(),
    (enabled) => {
      if (!enabled && activeGroupChatId()) clearActiveGroupChat()
    }
  )
  // Scope active group-chat selection and ephemeral streams to the signed-in user.
  let lastGroupChatUid: string | undefined
  createEffect(
    () => authUser()?.uid ?? "",
    (uid) => {
      if (lastGroupChatUid !== undefined && lastGroupChatUid !== uid) {
        clearActiveGroupChat()
        clearGroupChatStreams()
      }
      lastGroupChatUid = uid
    }
  )
  // Mirror mountedConnectorSession so a non-keyed <Match> teardown never
  // reads null when clearActiveGroupChat() closes the surface.
  let lastGroupChatId: string | null = null
  const mountedGroupChatId = createMemo(() => {
    const id = activeGroupChatId()
    if (id) lastGroupChatId = id
    return lastGroupChatId ?? ""
  })
  // Conversation → workflow ships behind flags; with one off, its part of the
  // chat is simply not there (useFeature reads the cache and fails closed, so
  // it can never suspend the shell).
  const awayActionsEnabled = useFeature(FLAG_AWAY_DIGEST)
  const workflowFromChatEnabled = useFeature(FLAG_WORKFLOW_FROM_CHAT)
  const workflowSuggestionsEnabled = useFeature(
    FLAG_WORKFLOW_INLINE_SUGGESTIONS
  )
  const collapseCrossAgentMessagesEnabled = useFeature(
    FLAG_COLLAPSE_CROSS_AGENT_MESSAGES
  )
  const cardCollectorMountedAt = Date.now()
  const {
    activeThreadId,
    setActiveThreadId,
    sessions,
    sidebarAgents,
    registerThreadMetadata,
  } = useThreads()
  // Navigating directly to any regular thread (e.g. Quick Search, NewChat,
  // notifications, sidebar) must always dismiss an active group chat surface.
  createEffect(
    () => activeThreadId(),
    (tid) => {
      if (tid && activeGroupChatId()) clearActiveGroupChat()
    }
  )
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
  const activeCodeRouterThread = createMemo(() => {
    if (mainSurface() !== "chat" || activeCodeTask()) return null
    const id = activeThreadId()
    if (!id) return null
    const session = sessions().find((s) => s.id === id)
    return isRouterThread(id, session, sidebarAgents()) ? id : null
  })
  const activePersonalPRThread = createMemo(() => {
    if (mainSurface() !== "chat" || activeCodeTask()) return null
    const id = activeThreadId()
    if (!id) return null
    const session = sessions().find((s) => s.id === id)
    if (isPersonalPRThreadMetadata(session?.metadata)) return id
    return isKnownPersonalPRThread(authUser()?.uid, id) ? id : null
  })
  // Synchronous, so the rail never paints Chats for a frame on the way in.
  createRenderEffect(
    () => activeCodeTask()?.threadId ?? null,
    (threadId) => {
      setActiveCodeThreadId(threadId)
    }
  )
  createRenderEffect(
    () => activeCodeRouterThread(),
    (threadId) => {
      setActiveCodeRouterThreadId(threadId)
    }
  )
  createRenderEffect(
    () => activePersonalPRThread(),
    (threadId) => {
      setActivePersonalPRThreadId(threadId)
    }
  )
  onCleanup(() => {
    setActiveCodeThreadId(null)
    setActiveCodeRouterThreadId(null)
    setActivePersonalPRThreadId(null)
  })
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
    () => activeConnectorSession()?.id ?? null,
    () => {
      const session = activeConnectorSession()
      const provider = session?.metadata?.provider?.toLowerCase() ?? ""
      return (
        ["whatsapp", "groupme"].includes(provider) ||
        ((provider === "discord" || provider === "googlemessages") &&
          session?.metadata?.source === "desktop-local")
      )
    }
  )
  // The provider owns this projection's request and every imperative cache write.
  // Pending connector decisions retain the ordinary feed until native/legacy is known.
  createRenderEffect(
    () => [activeConnectorSession()?.id, connectorDecision()] as const,
    ([sessionID, decision]) => {
      if (!sessionID || decision === "pending") return
      conversationHistory.setConnectorPrivateHistory(
        sessionID,
        decision === "native"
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
  // flashing the legacy cards and swapping). "legacy" — including an empty
  // thread or endpoint error — falls through to the normal feed.
  const connectorChatSession = createMemo(() => {
    const session = activeConnectorSession()
    if (!session) return null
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
    // Group chats bring their own attributed multi-agent composer.
    !(activeGroupChatId() && groupChatsEnabled()) &&
    // The native connector chat surface brings its own platform composer;
    // the Ditto composer would send to the Ditto agent, not the platform.
    (!connectorChatSession() || !!connectorDittoSession()) &&
    // Full-screen Notifications owns the pane without a composer.
    cardSurfaceView() !== "cards"
  const keepComposerMounted = () =>
    showComposer() || (mainSurface() === "new-chat" && !isDesktop())
  const attentionCardCache = new Map<
    string,
    { fingerprint: string; card: AttentionCard; chat: string }
  >()
  /** The message each question card was last seen in, by uiId. */
  const cardPairs = new Map<string, string>()
  // The feed's single scroll owner (src/lib/chat/scrollController.ts).
  let feedScroll: ChatScrollController | null = null
  // Whether that owner exists yet: the scroller hands it over when it
  // settles, which can come after this component's first effects run. The
  // handover runs inside the scroller's owned scope, hence ownedWrite.
  const [feedScrollReady, setFeedScrollReady] = createSignal(false, {
    ownedWrite: true,
  })

  type FeedJump = {
    pairID: string
    role: MessageReplyRole
    question?: RequestedThread["question"]
  }
  const MAX_REPLY_JUMP_PAGES = 25
  let replyJumpRunId = 0
  let replyJumpHighlightTimer: number | undefined
  let replyJumpHighlightedEl: HTMLElement | null = null

  const clearReplyJumpHighlight = () => {
    if (replyJumpHighlightTimer !== undefined) {
      window.clearTimeout(replyJumpHighlightTimer)
      replyJumpHighlightTimer = undefined
    }
    if (replyJumpHighlightedEl) {
      replyJumpHighlightedEl.classList.remove("is-reply-jump-target")
      replyJumpHighlightedEl = null
    }
  }
  onCleanup(clearReplyJumpHighlight)

  const findReplyTargetElement = (
    view: HTMLElement,
    target: FeedJump
  ): HTMLElement | null => {
    const escapedId =
      typeof CSS !== "undefined" && typeof CSS.escape === "function"
        ? CSS.escape(target.pairID)
        : target.pairID.replace(/["\\]/g, "\\$&")
    const pair = view.querySelector<HTMLElement>(
      `.message-pair[data-message-id="${escapedId}"]`
    )
    if (pair) wakeRow(pair)
    if (target.question) {
      if (!pair) return null
      // The row can precede its async form. The exact pair is still a
      // valid target while it loads, or after another device answered.
      const { runId, stepRunId, approvalId } = target.question
      if (approvalId) {
        return approvalJumpTarget(pair, approvalId)
      }
      return (
        Array.from(
          pair.querySelectorAll<HTMLElement>("[data-workflow-run-id]")
        ).find(
          (card) =>
            card.dataset.workflowRunId === runId &&
            card.dataset.workflowStepRunId === stepRunId
        ) ?? pair
      )
    }
    return view.querySelector<HTMLElement>(
      `.chat-message-row[data-reply-pair-id="${escapedId}"][data-reply-role="${target.role}"]`
    )
  }

  const highlightReplyTargetElement = (targetEl: HTMLElement) => {
    clearReplyJumpHighlight()
    feedScroll?.reveal(targetEl, {
      block: "center",
      insetPx: BAR_CLEARANCE_PX,
      smooth: true,
    })
    const focusTarget =
      targetEl.querySelector<HTMLElement>(".chat-message-card") ?? targetEl
    if (!focusTarget.hasAttribute("tabindex")) {
      focusTarget.setAttribute("tabindex", "-1")
    }
    focusTarget.focus({ preventScroll: true })
    targetEl.classList.remove("is-reply-jump-target")
    void targetEl.offsetWidth
    targetEl.classList.add("is-reply-jump-target")
    replyJumpHighlightedEl = targetEl
    replyJumpHighlightTimer = window.setTimeout(() => {
      targetEl.classList.remove("is-reply-jump-target")
      if (replyJumpHighlightedEl === targetEl) {
        replyJumpHighlightedEl = null
      }
      replyJumpHighlightTimer = undefined
    }, 1600)
  }

  const waitForPaintFrame = () =>
    new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    })

  const waitForBusyHistoryMs = (ms: number) =>
    new Promise<void>((resolve) => {
      window.setTimeout(resolve, ms)
    })

  const retryReplyJump = (
    scope: string,
    target: FeedJump,
    staleCursor: boolean
  ) => {
    if (feedKey() !== scope) return
    if (!staleCursor) {
      void jumpToReplyTarget(target)
      return
    }
    if (conversationHistory.hasActivePendingMessage()) {
      resumeOlderPage = scope
      resumeOlderPageStaleCursor = true
      resumeReplyJumpTarget = { scope, target }
      return
    }
    void conversationHistory
      .refetch({ cancelRefetch: false, throwOnError: true })
      .then(() => {
        if (feedKey() === scope) void jumpToReplyTarget(target)
      })
      .catch((refetchError) => {
        if (isRequestCancelledError(refetchError)) {
          if (feedKey() === scope) {
            resumeOlderPage = scope
            resumeOlderPageStaleCursor = true
            resumeReplyJumpTarget = { scope, target }
          }
          return
        }
        if (feedKey() === scope) {
          notifyError(refetchError, t, {
            operation: t(msg("Couldn't load older messages")),
            where: "Chat history",
            onRetry: () => retryReplyJump(scope, target, true),
          })
        }
      })
  }

  // The jump that is looking for its message, for as long as it takes.
  const [runningJump, setRunningJump] = createSignal<{ scope: string } | null>(
    null
  )
  const jumpToReplyTarget = async (target: FeedJump) => {
    const jump = { scope: feedKey() }
    setRunningJump(jump)
    try {
      await findReplyTarget(target)
    } finally {
      setRunningJump((current) => (current === jump ? null : current))
    }
  }

  const findReplyTarget = async (target: FeedJump) => {
    const view = feedScroll?.element
    if (!view || !view.isConnected) return
    const runId = ++replyJumpRunId
    const scope = feedKey()
    if (resumeReplyJumpTarget?.scope === scope) {
      resumeOlderPage = undefined
      resumeOlderPageStaleCursor = false
      resumeReplyJumpTarget = undefined
    }

    let targetEl = findReplyTargetElement(view, target)
    let pagesLoaded = 0
    let busyWaits = 0
    const MAX_BUSY_WAITS = 10
    while (
      !targetEl &&
      runId === replyJumpRunId &&
      feedKey() === scope &&
      view.isConnected
    ) {
      // Check IDs before mounting history. A missing target can go directly
      // to pagination. Recheck after each fetch as those rows may now be local.
      const start = renderWindow().start
      if (hasHiddenReply(chatDisplayMessages(), start, target.pairID)) {
        revealLocalHistory()
        await waitForPaintFrame()
        if (
          runId !== replyJumpRunId ||
          feedKey() !== scope ||
          !view.isConnected
        )
          return
        targetEl = findReplyTargetElement(view, target)
        if (!targetEl && renderWindow().start >= start) break
        continue
      }
      if (
        pagesLoaded >= MAX_REPLY_JUMP_PAGES ||
        (!conversationHistory.hasUnrevealedPages() &&
          !conversationHistory.hasNextPage())
      )
        break
      let progressed = false
      try {
        // The message can be far back: read as much as the server gives at once.
        progressed = await conversationHistory.fetchNextPageIfIdle(
          false,
          CONVERSATION_PAGE_SIZE_MAX
        )
      } catch (error) {
        if (isRequestCancelledError(error)) {
          progressed = false
        } else {
          if (runId === replyJumpRunId && feedKey() === scope) {
            const staleCursor =
              getErrorCode(error) === "conversation_feed_invalid"
            notifyError(error, t, {
              operation: t(msg("Couldn't load older messages")),
              where: "Chat history",
              onRetry: () => retryReplyJump(scope, target, staleCursor),
            })
          }
          return
        }
      }
      if (runId !== replyJumpRunId || feedKey() !== scope || !view.isConnected)
        return
      if (progressed) {
        autoLoadFailed.delete(scope)
        if (olderLoadError()?.scope === scope) setOlderLoadError(null)
      }
      if (!progressed) {
        if (
          busyWaits < MAX_BUSY_WAITS &&
          (conversationHistory.isFetchingNextPage() ||
            conversationHistory.isLoading())
        ) {
          busyWaits += 1
          await waitForBusyHistoryMs(150)
          if (
            runId !== replyJumpRunId ||
            feedKey() !== scope ||
            !view.isConnected
          )
            return
          targetEl = findReplyTargetElement(view, target)
          continue
        }
        // A head refresh may have just finished between check and retry; wait once.
        if (busyWaits < MAX_BUSY_WAITS) {
          busyWaits += 1
          await waitForBusyHistoryMs(150)
          if (
            runId !== replyJumpRunId ||
            feedKey() !== scope ||
            !view.isConnected
          )
            return
          targetEl = findReplyTargetElement(view, target)
          if (targetEl) break
          continue
        }
        break
      }
      busyWaits = 0
      pagesLoaded += 1
      await waitForPaintFrame()
      if (runId !== replyJumpRunId || feedKey() !== scope || !view.isConnected)
        return
      targetEl = findReplyTargetElement(view, target)
    }

    if (runId !== replyJumpRunId || feedKey() !== scope || !view.isConnected) {
      return
    }
    const onlyNear = (el: HTMLElement | null) =>
      mayFindNearer(el, target.question?.approvalId)
    if (target.question && targetEl && onlyNear(targetEl)) {
      const active = () =>
        runId === replyJumpRunId &&
        feedKey() === scope &&
        view.isConnected &&
        transcriptShown()
      if (!target.question.approvalId)
        await refreshAuthoringRunsAtPair(
          queryClient,
          target.question.uid,
          targetEl
        )
      // The run detail loads after the receipt, and an approval's reason with
      // its card. Wait briefly for the exact element, retaining the fallback
      // for one that is resolved or missing.
      for (let attempt = 0; attempt < 10 && active(); attempt++) {
        await (attempt === 0 ? waitForPaintFrame() : waitForBusyHistoryMs(100))
        if (!active()) return
        targetEl = findReplyTargetElement(view, target)
        if (!onlyNear(targetEl)) break
      }
      if (!active()) return
    }
    // The drawer this jump came from may still cover the transcript, which
    // can't take the focus until it has closed.
    for (let attempt = 0; attempt < 10; attempt++) {
      if (!targetEl?.closest("[inert]")) break
      await waitForBusyHistoryMs(100)
      if (
        runId !== replyJumpRunId ||
        feedKey() !== scope ||
        !view.isConnected ||
        !transcriptShown()
      )
        return
    }
    if (targetEl) {
      highlightReplyTargetElement(targetEl)
    } else if (
      conversationHistory.hasUnrevealedPages() ||
      conversationHistory.hasNextPage()
    ) {
      toast.info(
        t(msg("Couldn't load enough history to find the original message"))
      )
    } else {
      toast.info(t(msg("Original message unavailable")))
    }
  }
  // The turn this device sent reserves the viewport (CSS, see ChatFeed.css)
  // so its prompt sits at the top with the reply below. Cleared per feed.
  const [reserveLatestTurn, setReserveLatestTurn] = createSignal(false)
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
  // Resolve the owning agent ID for the active thread, matching foldedAgentID's
  // rules (Space Main `main:<kg>` stays distinct from personal Main `main`, and
  // an unresolved thread returns "" rather than falling back to the thread ID).
  const activeHostAgentId = createMemo(() =>
    resolveActiveHostAgentId({
      activeThreadId: activeThreadId(),
      mainSessionId: MAIN_SESSION_ID,
      activeKgID: activeKgID(),
      sidebarAgents: sidebarAgents(),
      sessions: sessions(),
      getSessionAgentId: sessionAgentId,
    })
  )
  // Queue rows are the durable source for failed prompts. Fetch them for every
  // visible thread (not only while a response is streaming), then share the
  // exact cache key the composer/socket reducers already maintain. The rows
  // are read from the cache (useChatQueueSnapshot below), never this query's
  // `.data`, so a thread switch is not held behind this fetch (DITTO-2553).
  const deferHiddenChatFeed = useFeature(FLAG_DEFER_HIDDEN_CHAT_FEED)
  const chatWorkDeferred = () =>
    shouldDeferHiddenChatWork(mainSurface(), deferHiddenChatFeed())

  useQuery(() => ({
    ...chatQueueOptions(authUser(), activeGraph().kgID, activeAgentID()),
    enabled:
      !!authUser()?.uid &&
      activeGraph().ready &&
      chatSocketRoutesAvailable() &&
      !isOptimisticAgentId(activeAgentID()) &&
      !chatWorkDeferred(),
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
  // Gate on activeGraph().ready so an unresolved ("loading") or unavailable
  // ("missing") Space — whose fallback kgID is "" — never reads Personal Main's
  // cached failed prompts at chatQueueKey(uid, "", "main").
  const chatQueueState = useChatQueueSnapshot(() =>
    activeGraph().ready
      ? chatQueueKey(authUser()?.uid ?? "", activeGraph().kgID, activeAgentID())
      : ["chat-queue", "__unavailable__"]
  )
  // A turn deleted while saving and then saved while the app was closed
  // reaches no rename here; its queue row names the saved pair instead.
  createEffect(
    () =>
      (chatQueueState()?.items ?? []).flatMap((row) => {
        const pairID = (row.metadata as { resultPairID?: unknown } | null)
          ?.resultPairID
        return typeof pairID === "string" && pairID
          ? [`${row.messageID || row.id}|${row.clientMessageID}|${pairID}`]
          : []
      }),
    (links) => {
      for (const entry of links) {
        const [turnID, clientMessageID, pairID] = entry.split("|")
        linkPendingDeleteTurn(turnID, pairID, clientMessageID)
        // The same link settles a sent row whose pair.created/stream.done
        // this device missed (backgrounded through an approval pause,
        // reconnected with resume.miss); otherwise it stays the newest row.
        conversationHistory.adoptQueuedTurnPair(
          activeThreadId() ?? null,
          activeGraph().kgID,
          turnID,
          pairID
        )
      }
    }
  )
  const failedPrompts = createChatFeedFailedPrompts(
    chatQueueState,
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
    const owner = authUser()
    const uid = owner?.uid ?? ""
    const graph = activeGraph()
    const agentID = activeAgentID()
    const messageID = row.messageID || row.id
    if (!messageID) {
      throw new Error(t(msg("This saved message couldn't be identified.")))
    }
    const event = await cancelChatMessageREST(
      agentID,
      messageID,
      graph.kgID,
      undefined,
      owner ?? undefined
    )
    // Dismissed, but another account is on screen now: its chat is not touched,
    // and the first account reads its own queue again when it returns.
    if ((authUser()?.uid ?? "") !== uid) {
      queryClient.removeQueries({
        queryKey: chatQueueKey(uid, graph.kgID, agentID),
        exact: true,
      })
      return
    }
    // The timeline hides this turn's live row only while it is failed; once
    // dismissed, that row (ending in the error text) must not reappear.
    conversationHistory.discardCommandMessage(
      activeThreadId() ?? null,
      graph.kgID,
      messageID
    )
    queryClient.setQueryData<ChatQueueState>(
      chatQueueKey(uid, graph.kgID, agentID),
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

  const retryFailedPrompt = async (
    row: ChatSocketEvent
  ): Promise<void | false> => {
    const thread = activeThreadId()
    const space = activeGraph().alias
    const uid = authUser()?.uid ?? ""
    if (!(await sharedAgentNoteWasShown(thread, activeKgID, t))) return false
    // Another chat is open now; the failed message keeps its Retry.
    if (
      activeThreadId() !== thread ||
      activeGraph().alias !== space ||
      (authUser()?.uid ?? "") !== uid
    )
      return false
    const graph = activeGraph()
    const agentID = activeAgentID()
    const topic = activeThreadChatTopicForGraph(graph, uid, activeThreadId())
    const messageID = row.messageID || row.id
    if (!topic || !messageID) {
      throw new Error(t(msg("This saved message couldn't be identified.")))
    }
    await retryFailedTurn({
      event: row,
      client: chatSocket.client(),
      queryClient,
      conversation: conversationHistory,
      topic,
      uid,
      agentID,
      sessionID: activeThreadId() ?? null,
      graphID: graph.kgID,
    })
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
  useNotificationAgentNames(
    sessions,
    sidebarAgents,
    () => notificationsPopoverOpen() || cardSurfaceView() === "cards"
  )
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

  useCloseCardsOnNavigation()

  const returnToRegularConversation = (): void => {
    const target = showChat()
    if (target && target.threadId !== activeThreadId()) {
      setActiveThreadId(target.threadId)
    }
    if (target) setMainSurface(target.surface)
  }

  const [questionJump, setQuestionJump] =
    createSignal<ReturnType<typeof deferQuestionJump>>(null)
  // A notification row asked for a conversation. ChatFeed is where that can be
  // honoured: it holds the thread context and the active graph, neither of
  // which a module-level row handler can reach.
  createEffect(
    () => [requestedThread(), activeKgID(), authUser()?.uid] as const,
    ([, kgID, uid]) => {
      // Scoped to the active graph: a session id only means something inside the
      // graph it came from, so a request for another graph waits rather than
      // opening the wrong conversation.
      const target = consumeChatThreadRequest(kgID, uid)
      if (!target) return
      setQuestionJump(deferQuestionJump(target, feedKey()))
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

  const accessibleGraphs = useFeedAccessibleKnowledgeGraphs()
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

  // Track thread switches to show loading skeleton instead of stale messages.
  // placeholderData keeps old data visible during refetch, so we manually gate
  // on the thread ID changing and clear once isFetchingNextPage settles.
  const [switchingThread, setSwitchingThread] = createSignal(false)
  let switchTimer: ReturnType<typeof setTimeout> | undefined
  const isNewChatSurface = createMemo(
    () => mainSurface() === "new-chat" && !activeThreadId()
  )

  onCleanup(() => {
    clearTimeout(switchTimer)
  })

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
        if (
          isNewChatSurface() ||
          isOptimisticAgentId(activeThreadId()) ||
          conversationHistory.hasCachedFeed()
        ) {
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
  // Opening the thread at its latest message is ChatScroller's resetKey.
  createEffect(
    () => messages(),
    () => {
      if (switchingThread() && conversationHistory.hasCachedFeed()) {
        clearTimeout(switchTimer)
        setSwitchingThread(false)
      }
    }
  )

  // Loading older history needs no scroll preservation: in the column-reverse
  // feed, rows prepended at the top land beyond the scroll origin.
  // Start the existing cursor request while the reader approaches older rows.
  const autoLoadPending = new Set<string>()
  const autoLoadFailed = new Map<string, number>()
  const underfillRounds = new Map<string, number>()
  const [olderLoadError, setOlderLoadError] = createSignal<{
    scope: string
    error: UserFacingError
    staleCursor: boolean
  } | null>(null)
  const [retryingOlderLoad, setRetryingOlderLoad] = createSignal(false)
  const activeOlderLoadError = createMemo(() => {
    const current = olderLoadError()
    return current && current.scope === feedKey() ? current : null
  })
  const fetchApproachingOlderMessages = async (
    userGesture = false,
    underfill = false,
    supersededRetries = 0
  ) => {
    // Every automatic page starts here: none for a transcript nobody can see.
    if (!canPageHistory()) return
    const scope = feedKey()
    if (userGesture) underfillRounds.delete(scope)
    const failure = autoLoadFailed.get(scope)
    if (failure && userGesture && Date.now() - failure > 3000) {
      autoLoadFailed.delete(scope)
      if (olderLoadError()?.scope === scope) setOlderLoadError(null)
    }
    if (
      autoLoadPending.has(scope) ||
      autoLoadFailed.has(scope) ||
      conversationHistory.isLoading() ||
      conversationHistory.isFetchingNextPage() ||
      (!hasLocalHistory() && !conversationHistory.hasNextPage())
    )
      return
    autoLoadPending.add(scope)
    let succeeded = false
    let failed = false
    try {
      const local = hasLocalHistory()
      if (local) {
        revealLocalHistory()
        succeeded = true
      } else {
        succeeded = await conversationHistory.fetchNextPageIfIdle(underfill)
      }
      if (succeeded) {
        // A local reveal cannot satisfy a deferred server read or reply jump.
        if (!local && olderLoadError()?.scope === scope) setOlderLoadError(null)
        if (!local && resumeOlderPage === scope) {
          resumeOlderPage = undefined
          resumeOlderPageStaleCursor = false
        }
        if (underfill && feedKey() === scope)
          underfillRounds.set(scope, (underfillRounds.get(scope) ?? 0) + 1)
      }
    } catch (error) {
      if (!isRequestCancelledError(error)) {
        failed = true
        if (feedKey() === scope) {
          autoLoadFailed.set(scope, Date.now())
          const staleCursor =
            getErrorCode(error) === "conversation_feed_invalid"
          const ue = notifyError(error, t, {
            operation: t(msg("Couldn't load older messages")),
            where: "Chat history",
            onRetry: () => void retryOlderMessages(scope, staleCursor),
            // Scrolling loads these pages; only a pressed retry asks for one.
            background: !retryingOlderLoad(),
          })
          setOlderLoadError({ scope, error: ue, staleCursor })
        }
      }
    } finally {
      autoLoadPending.delete(scope)
      if (succeeded) {
        requestAnimationFrame(() => {
          if (
            feedKey() === scope &&
            feedScroll?.element.isConnected &&
            feedScroll.metrics().maxScroll === 0
          )
            fillUnderfilledHistory()
        })
      } else if (
        !failed &&
        feedKey() === scope &&
        canPageHistory() &&
        conversationHistory.hasNextPage()
      ) {
        // A head refresh superseded or cancelled this older-page fetch. If the
        // refresh is still in flight, the post-fetch effect resumes via
        // resumeOlderPage; if it already settled, retry up to twice after paint.
        if (conversationHistory.isFetching()) {
          resumeOlderPage = scope
        } else if (
          supersededRetries < 2 &&
          (userGesture || underfill || resumeOlderPage === scope)
        ) {
          requestAnimationFrame(() => {
            if (feedKey() === scope && canPageHistory()) {
              void fetchApproachingOlderMessages(
                userGesture,
                underfill,
                supersededRetries + 1
              )
            }
          })
        }
      }
    }
  }

  // Keep the inline retry mounted and its completion pending until a head
  // refresh can run without dropping a pending or streaming message.
  let deferredOlderRetry:
    | {
        scope: string
        staleCursor: boolean
        resolve: (retry?: Promise<void>) => void
      }
    | undefined
  const retryOlderMessages = async (
    scope = feedKey(),
    staleCursor = activeOlderLoadError()?.staleCursor ?? false
  ): Promise<void> => {
    if (feedKey() !== scope) return
    if (resumeReplyJumpTarget?.scope === scope)
      resumeReplyJumpTarget = undefined
    // A second press supersedes the previous queued request.
    deferredOlderRetry?.resolve()
    deferredOlderRetry = undefined
    if (
      !canPageHistory() ||
      (staleCursor && conversationHistory.hasActivePendingMessage())
    ) {
      return new Promise<void>((resolve) => {
        deferredOlderRetry = { scope, staleCursor, resolve }
      })
    }
    autoLoadFailed.delete(scope)
    if (olderLoadError()?.scope === scope) setOlderLoadError(null)
    setRetryingOlderLoad(true)
    try {
      if (staleCursor) {
        // A 400 conversation_feed_invalid means the stored cursor no longer
        // points to a valid row. Refresh the head window first so the next
        // page request uses a fresh cursor instead of re-sending the dead one.
        await conversationHistory.refetch({
          cancelRefetch: false,
          throwOnError: true,
        })
        if (feedKey() !== scope) return
      }
      await fetchApproachingOlderMessages(true)
    } catch (error) {
      if (isRequestCancelledError(error)) {
        if (feedKey() === scope) {
          resumeOlderPage = scope
          resumeOlderPageStaleCursor = staleCursor
        }
        return
      }
      if (feedKey() === scope) {
        autoLoadFailed.set(scope, Date.now())
        const nextStaleCursor =
          getErrorCode(error) === "conversation_feed_invalid"
        const ue = notifyError(error, t, {
          operation: t(msg("Couldn't load older messages")),
          where: "Chat history",
          onRetry: () => void retryOlderMessages(scope, nextStaleCursor),
        })
        setOlderLoadError({ scope, error: ue, staleCursor: nextStaleCursor })
      }
      return
    } finally {
      setRetryingOlderLoad(false)
    }
  }

  // DITTO-2802: history read far back through is released once the reader
  // has settled at the latest message again. Intent is read when the timer
  // fires, not when it was set: still this feed, still at the latest. The
  // release keeps every page down to the oldest row on screen, so a feed that
  // shrank to fit its viewport (or short rows) loses nothing visible.
  const oldestVisibleMessageId = (view: HTMLElement): string | undefined => {
    const box = view.getBoundingClientRect()
    let oldest: { id: string; top: number } | undefined
    for (const row of view.querySelectorAll<HTMLElement>(
      ".message-pair[data-message-id]"
    )) {
      const rect = row.getBoundingClientRect()
      const id = row.dataset.messageId
      if (!id || rect.height === 0) continue
      if (rect.bottom <= box.top || rect.top >= box.bottom) continue
      if (!oldest || rect.top < oldest.top) oldest = { id, top: rect.top }
    }
    return oldest?.id
  }
  // A fetch in flight or a turn being sent blocks the release. The scheduler
  // keeps it and runs it again once that blocker clears (the effect below);
  // each run recomputes the oldest row on screen.
  const historyRelease = createReleaseScheduler(HISTORY_RELEASE_DELAY_MS)
  const scheduleHistoryRelease = () => {
    const scope = feedKey()
    historyRelease.schedule(() => {
      const view = feedScroll?.element
      if (feedKey() !== scope || !view?.isConnected) return "done"
      if (!feedScroll?.metrics().atLatest) return "done"
      const oldest = oldestVisibleMessageId(view)
      if (!oldest) return "done"
      if (renderWindow().windowed && !conversationHistory.releaseBlocked())
        revealLocalHistory(oldest)
      if (conversationHistory.releaseScrolledHistory(oldest)) return "done"
      return conversationHistory.releaseBlocked() ? "busy" : "done"
    })
  }
  createEffect(conversationHistory.releaseBlocked, (blocked) => {
    if (!blocked) historyRelease.unblocked()
  })
  onCleanup(historyRelease.cancel)

  const fillUnderfilledHistory = () => {
    const scope = feedKey()
    if (
      (underfillRounds.get(scope) ?? 0) >= 10 ||
      autoLoadPending.has(scope) ||
      autoLoadFailed.has(scope) ||
      conversationHistory.isLoading() ||
      conversationHistory.isFetchingNextPage() ||
      (!hasLocalHistory() && !conversationHistory.hasNextPage())
    )
      return
    void fetchApproachingOlderMessages(false, true)
  }

  const isComposerFocused = () => {
    const activeElement = document.activeElement
    return (
      activeElement instanceof HTMLElement &&
      !!activeElement.closest(".composer-message-box-row")
    )
  }

  // A send from this device: apply a compact send buffer on the new turn,
  // bring the reader to the latest message (one write, and none when already
  // there), and hold the prompt at the top if a long reply outgrows the
  // viewport (Lifted).
  const settleLocalSend = (turnID: string) => {
    setReserveLatestTurn(true)
    feedScroll?.toLatest({ reason: "send" })
    feedScroll?.liftLatest(turnRowKey(turnID))
  }

  // The turn (by render key: the id it was first drawn with) the last local
  // send was settled for, so a turn is never settled twice as its id moves
  // from `sending-*` to `remote-<turn>`.
  let settledForTurnKey: string | undefined
  const alreadySettled = (pendingId: string) =>
    settledForTurnKey === messageRenderKey(pendingId)

  // A command send draws its row at send, before the server names the turn
  // (`sending-<clientMessageID>`, only ever created by this device's
  // composer). Settle it then, so the send, its row and Lifted land in one
  // frame instead of after the acknowledgement's round trip.
  createEffect(
    () => {
      // Wait for the scroll owner, or a restored send would be marked
      // settled while toLatest and liftLatest had nothing to act on.
      if (!feedScrollReady()) return undefined
      const latest = messages()[0]?.id
      return latest?.startsWith("sending-") ? latest : undefined
    },
    (sendingId) => {
      if (!sendingId || alreadySettled(sendingId)) return
      if (activeCodeTask()) return
      setMainSurface("chat")
      settledForTurnKey = messageRenderKey(sendingId)
      settleLocalSend(sendingId)
    }
  )

  createEffect(
    () => streamingAssistant()?.pendingMessageId,
    (pendingId, prevPendingId) => {
      if (!pendingId && prevPendingId) settledForTurnKey = undefined
      if (pendingId && !prevPendingId) {
        // A command-driven send streams under a `remote-<turnID>` id too;
        // the slot's localSend mark is what tells it from another device.
        // Only a send from here moves the feed; another device's stream
        // grows at the bottom and is followed by the browser if the reader
        // is at the latest message, and leaves them alone if not. A Ditto
        // Code task / Router run is followed like a log: no reservation.
        const { isRemote, slide } = planPendingMessageSlide({
          pendingId,
          localSend: streamingAssistant()?.localSend,
          composerFocused: isComposerFocused(),
        })
        // A socket replay can arrive after Files has restored a document.
        // Only a send from this device should bring chat to the front.
        if (!isRemote) setMainSurface("chat")
        // Before the scroll owner exists the localSend effect below
        // settles the turn once it does.
        if (
          !isRemote &&
          slide &&
          feedScrollReady() &&
          !activeCodeTask() &&
          !alreadySettled(pendingId)
        ) {
          settledForTurnKey = messageRenderKey(pendingId)
          settleLocalSend(pendingId)
        }
      }
    }
  )

  // The socket can announce a turn before the send's own acknowledgement
  // marks it as sent from here; settle it when the mark arrives (or when the
  // scroll owner does, if the mark came first).
  createEffect(
    () => {
      if (!feedScrollReady()) return undefined
      const assistant = streamingAssistant()
      return assistant?.localSend ? assistant.pendingMessageId : undefined
    },
    (pendingId) => {
      if (!pendingId || alreadySettled(pendingId)) return
      if (activeCodeTask()) return
      settledForTurnKey = messageRenderKey(pendingId)
      settleLocalSend(pendingId)
    },
    { defer: true }
  )

  // With normal column flow, we need to reverse messages for display
  // API returns newest-first, but DOM needs oldest-first for visual top-to-bottom
  // Rows deleted while still saving stay hidden through refetches, socket
  // projections and reloads until their saved pair is gone (ditto-app#4064).
  const displayMessages = createMemo(() => {
    if (chatWorkDeferred() || !activeGraph().ready) return []
    return withoutPendingDeletes(messages()).slice().reverse()
  })
  const isLoading = createMemo(
    () =>
      !isNewChatSurface() &&
      (switchingThread() || conversationHistory.isLoading() || isAuthLoading())
  )
  const visibleFailedPrompts = createMemo(() => {
    if (!activeGraph().ready) return []
    return failedPrompts().filter(
      (prompt) =>
        !isTurnPendingDelete(prompt.messageID || prompt.id) &&
        !isTurnPendingDelete(prompt.clientMessageID)
    )
  })
  // Rows deleted while saving do not count: a thread whose only rows were
  // deleted shows its empty state.
  // Keep the welcome exchange mounted after the connector decision, even
  // before Main receives its first server turn. Never replace active setup
  // during OAuth verification, since its card records the connection.
  const onboardingPhase = useConversationalOnboarding()
  const hasSetupTranscript = createMemo(() => {
    const uid = authUser()?.uid
    if (
      !uid ||
      activeAgentID() !== MAIN_SESSION_ID ||
      activeKgID() ||
      onboardingPhase()
    )
      return false
    onboardingLocalRevision()
    const local = readLocalOnboarding(uid)
    return (
      local.completed &&
      !!local.steps.inbox &&
      local.steps[CONVERSATIONAL_ONBOARDING_MARKER] === "completed"
    )
  })
  // Verification can settle in another tab before the question mounts here.
  const [storageRevision, setStorageRevision] = createSignal(0)
  const scanChanged = (event: StorageEvent) => {
    if (!event.key || event.key === scanKey(authUser()?.uid ?? ""))
      setStorageRevision((n) => n + 1)
  }
  window.addEventListener("storage", scanChanged)
  onCleanup(() => window.removeEventListener("storage", scanChanged))
  const showScan = createMemo(() => {
    storageRevision()
    const uid = authUser()?.uid
    if (
      !uid ||
      onboardingPhase() ||
      !showComposer() ||
      connectorDittoSession() ||
      !activeGraph().ready ||
      !activeGraph().canWrite
    )
      return false
    return scanOffers(uid).some(
      (row) =>
        row.threadId === activeAgentID() && row.kgID === activeGraph().kgID
    )
  })
  const hasContentRaw = createMemo(
    () => displayMessages().length > 0 || visibleFailedPrompts().length > 0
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
  // Rows exist but every one was deleted while saving: empty, latch or not.
  // (The flicker the latch guards against has no rows at all.)
  const onlyPendingDeletes = () =>
    !hasContentRaw() && (messages().length > 0 || failedPrompts().length > 0)
  const hasContent = () =>
    showScan() ||
    hasSetupTranscript() ||
    hasContentRaw() ||
    (feedReadiness().ready && !onlyPendingDeletes())
  // Transient scan offers do not latch the feed once dismissed.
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
  const termsHeld = useChatHeldForConsent()
  const historyScope = createMemo(() => {
    if (
      !isCurrentPrincipal() ||
      termsHeld() ||
      !showComposer() ||
      (mainSurface() !== "chat" && mainSurface() !== "new-chat") ||
      activeGroupChatId() ||
      activePersonalPRThread() ||
      activeCodeTask() ||
      activeConnectorSession()
    )
      return null
    const id = activeThreadId()
    if (id && id !== MAIN_SESSION_ID) {
      if (getSharedAgentForThread(id) || isSharedOwnerPending(id)) return null
      const session = sessions().find((row) => row.id === id)
      if (
        !session ||
        session.type !== "chat" ||
        session.kgID ||
        (session.threadKind &&
          session.threadKind !== "normal" &&
          session.threadKind !== "main")
      )
        return null
    }
    return privateHistoryScope(
      authUser()?.uid,
      activeGraph(),
      activeHostAgentId(),
      id,
      pendingAgentThread()
    )
  })
  const historyChat = createHistoryImportChat(historyScope, () => {
    setReserveLatestTurn(false)
    feedScroll?.toLatest({ reason: "send" })
  })

  // The chat opened from a pill, and the main chat its Back returns to.
  const [openedFromPill, setOpenedFromPill] = createSignal<{
    threadId: string
    mainThreadId: string
  } | null>(null)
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
    // A pill is never a main chat, whatever stale rows still say about it.
    if (openedFromPill()?.threadId === active) return ""
    return mainChatAgentId(active, sidebarAgents(), sessions())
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
  const foldedThreads = createMemo<FoldedThreadMarker[]>(() => {
    if (!foldThreadsEnabled() || !foldedAgentID()) return []
    void agentAllThreads.dataUpdatedAt
    return foldedThreadMarkers(latestQueryData(agentAllThreads)?.items ?? [])
  })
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
  type AttentionNotice =
    | { id: string; upsert: Parameters<typeof upsertNotification>[0] }
    | { id: string; upsert?: undefined }
  const collectedAttentionCards = createMemo<{
    cards: AttentionCard[]
    freshCardIDs: string[]
    answers: (GenUIAnswer & { uiId: string })[]
    /** Notification writes for newly seen cards, applied by an effect. */
    notices: AttentionNotice[]
  }>(() => {
    if (chatWorkDeferred()) {
      return { cards: [], freshCardIDs: [], answers: [], notices: [] }
    }
    const cards: AttentionCard[] = []
    const freshCardIDs: string[] = []
    // A memo may not write reactive state: upserting the notification here
    // threw REACTIVE_WRITE_IN_OWNED_SCOPE and the feed's error boundary took
    // the whole conversation down the first time an unanswered card loaded.
    const notices: AttentionNotice[] = []
    const graphId = activeKgID()
    const sessionId = activeAgentID()
    const chat = `${graphId}:${sessionId}`
    const collect = (
      messageID: string,
      parts: readonly ContentV2[],
      fresh = false,
      arrivedAt?: number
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
        const uiId = (match.record as { uiId?: unknown }).uiId
        if (typeof uiId === "string") cardPairs.set(uiId, messageID)
        const known = attentionCardCache.get(id)
        const cached = known?.fingerprint === fingerprint ? known : undefined
        if (cached?.chat === chat) {
          cards.push(cached.card)
          return
        }

        // Chat chips and the sent bubble's provenance chip address cards by
        // uiId; only this collector knows the deck id they map to.
        if (typeof uiId === "string") {
          registerGenUIDeckCard(uiId, id, metadata.title)
        }

        // Key the notification by uiId: one message identity churns through
        // optimistic → streaming → persisted ids, and keying by message id
        // stacked a duplicate row for each identity of the same card.
        const notificationID = `genui:${typeof uiId === "string" ? uiId : id}`
        notices.push(
          metadata.complete ||
            (typeof uiId === "string" && genUIAnswerFor(uiId))
            ? { id: notificationID }
            : {
                id: notificationID,
                upsert: genUICardNotification({
                  id: notificationID,
                  title: metadata.title,
                  status: metadata.status,
                  uiId: typeof uiId === "string" ? uiId : undefined,
                  chat:
                    graphId === undefined
                      ? undefined
                      : { graphId, sessionId, pairId: messageID },
                  arrivedAt,
                  fresh,
                }),
              }
        )

        // The same card under its chat's new id: only its row changes.
        if (cached) {
          attentionCardCache.set(id, { ...cached, chat })
          cards.push(cached.card)
          return
        }

        const card: AttentionCard = {
          id,
          kind: match.kind,
          uiId: typeof uiId === "string" ? uiId : undefined,
          sizeHint: genUICardSize(match.record, "deck"),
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
                  title: t(msg("Sent to {{name}}"), {
                    name: thinkingAgentName(
                      activeThreadId(),
                      sessions(),
                      sidebarAgents(),
                      activeKgID()
                    ),
                  }),
                  detail: `${metadata.title} · ${label}`,
                })
                removeNotification(notificationID)
              },
            }),
        }
        attentionCardCache.set(id, { fingerprint, card, chat })
        cards.push(card)
        if (
          fresh &&
          !metadata.complete &&
          genUICardSize(match.record) !== "inline"
        ) {
          freshCardIDs.push(id)
        }
      })
    }

    const answers: (GenUIAnswer & { uiId: string })[] = []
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
      collect(message.id, message.output ?? [], at > mountedAt, at)
      // The backend stamps a2ui on the text part that answered a card
      // (backend#2224); harvesting it here is what makes "You answered"
      // survive a reload.
      for (const part of message.input ?? []) {
        if (part.a2ui?.uiId && part.content) {
          answers.push({
            uiId: part.a2ui.uiId,
            label: part.a2ui.actionLabel ?? "",
            response: part.content,
            actionId: part.a2ui.actionId,
          })
        }
      }
    }
    const streaming = streamingAssistant()
    if (streaming) collect(streaming.pendingMessageId, streaming.output, true)
    // History can contain the answer in a later turn, before the answer
    // registry has hydrated. Resolve those notices in the same batch.
    const answered = new Set(answers.map(({ uiId }) => `genui:${uiId}`))
    return {
      cards,
      freshCardIDs,
      answers,
      notices: notices.map(
        (notice): AttentionNotice =>
          answered.has(notice.id) ? { id: notice.id } : notice
      ),
    }
  })
  createEffect(
    () => collectedAttentionCards().notices,
    (notices) => {
      for (const notice of notices) {
        if (notice.upsert) upsertNotification(notice.upsert)
        else removeNotification(notice.id)
      }
    }
  )
  // Streaming rebuilds the answers array on every token; re-register only
  // when the answers themselves change.
  createEffect(
    () => JSON.stringify(collectedAttentionCards().answers),
    (serialized) => {
      const answers = JSON.parse(serialized) as ReturnType<
        typeof collectedAttentionCards
      >["answers"]
      for (const { uiId, ...answer } of answers) {
        registerGenUIAnswer(uiId, answer)
        // A cached card has no new notice batch when its answer arrives.
        const id = `genui:${uiId}`
        if (getNotification(id)) removeNotification(id)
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

  // Main surfaces are first-class views, not side effects of the chat feed.
  // A cold reload starts on "new-chat", but durable failed prompts must win over
  // that empty surface so a refresh can never hide the user's retry controls.
  const showHome = createMemo(
    () =>
      isNewChatSurface() && !isLoading() && visibleFailedPrompts().length === 0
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

  let coldRetryButton: HTMLButtonElement | undefined
  let coldRetryGeneration = 0
  onCleanup(() => coldRetryGeneration++)
  const retryColdLoad = (
    event: MouseEvent & { currentTarget: HTMLButtonElement }
  ) => {
    const generation = ++coldRetryGeneration
    const scope = feedKey()
    const main =
      event.detail === 0 && event.currentTarget === document.activeElement
        ? event.currentTarget.closest<HTMLElement>("#main-content")
        : null
    const pending = conversationHistory.refetch()
    if (!main) return

    // Retrying replaces the button even on failure. Wait for its replacement
    // and leave focus alone if the reader moved elsewhere while waiting.
    const restore = () =>
      scheduleRestoreFocusIfDropped(
        () => {
          if (
            generation !== coldRetryGeneration ||
            feedKey() !== scope ||
            !main.isConnected
          )
            return
          return coldRetryButton?.isConnected ? coldRetryButton : main
        },
        { preventScroll: true }
      )
    void pending.then(restore, restore)
  }

  const [reveal, setReveal] = createSignal<{
    revision: number
    trimTo?: string
  }>({ revision: 0 })
  const savedTailCount = () => {
    const rows = chatDisplayMessages()
    let count = 0
    // Bound the first mount even for agents with only scheduled activity.
    while (
      count < MAX_INITIAL_SAVES &&
      count < rows.length &&
      isAgentSavedMemoryPair(rows[rows.length - 1 - count]!)
    )
      count++
    return count
  }
  const renderWindow = createMemo((previous?: AgentHistoryWindow) =>
    agentHistoryWindow(
      previous,
      feedKey(),
      !!activeThreadId(),
      chatDisplayMessages(),
      reveal(),
      savedTailCount()
    )
  )
  const renderedMessages = createMemo(() => {
    const start = renderWindow().start
    const rows = chatDisplayMessages()
    return start ? rows.slice(start) : rows
  })
  // Turns sent and received by a reader who stays near the latest one never
  // pass through scheduleHistoryRelease. A long reply leaves its prompt at the
  // top of the view, short of "at the latest", so nearness is what counts.
  // Rows leave from the far end, above the view, and nothing on screen moves.
  const grownChatRelease = createReleaseScheduler(HISTORY_RELEASE_DELAY_MS)
  const trimGrownChat = () => {
    const scope = feedKey()
    grownChatRelease.schedule(() => {
      const view = feedScroll?.element
      if (feedKey() !== scope || !view?.isConnected) return "done"
      const { fromLatest, clientHeight } = feedScroll!.metrics()
      if (fromLatest > clientHeight * 2) return "done"
      const oldest = oldestVisibleMessageId(view)
      const trimTo =
        oldest &&
        settledTrimTarget(chatDisplayMessages(), renderWindow().start, oldest)
      if (trimTo) revealLocalHistory(trimTo)
      return "done"
    })
  }
  createEffect(
    () =>
      activeThreadId() && !conversationHistory.releaseBlocked()
        ? renderedMessages().length
        : 0,
    (drawn) => {
      if (drawn > SETTLED_ROWS_MAX) trimGrownChat()
      else grownChatRelease.cancel()
    }
  )
  onCleanup(grownChatRelease.cancel)
  const hasLocalHistory = () => renderWindow().start > 0
  const hasEarlierTurns = () =>
    renderedMessages().length > 0 &&
    (hasLocalHistory() || !!conversationHistory.hasNextPage())
  const revealLocalHistory = (trimTo?: string) =>
    setReveal((current) => ({ revision: current.revision + 1, trimTo }))

  // DITTO-2802: "If it is not visible, don't load it." Older history is paged
  // only into a transcript the reader can see. Memories, Files, Settings and
  // the other surfaces unmount the scroller; the notification cards keep it
  // mounted under their stage, and Home renders in place of its rows.
  const transcriptShown = createMemo(
    () => feedScrollReady() && !showHome() && cardSurfaceView() !== "cards"
  )
  // Only an explicit Open chat may move the reader. Reuse the existing
  // bounded, cancellable history pager and reveal the exact delivered pair.
  createEffect(
    () =>
      [
        questionJump(),
        feedKey(),
        transcriptShown() &&
          !conversationHistory.isLoading() &&
          !switchingThread(),
      ] as const,
    ([target, scope, ready]) => {
      if (!target) return
      const action = target.action(scope, ready)
      if (action === "wait") return
      setQuestionJump(null)
      if (action === "cancel") return
      const { question, cardUI } = target
      const shown = () => scope === feedKey() && transcriptShown()
      void waitForPaintFrame().then(async () => {
        if (!shown()) return
        await jumpToReplyTarget({
          // A live answer's message gets a new id once it is saved.
          pairID: (cardUI && cardPairs.get(cardUI)) || target.pairId,
          role: question || cardUI ? "assistant" : "user",
          question,
        })
        // Opened last, so that closing the card leads back to its message.
        // One answered in the meantime is only shown in the chat.
        if (!cardUI || !shown() || !getNotification(`genui:${cardUI}`)) return
        const card = attentionCards().find(({ uiId }) => uiId === cardUI)
        if (card) openCardModal(card.id)
      })
    }
  )
  // Asked when a page would start, so a background tab or a pane laid out
  // with no box (display: none) does not page either.
  const canPageHistory = () => {
    const view = feedScroll?.element
    return (
      transcriptShown() &&
      !!view?.isConnected &&
      view.clientHeight > 0 &&
      document.visibilityState !== "hidden"
    )
  }
  // Leaving stops the older page this feed asked for: its rows would land
  // where nobody reads them. A head refresh is left alone, and the pages
  // already held stay (the cancel reverts to the cache as it stands). The
  // reader did ask for that page, so it is asked for again on their return;
  // a reader parked at the oldest row has no scroll left to ask with. The
  // ask is kept until a page for it has landed.
  let resumeOlderPage: string | undefined
  let resumeOlderPageStaleCursor = false
  let resumeReplyJumpTarget: { scope: string; target: FeedJump } | undefined
  createEffect(transcriptShown, (shown, wasShown) => {
    if (
      !shown &&
      wasShown &&
      autoLoadPending.has(feedKey()) &&
      conversationHistory.cancelOlderPageFetch()
    )
      resumeOlderPage = feedKey()
  })

  // A refresh can temporarily make an automatic page request a no-op.
  // Recheck once it completes even when the feed's dimensions did not change,
  // and when the transcript is shown again: it resumes filling where it left.
  createEffect(
    () =>
      [
        feedKey(),
        transcriptShown(),
        conversationHistory.isFetching(),
        conversationHistory.hasActivePendingMessage(),
      ] as const,
    ([scope, shown, fetching, hasPending]) => {
      if (!shown || fetching) return
      requestAnimationFrame(() => {
        if (feedKey() !== scope || !feedScroll?.element.isConnected) return
        if (deferredOlderRetry?.scope === scope) {
          const queued = deferredOlderRetry
          if (!canPageHistory() || (queued.staleCursor && hasPending)) return
          deferredOlderRetry = undefined
          queued.resolve(retryOlderMessages(scope, queued.staleCursor))
          return
        }
        if (resumeOlderPage === scope) {
          if (resumeOlderPageStaleCursor) {
            if (hasPending || conversationHistory.hasActivePendingMessage())
              return
            resumeOlderPageStaleCursor = false
            const deferredJump =
              resumeReplyJumpTarget?.scope === scope
                ? resumeReplyJumpTarget.target
                : undefined
            resumeReplyJumpTarget = undefined
            if (deferredJump) {
              resumeOlderPage = undefined
              retryReplyJump(scope, deferredJump, true)
            } else {
              void retryOlderMessages(scope, true)
            }
          } else {
            void fetchApproachingOlderMessages()
          }
        }
        // Skipped by its own guard when the resumed page just started.
        if (
          feedScroll.metrics().maxScroll === 0 &&
          feedScroll.element.querySelector(".message-pair[data-message-id]")
        )
          fillUnderfilledHistory()
      })
    }
  )
  createEffect(feedKey, (key) => {
    setActiveChatFeedKey(key)
  })
  // Find in page matched the words of a turn whose contents were dropped.
  createEffect(feedScrollReady, (ready) => {
    const view = ready ? feedScroll?.element : undefined
    if (!view) return
    const onFound = (event: Event) => {
      const row = (event.target as Element).closest<HTMLElement>(
        ".message-pair"
      )
      if (!row) return
      wakeRow(row)
      feedScroll?.reveal(row, { block: "center" })
    }
    view.addEventListener("beforematch", onFound)
    return () => view.removeEventListener("beforematch", onFound)
  })
  onCleanup(() => setActiveChatFeedKey(null))
  // A release belongs to the return that scheduled it: leaving the feed, even
  // to come straight back, cancels it (opening a feed is not a return).
  createEffect(feedKey, () => {
    historyRelease.cancel()
  })

  const showFiles = createMemo(() => mainSurface() === "files")
  const showStudio = createMemo(() => mainSurface() === "studio")
  const showFriends = createMemo(() => mainSurface() === "friends")
  const showTemporary = createMemo(() => mainSurface() === "temporary")
  const showTodos = createMemo(() => mainSurface() === "todos")
  const showBrowser = browserOpen
  const showSettings = createMemo(() => mainSurface() === "settings")
  const showArchive = createMemo(() => mainSurface() === "archived")
  const showAgentTasks = createMemo(() => mainSurface() === "agent-tasks")
  const showMemories = createMemo(() => mainSurface() === "memories")
  // A new feed (thread, graph or account) starts without a reservation.
  createEffect(
    feedKey,
    () => {
      setReserveLatestTurn(false)
      autoLoadFailed.clear()
      underfillRounds.clear()
      setOlderLoadError(null)
      setRetryingOlderLoad(false)
      deferredOlderRetry?.resolve()
      deferredOlderRetry = undefined
      resumeOlderPage = undefined
      resumeOlderPageStaleCursor = false
      resumeReplyJumpTarget = undefined
    },
    { defer: true }
  )

  // Bring the summarizing indicator into view when it first appears.
  createEffect(
    () => liveMode.isSummarizing(),
    (isSummarizing) => {
      if (isSummarizing) feedScroll?.toLatest({ smooth: true })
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
        // Measure the native composer's natural outer height (including the
        // persistent destination shelf padding) once its outer dock has its
        // full 188px reserve so `--connector-dock-overlap` matches cleanly.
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

  // The chat this feed's transcript shows, for cards in it that resume the
  // agent once the person decides (DITTO-2468). Only the transcript rows get
  // it: every other surface this component switches to (temporary chat, local
  // chats, files, notifications, ...) is not a chat the agent waits in, so a
  // card there reports nothing instead of being attributed to Main.
  const FeedCardChat = (cardProps: { children: JSX.Element }) => (
    <CardChatProvider sessionId={() => activeThreadId() ?? MAIN_SESSION_ID}>
      {cardProps.children}
    </CardChatProvider>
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
      <div
        class="chat-feed-surface-stack"
        inert={cardSurfaceView() === "cards"}
      >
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

          <Match when={showTodos()}>
            <Loading fallback={<SurfaceSkeleton />}>
              <TodosSurface />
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
            <SettingsEscapeHotkey />
            <Loading fallback={<SettingsSkeleton />}>
              <AccountSurface settingsSurface={<SettingsSurface />} />
            </Loading>
          </Match>

          <Match when={showArchive()}>
            <section
              class="depth-surface settings-surface"
              data-main-surface="archived"
            >
              <header class="depth-header navigation-space-header">
                <PageHeading class="settings-depth-title">
                  <T>Archived conversations</T>
                </PageHeading>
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

          <Match when={activeGroupChatId() && groupChatsEnabled()}>
            <Loading fallback={<ConnectorChatSkeleton />}>
              <GroupChatSurface
                threadId={mountedGroupChatId()}
                onClose={clearActiveGroupChat}
              />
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
                  externalDestinationToggle
                  privatePendingMessageId={
                    streamingAssistant()?.pendingMessageId
                  }
                  dittoReplying={conversationHistory.isSessionStreaming(
                    mountedConnectorSession().id
                  )}
                  hasOlderPrivateMessages={conversationHistory.hasNextPage()}
                  isLoadingOlderPrivateMessages={conversationHistory.isFetchingNextPage()}
                  onLoadOlderPrivateMessages={
                    conversationHistory.fetchNextPageIfIdle
                  }
                  privateMessages={connectorPrivateHistoryMessages(
                    chatDisplayMessages()
                  )}
                  renderPrivateMessage={(message) => (
                    <FeedCardChat>
                      <TurnRow
                        rowKey={turnRowKey(message.id)}
                        memory={message}
                        streamingAssistant={streamingAssistant()}
                        latestMessageId={chatDisplayMessages().at(-1)?.id}
                      >
                        <MessageRow
                          message={message}
                          streamingAssistant={streamingAssistant()}
                          userAvatarSrc={userAvatarSrc()}
                          resolveSender={resolveSenderTag()}
                          actorUID={authUser()?.uid}
                          kgID={activeKgID()}
                          canModerate={canModerateActiveGraph()}
                          workflowFromChat={false}
                          workflowSuggestions={false}
                          latestMessageId={chatDisplayMessages().at(-1)?.id}
                        />
                      </TurnRow>
                    </FeedCardChat>
                  )}
                />
              </Show>
            </Loading>
          </Match>

          <Match when={true}>
            <div class="chat-card-stage">
              {/*
                One expression owns the whole class string. A dynamic `class`
                compiles to `el.className = …`, which wipes anything `classList`
                added; classList then diffs against its own last value and skips
                re-adding a key that did not change. So `is-active` — true from
                first paint — was dropped the moment the gen_ui flag resolved
                and flipped this class from "contents" to the layer, leaving an
                opacity:0 transcript over an empty stage: a black chat feed.
              */}
              <FeedCardChat>
                <div
                  class={
                    // The stage and this layer are what makes the pane a stack
                    // rather than a column.
                    cardSurfaceView() === "chat"
                      ? "chat-transcript-layer is-active"
                      : "chat-transcript-layer"
                  }
                  aria-hidden={cardSurfaceView() === "cards" ? "true" : "false"}
                  inert={cardSurfaceView() === "cards"}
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
                      <OptionalLazyBoundary name="CodeTaskBar">
                        <Loading fallback={null}>
                          <CodeTaskBar jobId={jobId()} />
                        </Loading>
                      </OptionalLazyBoundary>
                    )}
                  </Show>
                  <Show when={activePersonalPRThread()} keyed>
                    {(prThreadId) => (
                      <OptionalLazyBoundary name="PersonalPRBar">
                        <Loading fallback={null}>
                          <PersonalPRBar
                            threadId={prThreadId}
                            reviewing={!!streamingAssistant()}
                          />
                        </Loading>
                      </OptionalLazyBoundary>
                    )}
                  </Show>
                  <ChatScroller
                    class={cn(
                      "messages-container",
                      hasEarlierTurns() && "has-earlier-turns",
                      showHome() &&
                        !historyChat.current() &&
                        "home-surface-active"
                    )}
                    scrollViewClassName="messages-scroll-view"
                    resetKey={feedKey()}
                    resumeReadingPosition={() =>
                      takeChatSurfaceReturn(feedKey())
                    }
                    isStreaming={!!streamingAssistant()}
                    loadingOlder={
                      !!questionJump() || runningJump()?.scope === feedKey()
                    }
                    loadingNewer={
                      transcriptShown() &&
                      conversationHistory.isCatchingUp() &&
                      !showLoadingSkeleton() &&
                      displayMessages().length > 0
                    }
                    jumpHidden={showHome() || cardSurfaceView() === "cards"}
                    onController={(controller) => {
                      feedScroll = controller
                      setFeedScrollReady(!!controller)
                    }}
                    onApproachingOlder={() =>
                      void fetchApproachingOlderMessages(true)
                    }
                    onUnderfilled={fillUnderfilledHistory}
                    onReturnedToLatest={scheduleHistoryRelease}
                    overlay={(controls) => (
                      <ChatTimePositionBar {...controls} />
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

                        <Match
                          when={
                            historyChat.current() &&
                            (showHome() ||
                              (!hasContent() &&
                                !chatDisplayMessages().length &&
                                !foldedThreads().length))
                          }
                        >
                          {null}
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
                            retryRef={(button) => {
                              coldRetryButton = button
                            }}
                            onRetry={retryColdLoad}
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
                          <Show
                            when={activePersonalPRThread()}
                            keyed
                            fallback={<EmptyThread />}
                          >
                            {(prThreadId) => (
                              <PersonalPREmptyState threadId={prThreadId} />
                            )}
                          </Show>
                        </Match>

                        <Match
                          when={
                            !hasContent() &&
                            foldedThreads().length === 0 &&
                            !foldedLookupPending() &&
                            chatDisplayMessages().length === 0
                          }
                        >
                          <EmptyThread />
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
                          <AccessibleKnowledgeGraphsContext
                            value={accessibleGraphs}
                          >
                            <HistoryImportContext value={historyChat}>
                              <MessagesList
                                showScan={showScan()}
                                reserveLatestTurn={reserveLatestTurn()}
                                messages={renderedMessages()}
                                failedPrompts={visibleFailedPrompts()}
                                streamingAssistant={streamingAssistant()}
                                userAvatarSrc={userAvatarSrc()}
                                ownerName={ownerName()}
                                resolveSender={resolveSenderTag()}
                                actorUID={authUser()?.uid}
                                kgID={activeKgID()}
                                canModerate={canModerateActiveGraph()}
                                workflowFromChat={workflowFromChatEnabled()}
                                workflowSuggestions={
                                  workflowFromChatEnabled() &&
                                  workflowSuggestionsEnabled()
                                }
                                awayActionsEnabled={awayActionsEnabled()}
                                collapseCrossAgentMessages={collapseCrossAgentMessagesEnabled()}
                                hostAgentId={activeHostAgentId()}
                                sessionId={activeAgentID()}
                                isStreaming={!!streamingAssistant()}
                                isSummarizing={liveMode.isSummarizing()}
                                hasEarlierMessages={
                                  hasLocalHistory() ||
                                  conversationHistory.hasNextPage() ||
                                  conversationHistory.hasUnrevealedPages()
                                }
                                movingConversationPairId={moveConversation.movingPairId()}
                                queuedConversationPairId={
                                  queuedMove()?.id ?? null
                                }
                                onMoveConversation={moveConversationFrom}
                                movedFrom={movedFrom()}
                                foldedThreads={foldedThreads()}
                                onOpenFoldedThread={openFoldedThread}
                                foldedThreadOrigin={
                                  foldedThreadOrigin() !== null
                                }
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
                                onJumpToReplyTarget={(target) =>
                                  void jumpToReplyTarget(target)
                                }
                                olderLoadError={activeOlderLoadError()?.error}
                                retryingOlderLoad={retryingOlderLoad()}
                                onRetryOlderLoad={async () => {
                                  const scope = feedKey()
                                  await retryOlderMessages(scope)
                                  // Recheck the conversation once the replacement row mounts.
                                  await new Promise<void>((resolve) =>
                                    requestAnimationFrame(() => resolve())
                                  )
                                  if (feedKey() !== scope || !canPageHistory())
                                    return
                                  return !!activeOlderLoadError()
                                }}
                              />
                            </HistoryImportContext>
                          </AccessibleKnowledgeGraphsContext>
                        </Match>
                      </Switch>
                    </Loading>
                    <HistoryImportTurn
                      chat={historyChat}
                      onNewChat={(vendor) => {
                        // An explicit child bypasses Home placement, which can
                        // otherwise route the question into an existing chat.
                        const main = resolveMainAgentIdentity(
                          "",
                          sidebarAgents(),
                          sessions()
                        )
                        const draft = {
                          agentId: main.agentId,
                          agentName: main.name,
                        }
                        historyChat.tryHistory(vendor, draft)
                        surfaceCoordinator.openNewChat(draft)
                      }}
                    />
                  </ChatScroller>
                </div>
              </FeedCardChat>
              {/* Gen UI renders as a modal over the live conversation — a
                  chip, a provenance chip, or a notification row opens the one
                  card it points at without leaving the chat. */}
              <GenUICardModal cards={attentionCards()} />
            </div>
          </Match>
        </Switch>
      </div>

      {/* View all is reachable from every surface. Leave the underlying
          view mounted so returning preserves its drafts and reading position. */}
      <Show when={cardSurfaceView() === "cards"}>
        <div class="notification-inbox-layer">
          <Loading fallback={<SurfaceSkeleton />}>
            <NotificationsSurface onDone={returnToRegularConversation} />
          </Loading>
        </div>
      </Show>
      <Show when={keepComposerMounted()}>
        {/* Primary navigation lives in the mobile drawer. Keep the composer
            mounted while returning to the directory so its draft survives. */}
        <footer
          inert={!showComposer()}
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
              <Show
                when={
                  !connectorDittoSession() &&
                  activeBackgroundTask(activeAgentID(), activeKgID())
                }
              >
                {(task) => <BackgroundTaskIndicator label={task().label} />}
              </Show>
              {/* Room for the minimized live computer, so it never covers the
                  chat or the message box. BrowserSurface draws over it. */}
              <Show when={showBrowser() && browserMinimized()}>
                <div
                  class="computer-strip-slot"
                  data-computer-strip-slot=""
                  aria-hidden="true"
                />
              </Show>
              <Loading
                fallback={
                  <div class="h-[68px] w-full animate-pulse rounded-xl bg-muted/40" />
                }
              >
                <HistoryImportContext value={historyChat}>
                  {props.sendMessage}
                </HistoryImportContext>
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
        <OptionalLazyBoundary name="BrowserSurface">
          <Loading fallback={null}>
            <Portal>
              <BrowserSurface />
            </Portal>
          </Loading>
        </OptionalLazyBoundary>
      </Show>
    </div>
  )
}

/**
 * Names the agent behind every in-progress line in the feed ("Ditto is
 * thinking…", DITTO-1996) for the rows below it.
 */
const ChatFeed: Component<ChatFeedProps> = (props) => {
  const { user: authUser } = useAuth()
  const { activeThreadId, sessions, sidebarAgents } = useThreads()
  const activeKgID = useActiveGraphKgID()
  const privacyGraph = useActiveGraphState()
  const sovereignOffered = useFeature(FLAG_SOVEREIGN_MEMORY)
  const privacyPending = () =>
    mainSurface() === "chat" &&
    !!authUser()?.uid &&
    sovereignOffered() &&
    activeKgID() === undefined
  const personal = () =>
    mainSurface() === "chat" &&
    activeKgID() === "" &&
    !!authUser()?.uid &&
    sovereignOffered()
  const privateStatus = useDittoQuery({
    queryKey: "sovereignStatus",
    url: SOVEREIGN_STATUS_URL,
    schema: SovereignStatusSchema,
    enabled: personal,
    staleTime: 30000,
    // Another device can switch this account while the chat stays open.
    refetchOnWindowFocus: true,
    refetchInterval: 60000,
  })
  const thinkingName = createMemo(() =>
    thinkingAgentName(
      activeThreadId(),
      sessions(),
      sidebarAgents(),
      activeKgID()
    )
  )
  const lookFor = (threadId: string | null | undefined) =>
    resolvePixelLookForThread(
      threadId,
      sessions(),
      sidebarAgents(),
      activeKgID()
    )
  const chatLook = createMemo(() => lookFor(activeThreadId()))
  const typingLook = (agentId?: string) => {
    if (!agentId) return chatLook()
    const thread = threadOfAgent(agentId, sidebarAgents())
    return thread ? lookFor(thread) : chatLook()
  }
  // A Ditto Code task is a chat thread that reads as one document, so its
  // replies stay flat; every other chat frames Ditto's replies as bubbles
  // (DITTO-2635). Same test as the surface's activeCodeTask, minus the job id:
  // a code thread is flat even before its run is known.
  const assistantFrame = createMemo((): AssistantFrame => {
    if (mainSurface() !== "chat") return "bubble"
    const id = activeThreadId()
    if (!id) return "bubble"
    if (codeThreadJobId(id)) return "flat"
    const metadata = sessions().find((s) => s.id === id)?.metadata
    if (
      isCodeThreadMetadata(metadata) ||
      isPersonalPRThreadMetadata(metadata) ||
      isKnownPersonalPRThread(authUser()?.uid, id)
    ) {
      return "flat"
    }
    return "bubble"
  })
  return (
    <ThinkingAgentNameContext value={thinkingName}>
      <TypingPixelLookContext value={typingLook}>
        <AssistantFrameContext value={assistantFrame}>
          <Show
            when={
              !privacyPending() &&
              (!personal() ||
                (privateStatus.isSuccess &&
                  queryData(privateStatus)?.privateRecall !== true))
            }
            fallback={
              <Show
                when={
                  personal() &&
                  privateStatus.isSuccess &&
                  queryData(privateStatus)?.privateRecall === true
                }
                fallback={
                  <Show
                    when={personal() && privateStatus.isError}
                    fallback={
                      <p role="status" class="p-4">
                        <Show
                          when={
                            privacyPending() &&
                            privacyGraph().status === "missing"
                          }
                          fallback={
                            <T>
                              Checking memory privacy. Chat is paused until
                              Ditto can verify your settings.
                            </T>
                          }
                        >
                          <T>
                            This Space is unavailable. Select another Space in
                            the sidebar to continue.
                          </T>
                        </Show>
                      </p>
                    }
                  >
                    <div role="alert" class="p-4">
                      <T>
                        Chat is paused because Ditto could not verify memory
                        privacy.
                      </T>
                      <RetryPrivacyButton
                        onClick={() => void privateStatus.refetch()}
                      >
                        <T>Try again</T>
                      </RetryPrivacyButton>
                    </div>
                  </Show>
                }
              >
                <Loading>
                  <Show
                    when={props.canSendSovereign}
                    fallback={
                      <p role="status">
                        <T>Finish account setup before sending a message.</T>
                      </p>
                    }
                  >
                    <PrivateChat
                      thread={activeThreadId() || MAIN_SESSION_ID}
                      uid={authUser()?.uid ?? ""}
                    />
                  </Show>
                </Loading>
              </Show>
            }
          >
            <ChatFeedSurface {...props} />
          </Show>
        </AssistantFrameContext>
      </TypingPixelLookContext>
    </ThinkingAgentNameContext>
  )
}

export default ChatFeed

// ============================================================================
// Subcomponents
// ============================================================================

/**
 * Escape leaves Settings for the chat it was opened from.
 * Mounted beside the whole surface, not inside the section content, so it
 * also works on Settings → Account, which renders no section content
 * (ditto-app#2962).
 */
const SettingsEscapeHotkey: Component = () => {
  const modal = useModal()

  const hasOpenModal = () =>
    Object.values(ModalId).some((id) => modal.getModalState(id))

  createHotkey(
    "Escape",
    (event: KeyboardEvent) => {
      // An open header drawer (notifications) owns Escape: it closes
      // itself and Settings stays put (DITTO-4089).
      if (
        event.defaultPrevented ||
        hasOpenModal() ||
        hasActiveModalRoot() ||
        notificationsPopoverOpen()
      ) {
        return
      }
      // A field with text in it takes Escape first, so a half-written
      // workflow description or a search survives (DITTO-4195).
      if (yieldEscapeToFilledField(event)) return
      event.preventDefault()
      // A view opened inside the page (New workflow) backs out to the page
      // before Escape leaves Settings (DITTO-4216).
      if (runSettingsEscapeStep()) return
      track("settings", {
        action: "close",
        context: "surface",
        entry: "keyboard_escape",
      })
      returnFromSettings()
    },
    {
      ignoreInputs: false,
      preventDefault: false,
      stopPropagation: false,
    }
  )

  return null
}

const SettingsSurface: Component = () => {
  const t = useT()

  return (
    <section
      class="main-surface-shell"
      aria-label={t(msg("Settings"))}
      data-main-surface="settings"
    >
      <div class="main-surface-body">
        <LazyShow
          load={() => {
            // The page's own code, alongside the frame it opens in.
            const tab = untrack(settingsSurfaceTab)
            import("@/components/modals/Settings/settingsPages")
              .then(({ preloadSettingsPage }) => preloadSettingsPage(tab))
              // The frame below reports a failed load.
              .catch(() => {})
            return import("@/components/modals/Settings").then((mod) => ({
              default: mod.SettingsSurfaceContent,
            }))
          }}
          cacheKey="settings-surface"
          fallback={<SettingsSkeleton />}
        >
          {(SettingsSurfaceContent) => (
            <SettingsSurfaceContent
              showDesktopSidebar={false}
              studioNavigation={true}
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
// MessagesList - The rows of one feed, in chronological order
// ----------------------------------------------------------------------------

interface MessagesListProps {
  showScan?: boolean
  messages: Memory[]
  failedPrompts: ChatSocketEvent[]
  streamingAssistant: StreamingAssistant | null
  userAvatarSrc: string
  ownerName?: string
  resolveSender: SenderResolver
  actorUID?: string
  kgID?: string
  canModerate?: boolean
  /** "Save as workflow" is switched on (the workflow_from_chat flag). */
  workflowFromChat: boolean
  /**
   * The end-of-turn offer is switched on (workflow_inline_suggestions, and
   * workflow_from_chat, which its one action needs).
   */
  workflowSuggestions: boolean
  /** Collapse cross-agent replies behind a preview (collapse_cross_agent_messages). */
  awayActionsEnabled?: boolean
  collapseCrossAgentMessages?: boolean
  /** Owning agent id of the currently viewed thread. */
  hostAgentId?: string
  /**
   * Server id of the conversation these rows belong to ("main" for the main
   * chat). Lets a finished turn offer "Save as workflow".
   */
  sessionId?: string
  isStreaming: boolean
  isSummarizing: boolean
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
  onRetryFailed: (message: ChatSocketEvent) => Promise<void | false>
  onDismissFailed: (message: ChatSocketEvent) => Promise<void>
  onJumpToReplyTarget?: (target: {
    pairID: string
    role: MessageReplyRole
  }) => void
  /** The latest turn was sent from here: it reserves the viewport (CSS). */
  reserveLatestTurn: boolean
  /** Inline error shown above the oldest loaded row when pagination fails. */
  olderLoadError?: UserFacingError
  /** True while a manual retry of older history is running. */
  retryingOlderLoad?: boolean
  onRetryOlderLoad?: () => Promise<boolean | undefined>
}

const MessagesList: Component<MessagesListProps> = (props) => {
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
    <div
      class="messages-list"
      data-agent-thread={props.sessionId}
      data-reserve-latest={props.reserveLatestTurn ? "true" : undefined}
    >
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
      {/* Keep the opening conversational onboarding bubbles visible at the top
          of personal Main after the first real message lands, so they never
          disappear when EmptyThread switches to MessagesList. */}
      <Show
        when={
          !props.hasEarlierMessages &&
          !props.kgID &&
          !props.foldedThreadOrigin &&
          props.sessionId === MAIN_SESSION_ID
        }
      >
        <OptionalLazyBoundary name="PersistedSetupTranscript">
          <Loading fallback={null}>
            <PersistedSetupTranscript
              chatEmpty={
                props.messages.length === 0 && !props.streamingAssistant
              }
            />
          </Loading>
        </OptionalLazyBoundary>
      </Show>
      <Show when={props.olderLoadError}>
        {(error) => (
          <OlderHistoryErrorRow
            error={error()}
            retrying={props.retryingOlderLoad}
            onRetry={() => props.onRetryOlderLoad?.()}
          />
        )}
      </Show>
      <ServerMessages
        messages={props.messages}
        foldedThreads={props.foldedThreads}
        onOpenFoldedThread={props.onOpenFoldedThread}
        hasEarlierMessages={props.hasEarlierMessages}
        movingConversationPairId={props.movingConversationPairId}
        queuedConversationPairId={props.queuedConversationPairId}
        onMoveConversation={props.onMoveConversation}
        streamingAssistant={props.streamingAssistant}
        userAvatarSrc={props.userAvatarSrc}
        ownerName={props.ownerName}
        resolveSender={props.resolveSender}
        actorUID={props.actorUID}
        kgID={props.kgID}
        canModerate={props.canModerate}
        workflowFromChat={props.workflowFromChat}
        workflowSuggestions={props.workflowSuggestions}
        awayActionsEnabled={props.awayActionsEnabled}
        collapseCrossAgentMessages={props.collapseCrossAgentMessages}
        hostAgentId={props.hostAgentId}
        sessionId={props.sessionId}
        openSuggestionPairId={openSuggestionPairId()}
        latestMessageId={latestMessageId()}
        failedPrompts={props.failedPrompts}
        retryAvailable={props.retryAvailable}
        onRetryFailed={props.onRetryFailed}
        onDismissFailed={props.onDismissFailed}
        onJumpToReplyTarget={props.onJumpToReplyTarget}
      />
      <Show when={props.showScan && props.actorUID}>
        <OptionalLazyBoundary name="ConnectorScanQuestion">
          <Loading fallback={null}>
            <ConnectorScanQuestion
              uid={props.actorUID ?? ""}
              threadId={props.sessionId ?? MAIN_SESSION_ID}
              kgID={props.kgID ?? ""}
            />
          </Loading>
        </OptionalLazyBoundary>
      </Show>
      <Show when={props.isSummarizing}>
        <SummarizingIndicator />
      </Show>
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
  hasEarlierMessages: boolean
  movingConversationPairId: string | null
  queuedConversationPairId: string | null
  onMoveConversation: (pairId: string) => void
  streamingAssistant: StreamingAssistant | null
  userAvatarSrc: string
  ownerName?: string
  resolveSender: SenderResolver
  actorUID?: string
  kgID?: string
  canModerate?: boolean
  workflowFromChat: boolean
  workflowSuggestions: boolean
  /** Collapse cross-agent replies behind a preview (collapse_cross_agent_messages). */
  awayActionsEnabled?: boolean
  collapseCrossAgentMessages?: boolean
  /** Owning agent id of the currently viewed thread. */
  hostAgentId?: string
  /** Server id of the conversation ("main" for the main chat). */
  sessionId?: string
  /** The one pair whose open workflow suggestion may ask. */
  openSuggestionPairId?: string
  /** id of the latest (most recent) message pair — gates the Edit action. */
  latestMessageId?: string
  retryAvailable: boolean
  onRetryFailed: (message: ChatSocketEvent) => Promise<void | false>
  onDismissFailed: (message: ChatSocketEvent) => Promise<void>
  onJumpToReplyTarget?: (target: {
    pairID: string
    role: MessageReplyRole
  }) => void
}

// ----------------------------------------------------------------------------
// MessageRow - Isolated row component so each message can memoize its own
// derived values. This prevents finalized messages from re-rendering when the
// streaming assistant store updates (e.g. on every streamed token).
// ----------------------------------------------------------------------------

interface MessageRowProps {
  /**
   * The audit dialog's open state, held by the feed (keyed by timeline entry)
   * when given, so regrouping or remounting the row never closes it.
   */
  auditDialogOpen?: boolean
  onAuditDialogOpenChange?: (open: boolean) => void
  inferencePresentation?: FeedInferencePresentation
  message: Memory
  streamingAssistant: StreamingAssistant | null
  userAvatarSrc: string
  ownerName?: string
  resolveSender: SenderResolver
  actorUID?: string
  kgID?: string
  canModerate?: boolean
  workflowFromChat: boolean
  workflowSuggestions: boolean
  /** Collapse cross-agent replies behind a preview (collapse_cross_agent_messages). */
  awayActionsEnabled?: boolean
  collapseCrossAgentMessages?: boolean
  /** Owning agent id of the currently viewed thread. */
  hostAgentId?: string
  /** Server id of the conversation ("main" for the main chat). */
  sessionId?: string
  /** The one pair whose open workflow suggestion may ask. */
  openSuggestionPairId?: string
  /** id of the latest (most recent) message pair — gates the Edit action. */
  latestMessageId?: string
  onJumpToReplyTarget?: (target: {
    pairID: string
    role: MessageReplyRole
  }) => void
}

function resolveReplySpeakerLabel(
  metadata: Record<string, unknown> | null | undefined,
  assistantDisplayName: string,
  actorUID: string | undefined,
  resolveSender: SenderResolver,
  t: ReturnType<typeof useT>,
  isSharedGraph = false
): string | undefined {
  const reply = parseReplyMetadata(metadata)
  if (!reply || !reply.available) return undefined
  if (reply.role === "assistant") return assistantDisplayName
  if (reply.authorUID && actorUID && reply.authorUID === actorUID) {
    return t(msg("You"))
  }
  if (reply.authorUID) {
    return resolveSender(reply.authorUID)?.label || t(msg("Member"))
  }
  return isSharedGraph ? t(msg("Member")) : t(msg("You"))
}

const MessageRow: Component<MessageRowProps> = (props) => {
  const t = useT()
  const { locale } = useAppLocale()
  const assistantDisplayName = useThinkingAgentName()
  const replySpeakerLabel = createMemo(() =>
    resolveReplySpeakerLabel(
      props.message.metadata,
      assistantDisplayName(),
      props.actorUID,
      props.resolveSender,
      t,
      Boolean(props.kgID)
    )
  )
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
  // A command send not yet acknowledged (`sending-*`) has no saved pair to edit.
  const isLatestEditablePair = createMemo(
    () =>
      props.message.id === props.latestMessageId &&
      !isPending() &&
      !props.message.id.startsWith("sending-")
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
  // Ditto resuming after the person decided on a card it was waiting on
  // (DITTO-2468). Origin only: there is no text fallback to forge.
  const approvalOutcome = createMemo(() =>
    approvalOutcomeMarker(
      getMemoryText(props.message).prompt,
      props.message.messageOrigin
    )
  )
  // A new agent's greeting: its prompt is the "Created <name>" event, so the
  // agent appears to speak first. Same own-turn rule for the text fallback.
  const agentWelcome = createMemo(() => {
    const origin = props.message.messageOrigin
    const ownTurn =
      !props.message.authorUID || props.message.authorUID === props.actorUID
    if (origin !== AGENT_WELCOME_ORIGIN && !ownTurn) return null
    return agentWelcomeMarker(getMemoryText(props.message).prompt, origin)
  })
  // Ditto speaking first after time away (DITTO-2887): the pair's input is a
  // fixed marker, the output is Ditto's message. Origin only, no text fallback.
  const awayDigest = createMemo(
    () => props.message.messageOrigin === AWAY_DIGEST_ORIGIN
  )
  const snapshot = createMemo(() => {
    if (
      !awayDigest() ||
      props.kgID ||
      !props.actorUID ||
      !props.awayActionsEnabled ||
      (props.message.authorUID && props.message.authorUID !== props.actorUID)
    )
      return
    return digestSchema.safeParse(props.message.metadata?.awayDigest).data
  })
  const [collapsed, setCollapsed] = createSignal<boolean>()
  const awayCollapsed = () => collapsed() ?? snapshot()?.dismissed ?? false
  // With rows to act on, the list stands in for the written summary: the same
  // turn, sender line and menu. A summary with nothing to act on keeps its
  // text, and so does one from before rows were saved.
  const awayList = createMemo(() => hasAwayRows(snapshot()) && !awayCollapsed())
  const awayNote = () => {
    const at = props.message.timestamp
    const time = awayMoment(at, locale())
    const span = awaySpan(snapshot()?.awaySince ?? "", at)
    if (!span || !time) return time
    const values = { time, count: span.count }
    if (span.unit === "minutes")
      return t(msg("{{time}}, after {{count}} min away"), values)
    if (span.unit === "days")
      return t(msg("{{time}}, after {{count}} days away"), values)
    return span.count === 1
      ? t(msg("{{time}}, after an hour away"), { time })
      : t(msg("{{time}}, after {{count}} hours away"), values)
  }
  const awayActions = () => (
    <OptionalLazyBoundary
      name="AwayActions"
      fallback={(retry) => <CardUnavailable onRetry={retry} />}
    >
      <Loading
        fallback={
          <p class="text-sm text-muted-foreground" role="status">
            {t(msg("Loading…"))}
          </p>
        }
      >
        <Show when={snapshot()}>
          {(value) => (
            <AwayActions
              snapshot={value()}
              owner={props.actorUID!}
              pair={props.message.id}
              onCollapse={(v) => setCollapsed(v)}
            />
          )}
        </Show>
      </Loading>
    </OptionalLazyBoundary>
  )
  const workflowAuthoring = createMemo(() =>
    workflowAuthoringMarker(
      getMemoryText(props.message).prompt,
      props.message.messageOrigin
    )
  )
  // Ditto speaking first from account state (DITTO-2784): the input is a
  // server event drawn as a marker. Origin only, no text fallback; a
  // notification with no marker still never shows a user bubble.
  const workflowQuestion = createMemo(() =>
    workflowQuestionFor(props.message, props)
  )
  const systemNotification = createMemo(() =>
    systemNotificationMarker(
      getMemoryText(props.message).prompt,
      props.message.messageOrigin
    )
  )
  // Server-originated report-back after a background task finishes (DITTO-3155):
  // hide the internal marker so Ditto simply follows up naturally in the thread.
  const backgroundTaskReport = createMemo(
    () => props.message.messageOrigin === BACKGROUND_TASK_ORIGIN
  )
  // A Discord exchange the agent's bot already answered: neither half is
  // something the viewer said, so the whole pair folds into one row. Only the
  // server-owned origin selects it (no text fallback).
  const platformActivity = createMemo(() => {
    if (props.message.messageOrigin !== "chat_platform") return null
    const text = getMemoryText(props.message)
    return chatPlatformActivity({
      messageOrigin: props.message.messageOrigin,
      source: props.message.source,
      sourceContext: props.message.sourceContext,
      prompt: text.prompt,
      response: text.response,
    })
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

  // A superseded Router snapshot shows none of its output (skipOutput),
  // and so none of the activity the feed summarized for it either.
  const traceFeed = () => {
    const feed = props.message.feed
    const presentation = props.inferencePresentation
    if (!feed || !(presentation?.skipOutput || presentation?.superseded))
      return feed
    return {
      ...feed,
      activity: undefined,
      outputStats: { total: feed.outputStats.total, hidden: 0 },
    }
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
      // A feed turn's tool calls are summarized, not sent: judge its work
      // by the names it ran.
      props.message.feed
        ? (props.message.feed.activity?.toolNames ?? []).map((name) => ({
            type: "tool_call" as const,
            content: "",
            toolCall: { id: "", name, args: "" },
          }))
        : props.message.output
    )

  const live = () => (isPending() ? props.streamingAssistant : null)
  const handoff = createPRHandoff(
    props,
    () => live()?.output,
    finalizedOutputParts,
    activePersonalPRThreadId
  )
  // The reply is one ChatMessage from the first frame to the saved pair: the
  // phase (streaming or finished) is a prop, not a different component, so
  // finishing a reply updates it in place instead of swapping it out.
  const showReply = () =>
    !!handoff() ||
    isPending() ||
    (props.message.output?.length ?? 0) > 0 ||
    (props.message.seedMemories?.length ?? 0) > 0 ||
    (props.message.feed?.seedMemoryCount ?? 0) > 0 ||
    (props.message.feed?.outputStats.total ?? 0) > 0
  const respondingAgent = () =>
    live()?.respondingAgent ?? props.message.respondingAgent ?? null
  const mentionChain = () =>
    live()?.mentionChain ?? props.message.mentionChain ?? null
  const isMentionFollowUp = () => !!mentionChain()?.triggeredByAgentName

  const [crossAgentUserExpanded, setCrossAgentUserExpanded] = createSignal<
    boolean | null
  >(null)
  const collapseCrossAgentState = createMemo<
    CrossAgentCollapseState | undefined
  >((previous) =>
    settleCrossAgentCollapse(
      previous,
      shouldCollapseCrossAgentReply(
        props.message,
        {
          pending: isPending(),
          respondingAgent: respondingAgent(),
          mentionChain: mentionChain(),
          output: live()?.output,
        },
        {
          enabled: !!props.collapseCrossAgentMessages,
          hostAgentId: props.hostAgentId,
        }
      ),
      {
        pending: isPending(),
        ready:
          !!props.collapseCrossAgentMessages && !!props.hostAgentId?.trim(),
        userExpanded: crossAgentUserExpanded(),
      }
    )
  )
  const collapseCrossAgentEligible = () =>
    !!collapseCrossAgentState()?.collapsed
  const crossAgentExpanded = () => crossAgentUserExpanded() === true
  const crossAgentPreview = createMemo(() => {
    if (!collapseCrossAgentEligible() || crossAgentExpanded()) return ""
    return crossAgentReplyPreviewText(live()?.output ?? finalizedOutputParts())
  })
  const mentionHopCapNotice = createMemo(() => {
    const chain = mentionChain()
    if (isPending() || !chain?.stoppedByHopCap) return undefined
    return (chain.hop ?? 0) > 0
      ? t(msg("Mention chain paused at hop limit ({{hop}}/{{maxHops}})"), {
          hop: chain.hop ?? 0,
          maxHops: chain.maxHops ?? 3,
        })
      : t(msg("Mention chain paused at hop limit"))
  })

  // DITTO-2089: an exchange an agent sent over MCP, or a memory an agent
  // saved, is machine-to-machine traffic. It rests as a one-line note and the
  // full pair opens in a modal for audit. Server-owned fields only.
  // The presentation is settled against the previous one so a live turn does
  // not flip between note and inline (each flip remounts the pair) and an
  // open audit dialog is never torn down; see settleAgentActivityNoteKind.
  const [localDialogOpen, setLocalDialogOpen] = createSignal(false)
  const noteDialogOpen = () =>
    props.onAuditDialogOpenChange ? !!props.auditDialogOpen : localDialogOpen()
  const setNoteDialogOpen = (open: boolean) => {
    if (props.onAuditDialogOpenChange) props.onAuditDialogOpenChange(open)
    else setLocalDialogOpen(open)
  }
  const noteKind = createMemo<AgentActivityNoteKind | null | undefined>(
    (previous) =>
      settleAgentActivityNoteKind(
        previous,
        agentActivityNoteKind(props.message, {
          pending: isPending(),
          output: live()?.output,
        }),
        { pending: isPending(), dialogOpen: noteDialogOpen() }
      )
  )
  // A Bittensor Discord webhook batch or watch alert.
  const discordEvent = () => discordEventOf(props.message)
  const discordOutcome = createMemo(() =>
    discordEvent()
      ? discordEventOutcome(props.message, {
          pending: isPending(),
          output: live()?.output,
        })
      : "unknown"
  )
  // Android's placeholder for explicit content stands in for the event too.
  const visibleDiscordEvent = () =>
    isNativePlatform() &&
    getPlatformInfo().isAndroid &&
    hasAndroidExplicitContentSafety(props.message.input)
      ? undefined
      : discordEvent()
  const discordNote = () => {
    const event = discordEvent()
    return (
      event && {
        description: discordEventDescription(t, event),
        mentioned: discordEventMentionsAgent(event),
        replied:
          discordOutcome() === "replied" || discordOutcome() === "partial",
      }
    )
  }
  const notePreview = () => {
    const event = visibleDiscordEvent()
    if (event) return discordEventPreview(t, event)
    return discordEvent() ? "" : getMemoryText(props.message).prompt
  }
  const feedAddress = () => {
    const feed = props.message.feed
    return (
      feed && {
        pairId: props.message.id,
        graph: feed.graph,
        session: feed.session,
        revision: feed.revision,
      }
    )
  }
  // The prompt behind a Discord event, for audit. The bounded feed cuts a long
  // one; the rest is read when it is on screen, and kept here so redrawing the
  // prompt does not lose it.
  const [discordPromptTail, setDiscordPromptTail] = createSignal("")
  const discordPromptCut = () => {
    const part = props.message.input?.findLast((item) => item.type === "text")
    const address = feedAddress()
    return part?.truncated && address ? { part, address } : undefined
  }
  const discordPrompt = () => (
    <>
      {getMemoryText(props.message).prompt +
        (discordPromptCut() ? discordPromptTail() : "")}
      <Show when={discordPromptCut()}>
        {(cut) => (
          <FeedTextTail
            address={cut().address}
            part={cut().part}
            side="input"
            onText={setDiscordPromptTail}
          />
        )}
      </Show>
    </>
  )
  const noteLabel = () => {
    const event = discordEvent()
    if (event) return discordEventTitle(t, event)
    if (noteKind() === "saved") {
      if (isDittoNotice(props.message)) return t(msg("Notification from Ditto"))
      return t(msg("Saved to memory by {{agent}}"), {
        agent: agentSaveSourceLabel(props.message, t(msg("an agent"))),
      })
    }
    const peer = props.message.messageContext?.peerMessage
    if (peer) {
      return t(msg("Message from {{name}} via Ditto"), {
        name: peer.sender.name || peer.sender.address,
      })
    }
    // DITTO-2489: an exchange names the connection or recognized client the
    // server recorded as its sender; otherwise the generic label stays.
    const sender = mcpSenderName(props.message.metadata)
    if (sender) return t(msg("Message from {{name}} via MCP"), { name: sender })
    return t(msg("Agent message via MCP"))
  }

  // A conditional written in the JSX makes a new reactive node on every read of
  // the prop, and a reply reads its source about 45 times.
  const settledSource = () => (isPending() ? undefined : props.message.source)

  const assistantMessage = () => (
    <ChatMessage
      outputParts={
        live()?.output ?? handoff()?.panels ?? finalizedOutputParts()
      }
      streamingArgs={live()?.streamingArgs}
      pendingModerationText={live()?.pendingModerationText}
      timestamp={props.message.timestamp}
      isUser={false}
      isLatestReply={isPending() || props.message.id === props.latestMessageId}
      appConnectedLabel={appConnected() ?? undefined}
      isOptimistic={isPending()}
      isStreaming={isLiveStreaming()}
      isLatestMessagePair={isLatestEditablePair()}
      imagePartial={live()?.generatedImagePartial}
      // Ditto tuning the request shows only while the reply starts; a
      // finished reply keeps the details in its ⋯ menu instead.
      autoDecision={live()?.autoDecision}
      source={settledSource()}
      inference={isPending() ? undefined : inferenceContext()}
      feedbackType={isPending() ? undefined : props.message.feedbackType}
      feedbackComment={isPending() ? undefined : props.message.feedbackComment}
      authorUID={isPending() ? undefined : props.message.authorUID}
      actorUID={props.actorUID}
      kgID={props.kgID}
      sessionId={props.sessionId}
      canModerate={props.canModerate}
      genUIEnabled
      saveAsWorkflow={isPending() ? undefined : detailsSaveAsWorkflow()}
      canForwardToAgent
      canReplyToMessage
      feed={isPending() ? undefined : props.message.feed}
      respondingAgent={respondingAgent()}
      mentionChain={mentionChain()}
      answer={
        awayList() ? { note: awayNote(), render: awayActions } : undefined
      }
      afterReply={
        <>
          <Show when={!collapseCrossAgentEligible() && mentionHopCapNotice()}>
            {(notice) => (
              <div
                class="mt-1.5 inline-flex items-center rounded-md bg-muted/60 px-2 py-0.5 text-[11px] text-muted-foreground"
                data-testid="mention-hop-cap-notice"
              >
                {notice()}
              </div>
            )}
          </Show>
          <Show when={!isPending() && workflowSuggestion()}>
            {(offer) => (
              <WorkflowSuggestionChip
                source={offer().source}
                suggestion={offer().suggestion}
              />
            )}
          </Show>
        </>
      }
      menuProps={{
        id: props.message.id,
      }}
    />
  )

  // The prompt is something a person sent, not an event drawn as a marker.
  const showsUserMessage = () =>
    !appConnected() &&
    !approvalOutcome() &&
    !agentWelcome() &&
    !awayDigest() &&
    !workflowAuthoring() &&
    systemNotification() === null &&
    !backgroundTaskReport() &&
    !isMentionFollowUp() &&
    !!props.message.input &&
    props.message.input.length > 0
  // Same limits as Edit: the viewer's own latest message, text only.
  const canRetryStoppedReply = createMemo(
    () =>
      isLatestEditablePair() &&
      !props.message.interrupted &&
      isStoppedReply(props.message) &&
      showsUserMessage() &&
      !isAgentSavedMemory() &&
      (!props.message.authorUID ||
        props.message.authorUID === props.actorUID) &&
      hasResendablePrompt(props.message)
  )

  // User message - always from cache (stable DOM).
  const userMessage = () => (
    <ChatMessage
      inputParts={props.message.input}
      timestamp={props.message.timestamp}
      isUser={true}
      source={props.message.source}
      memoryMetadata={props.message.metadata}
      messageOrigin={props.message.messageOrigin}
      messageContext={props.message.messageContext}
      isAgentSaved={isAgentSavedMemory()}
      inference={inferenceContext()}
      userAvatarSrc={props.userAvatarSrc}
      senderTag={senderTag()}
      authorUID={props.message.authorUID}
      actorUID={props.actorUID}
      kgID={props.kgID}
      sessionId={props.sessionId}
      canModerate={props.canModerate}
      genUIEnabled
      isLatestMessagePair={isLatestEditablePair()}
      canForwardToAgent
      canReplyToMessage
      replySpeakerLabel={replySpeakerLabel()}
      onJumpToReplyTarget={props.onJumpToReplyTarget}
      feed={props.message.feed}
      menuProps={{
        id: props.message.id,
      }}
    />
  )
  // Assistant message: one instance whether streaming or finished.
  const replyMessage = () => (
    <Show when={showReply() && !(snapshot() && awayCollapsed())}>
      <Show when={collapseCrossAgentEligible()} fallback={assistantMessage()}>
        <CrossAgentReplyPreview
          agentName={respondingAgent()?.name || assistantDisplayName()}
          triggeredByAgentName={mentionChain()?.triggeredByAgentName}
          preview={crossAgentPreview()}
          hopCapNotice={mentionHopCapNotice()}
          pairId={props.message.id}
          live={isLiveStreaming()}
          expanded={crossAgentExpanded()}
          onToggle={() =>
            setCrossAgentUserExpanded((current) => !(current === true))
          }
        >
          {assistantMessage}
        </CrossAgentReplyPreview>
      </Show>
    </Show>
  )

  // The pair as it reads in the feed; an agent activity note mounts the same
  // content inside its audit modal instead.
  const pairBody = () => (
    <>
      <Show when={appConnected()}>
        {(marker) => (
          <p class="app-connected-marker" data-app-connected-marker>
            <CheckIcon size={14} aria-hidden="true" />
            <span>{marker()}</span>
          </p>
        )}
      </Show>
      <Show when={approvalOutcome()}>
        {(marker) => (
          <p
            class="app-connected-marker"
            data-approval-outcome-marker={approvalOutcomeTone(marker())}
          >
            {/* A check only for a decision that went ahead: a declined,
                dismissed or failed card must not read as a success. */}
            <Switch fallback={<BotIcon size={14} aria-hidden="true" />}>
              <Match when={approvalOutcomeTone(marker()) === "positive"}>
                <CheckIcon size={14} aria-hidden="true" />
              </Match>
              <Match when={approvalOutcomeTone(marker()) === "negative"}>
                <XIcon size={14} aria-hidden="true" />
              </Match>
            </Switch>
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
      <Show when={awayDigest() && !awayList()}>
        <p class="app-connected-marker" data-away-digest-marker>
          <BotIcon size={14} aria-hidden="true" />
          <span>
            <AwayDigestLabel at={props.message.timestamp} />
          </span>
        </p>
      </Show>
      <Show when={workflowAuthoring()}>
        {(marker) => (
          <p class="app-connected-marker" data-workflow-authoring-marker>
            <WorkflowIcon size={14} aria-hidden="true" />
            <span>{marker()}</span>
          </p>
        )}
      </Show>
      <Show when={workflowQuestion()?.stepRunId} keyed>
        {(_stepRunId) => (
          <OptionalLazyBoundary
            name="WorkflowQuestionCard"
            fallback={(retry) => <CardUnavailable onRetry={retry} />}
          >
            <Loading
              fallback={
                <p class="app-connected-marker">{systemNotification()}</p>
              }
            >
              <WorkflowQuestionCard
                delivery={untrack(() => workflowQuestion()!)}
                timestamp={props.message.timestamp}
              />
            </Loading>
          </OptionalLazyBoundary>
        )}
      </Show>
      <Show when={!workflowQuestion() && systemNotification()}>
        {(marker) => (
          <p class="app-connected-marker" data-system-notification-marker>
            <BotIcon size={14} aria-hidden="true" />
            <span>{marker()}</span>
          </p>
        )}
      </Show>
      <Show
        when={showsUserMessage() && visibleDiscordEvent()}
        fallback={
          <>
            <Show when={showsUserMessage()}>{userMessage()}</Show>
            {replyMessage()}
          </>
        }
      >
        {(event) => (
          <OptionalLazyBoundary
            name="DiscordEventView"
            fallback={(retry) => (
              <>
                <CardUnavailable onRetry={retry} />
                {userMessage()}
                {replyMessage()}
              </>
            )}
          >
            <Loading
              fallback={
                <p class="text-sm text-muted-foreground" role="status">
                  {t(msg("Loading…"))}
                </p>
              }
            >
              <DiscordEventView
                event={event()}
                pair={feedAddress()}
                outcome={discordOutcome()}
                showHeading={!noteKind()}
                prompt={discordPrompt}
                hasResponse={showReply()}
                response={replyMessage}
              />
            </Loading>
          </OptionalLazyBoundary>
        )}
      </Show>
      <Show when={snapshot() && !awayList()}>{awayActions()}</Show>
      <Show when={props.message.interrupted && !isPending()}>
        <InterruptedReplyNotice message={props.message} />
      </Show>
      <Show when={canRetryStoppedReply()}>
        <StoppedReplyRetry message={props.message} />
      </Show>
      <Show
        when={
          isWorkflowAuthoringFailureMarker(workflowAuthoring()) && !isPending()
        }
      >
        <WorkflowAuthoringRetryNotice marker={workflowAuthoring()!} />
      </Show>
    </>
  )

  return (
    <>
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
            pairId={props.message.id}
            feed={isPending() ? undefined : traceFeed()}
          />
        )}
      </Show>
      <Show when={!inferenceContext() && platformActivity()}>
        {(activity) => (
          <ChatPlatformActivityRow
            activity={activity()}
            pairId={props.message.id}
          />
        )}
      </Show>
      <Show when={!inferenceContext() && !platformActivity() && noteKind()}>
        {(kind) => (
          <AgentActivityNote
            kind={kind()}
            label={noteLabel()}
            preview={agentActivityPreview(notePreview())}
            notice={kind() === "saved" && isDittoNotice(props.message)}
            discord={discordNote()}
            pairId={props.message.id}
            live={isLiveStreaming()}
            open={noteDialogOpen()}
            onOpenChange={setNoteDialogOpen}
          >
            {pairBody}
          </AgentActivityNote>
        )}
      </Show>
      <Show when={!inferenceContext() && !platformActivity() && !noteKind()}>
        {pairBody()}
      </Show>
    </>
  )
}

// ----------------------------------------------------------------------------
// TurnRow - The one element a turn renders into, from send to finish
// ----------------------------------------------------------------------------

/** Where a turn is in its life; a field on its row, never a different row. */
export type TurnPhase = "pending" | "streaming" | "final" | "failed"

interface TurnRowProps {
  /** The timeline key: the id the turn was first drawn with. */
  rowKey: string
  memory?: Memory
  failed?: ChatSocketEvent
  streamingAssistant: StreamingAssistant | null
  latestMessageId?: string
  children: JSX.Element
}

/**
 * A turn keeps this element while its id moves from `pending-*` or
 * `remote-<turn>` to the saved pair id, and while it streams, finishes or
 * fails. Rows are found by `data-message-id` (the current id); `data-turn-key`
 * is the identity that does not change.
 */
const TurnRow: Component<TurnRowProps> = (props) => {
  const messageId = () =>
    props.memory?.id ?? props.failed?.messageID ?? props.failed?.id ?? ""
  const isPending = () =>
    !!props.memory &&
    props.streamingAssistant?.pendingMessageId === props.memory.id
  const phase = (): TurnPhase => {
    if (props.failed) return "failed"
    // A command send drawn before its acknowledgement (`sending-*`).
    if (props.memory?.id.startsWith("sending-")) return "pending"
    if (!isPending()) return "final"
    if (props.streamingAssistant?.completed) return "final"
    return (props.streamingAssistant?.output.length ?? 0) > 0
      ? "streaming"
      : "pending"
  }
  // Read by the time-position bar. A feed restored from the persisted cache
  // holds its timestamps as the strings they were saved as, not as Dates.
  const messageTime = () => {
    if (!props.memory) return undefined
    const time = new Date(props.memory.timestamp).getTime()
    return Number.isFinite(time) ? time : undefined
  }
  // A turn far off screen drops its contents and keeps only its words, which
  // the browser's find in page can still match.
  const [parkedText, setParkedText] = createSignal<string>()
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let rowRef!: HTMLDivElement
  // onSettled runs the returned cleanup when the row goes away.
  onSettled(() =>
    skipRowWhenFar(rowRef, (parked) => {
      setParkedText(parked ? readableText(rowRef) : undefined)
      flush()
    })
  )
  return (
    <div
      ref={rowRef}
      class="message-pair"
      data-message-id={messageId()}
      data-turn-key={props.rowKey}
      data-turn-phase={phase()}
      data-message-time={messageTime()}
      data-streaming={
        isPending() && !props.streamingAssistant?.completed ? "true" : undefined
      }
      data-latest-turn={
        props.memory && props.memory.id === props.latestMessageId
          ? ""
          : undefined
      }
    >
      <Show
        when={parkedText() === undefined}
        fallback={<div hidden="until-found">{parkedText()}</div>}
      >
        {props.children}
      </Show>
    </div>
  )
}

const ServerMessages: Component<ServerMessagesProps> = (props) => {
  const t = useT()
  const assistantDisplayName = useThinkingAgentName()
  // With normal column flow, content grows downward (away from scroll origin)
  // No spacer or ResizeObserver needed - scroll position is structurally stable
  //
  // Keep row identity tied to prefixed durable IDs, not Memory/event object
  // references. Background refetches parse fresh objects from both APIs;
  // Solid's <For> keys by item identity, so using those objects here would
  // remount every row and could clamp scrollTop while the timeline is replaced.
  // Grouping and inference belong to the exact snapshot rendered by For.
  // A queued downstream computation could otherwise read a retired timeline
  // during a thread switch and pass a non-iterable value to agentActivityGroups.
  const timeline = createMemo(() => {
    const entries = buildChatTimeline(props.messages, props.failedPrompts, {
      hasEarlierMessages: props.hasEarlierMessages,
      dayDividers: true,
      foldedThreads: props.foldedThreads,
    })
    const inferencePresentation = projectFeedInferenceTurns(
      entries.flatMap((entry) =>
        entry.kind === "memory" ? [entry.message] : []
      )
    )
    // DITTO-2489: runs of agent traffic collapse into one row. The latest turn
    // and a live one never join a run: the scroll controller needs them on screen
    // (agentActivityGroups).
    const activityGroups = agentActivityGroups(entries, {
      isNote: (message) =>
        agentActivityNoteKind(message, { pending: false }) !== null,
      senderOf: (message) => agentActivitySender(message),
      discordSourceOf: (message) => {
        const event = discordEventOf(message)
        return event ? discordGroupSource(event) : null
      },
      isPinned: (message) =>
        message.id === props.latestMessageId ||
        message.id === props.streamingAssistant?.pendingMessageId ||
        message.id.startsWith("pending-") ||
        message.id.startsWith("remote-") ||
        message.id.startsWith("sending-"),
    })
    return entries.map((entry) => ({
      key: entry.key,
      entry,
      position: activityGroups.get(entry.key),
      inference:
        entry.kind === "memory"
          ? inferencePresentation.get(entry.message.id)
          : undefined,
    }))
  })
  // Open groups, by member key: a group stays open while any of its members
  // does, so it survives growing or a page of older rows loading above it.
  const [openMembers, setOpenMembers] = createSignal<ReadonlySet<string>>(
    new Set()
  )
  const groupOpen = (memberKeys: readonly string[]) =>
    memberKeys.some((key) => openMembers().has(key))
  // The one audit dialog open in this feed, by timeline entry. Held here, not
  // in the row, so a background regroup keeps both the row and the dialog.
  const [auditOpenKey, setAuditOpenKey] = createSignal<string | null>(null)
  // An entry that leaves the timeline (deleted, moved, paged away) takes its
  // dialog with it; a stale key would reopen it if the entry came back.
  createEffect(
    () => {
      const key = auditOpenKey()
      return key !== null && !timeline()?.some((entry) => entry.key === key)
    },
    (gone) => {
      if (gone) setAuditOpenKey(null)
    }
  )
  const toggleGroup = (memberKeys: readonly string[]) => {
    const open = groupOpen(memberKeys)
    setOpenMembers((current) => {
      const next = new Set(current)
      for (const key of memberKeys) {
        if (open) next.delete(key)
        else next.add(key)
      }
      return next
    })
  }

  return (
    // The row and its value must have the same lifetime. A separately
    // recomputed key -> entry map could lose the day or message during
    // hydration while its old row was still reading a narrowed Show value.
    // Solid updates the keyed accessor in place for surviving turn IDs.
    <For each={timeline()} keyed={(row) => row.key}>
      {(row) => {
        const entryKey = untrack(row).key
        const entry = () => row()?.entry
        const groupPosition = () => row()?.position
        const groupHeader = () => {
          const position = groupPosition()
          return position?.index === 0 ? position.group : undefined
        }
        const hiddenInGroup = () => {
          const position = groupPosition()
          return agentActivityMemberHidden(
            position,
            !!position && groupOpen(position.group.memberKeys),
            entryKey,
            auditOpenKey()
          )
        }
        const memory = () => {
          const current = entry()
          return current?.kind === "memory" ? current.message : undefined
        }
        const failedMessage = () => {
          const current = entry()
          return current?.kind === "failed" ? current.message : undefined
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
        const entryBody = () => (
          <>
            <Show when={foldedThread()}>
              {(thread) => (
                <FoldedThreadPill
                  thread={thread()}
                  onOpen={(id) => props.onOpenFoldedThread?.(id)}
                />
              )}
            </Show>
            <Show keyed when={dayStart()}>
              {(at) => <ChatDayDivider at={at} />}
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
            <Show when={memory() || failedMessage()}>
              <TurnRow
                rowKey={entryKey}
                memory={memory()}
                failed={failedMessage()}
                streamingAssistant={props.streamingAssistant}
                latestMessageId={props.latestMessageId}
              >
                <Show when={memory()}>
                  {(message) => (
                    <MessageRow
                      message={message()}
                      auditDialogOpen={auditOpenKey() === entryKey}
                      onAuditDialogOpenChange={(open) =>
                        setAuditOpenKey((current) =>
                          open
                            ? entryKey
                            : current === entryKey
                              ? null
                              : current
                        )
                      }
                      inferencePresentation={row()?.inference}
                      streamingAssistant={props.streamingAssistant}
                      userAvatarSrc={props.userAvatarSrc}
                      resolveSender={props.resolveSender}
                      actorUID={props.actorUID}
                      kgID={props.kgID}
                      canModerate={props.canModerate}
                      workflowFromChat={props.workflowFromChat}
                      workflowSuggestions={props.workflowSuggestions}
                      awayActionsEnabled={props.awayActionsEnabled}
                      collapseCrossAgentMessages={
                        props.collapseCrossAgentMessages
                      }
                      hostAgentId={props.hostAgentId}
                      sessionId={props.sessionId}
                      openSuggestionPairId={props.openSuggestionPairId}
                      latestMessageId={props.latestMessageId}
                      onJumpToReplyTarget={props.onJumpToReplyTarget}
                    />
                  )}
                </Show>
                <Show when={failedMessage()}>
                  {(message) => (
                    <FailedChatPrompt
                      message={message()}
                      userAvatarSrc={props.userAvatarSrc}
                      retryAvailable={props.retryAvailable}
                      replySpeakerLabel={resolveReplySpeakerLabel(
                        message().metadata as Record<string, unknown>,
                        assistantDisplayName(),
                        props.actorUID,
                        props.resolveSender,
                        t,
                        Boolean(props.kgID)
                      )}
                      onJumpToReplyTarget={props.onJumpToReplyTarget}
                      onRetry={() => props.onRetryFailed(message())}
                      onDismiss={() => props.onDismissFailed(message())}
                    />
                  )}
                </Show>
              </TurnRow>
            </Show>
          </>
        )
        return (
          <>
            <Show when={groupHeader()}>
              {(group) => (
                <AgentActivityGroupRow
                  group={group()}
                  expanded={groupOpen(group().memberKeys)}
                  onToggle={() => toggleGroup(group().memberKeys)}
                />
              )}
            </Show>
            {/* One wrapper whatever the grouping, so a row joining or
                leaving a run keeps its owner (and any open audit dialog)
                instead of moving to another branch. Outside a run it is
                layout-transparent. */}
            <div
              class={{ "agent-activity-group-members": !!groupPosition() }}
              data-timeline-entry
              data-agent-activity-member={groupPosition() ? "" : undefined}
              style={
                hiddenInGroup()
                  ? { display: "none" }
                  : groupPosition()
                    ? {}
                    : { display: "contents" }
              }
            >
              <Show when={!hiddenInGroup()}>{entryBody()}</Show>
            </div>
          </>
        )
      }}
    </For>
  )
}

/**
 * Who a piece of agent traffic came from, for a group's summary: the named
 * connection or recognized client that saved or sent it, or the peer agent.
 * "" when Ditto cannot name it (the group then counts it without a name).
 */
function agentActivitySender(message: Memory): string {
  const peer = message.messageContext?.peerMessage
  if (peer) return peer.sender.name || peer.sender.address
  if (discordEventOf(message)) return "Discord"
  if (message.messageOrigin === "mcp")
    return mcpSenderName(message.metadata) ?? ""
  if (isDittoNotice(message)) return "Ditto"
  return agentSaveSourceLabel(message, "")
}

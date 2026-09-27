import {
  type Component,
  createEffect,
  createMemo,
  createResource,
  createSignal,
  For,
  type JSX,
  Match,
  on,
  onCleanup,
  onMount,
  Show,
  Suspense,
  Switch,
} from "solid-js"
import { Portal } from "solid-js/web"
import { createHotkey } from "@tanstack/solid-hotkeys"
import { useQuery, useQueryClient } from "@tanstack/solid-query"
import "./ChatFeed.css"
import {
  Briefcase,
  Check,
  ChevronDown,
  ChevronUp,
  FolderOpen,
  ListFilter,
  Loader2,
  Terminal,
} from "lucide-solid"
import type { Memory } from "@/api/memories"
import {
  cancelChatMessageREST,
  CHAT_FAILED_TURN_RETRY_CAPABILITY,
  chatSocketConnected,
  type ChatSocketEvent,
  chatSocketRoutesAvailable,
  listChatMessagesREST,
} from "@/api/chatSocket"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import type { Session } from "@/api/sessions"
import type { HippiusStorageBucket } from "@/api/hippiusStorage"
import { AgentJobsList } from "@/components/agent-tasks/AgentJobsList"
import { ArtifactsWorkspace } from "@/components/ArtifactsModal"
import { useRunningJobCount } from "@/hooks/useAgentJobs"
import {
  CompactionLiveIndicator,
  CompactionMarker,
  CompactionScrollPill,
  CompactionSummaryDialog,
} from "@/components/chat/ThreadCompactionGhost"
import {
  type LiveCompaction,
  useThreadCompactions,
} from "@/hooks/useThreadCompaction"
import type { ThreadCompactionEntry } from "@/api/threadCompaction"
import SettingsSkeleton from "@/components/modals/skeletons/SettingsSkeleton"
import {
  browserOpen,
  mainSurface,
  requestedFilesWorkspaceId,
  returnFromSettings,
  setMainSurface,
} from "@/hooks/useHomeScreen"
import {
  filesSurfaceWorkspaceId,
  setFilesSurfaceWorkspaceId,
} from "@/hooks/useFilesSurfaceSelection"
import { ModalId, useModal } from "@/hooks/useModal"
import { AgentTasksSurface } from "@/components/agent-tasks/AgentTasksSurface"
import MemoriesSurface from "@/components/MemoriesSurface"
import BrowserSurface from "@/components/BrowserSurface"
import ErrorState from "@/components/ui/ErrorState"
import { requestSettings, setSettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { LazyShow } from "@/lib/LazyShow"
import { isAgentSavedMemoryPair } from "@/lib/memory-utils"
import {
  parseInferenceContext,
  projectInferenceTurns,
} from "@/lib/inferenceTrace"
import { hasActiveModalRoot } from "@/lib/modal-accessibility"
import {
  generateStarterPrompts,
  type StarterPrompt,
} from "@/api/starterPrompts"
import { useComposeContext } from "@/contexts/ComposeContext"
import { useChatSocket } from "@/contexts/ChatSocketContext"
import { useLiveMode } from "@/contexts/LiveModeContext"
import {
  useAccessibleKnowledgeGraphs,
  useSelectedKgWritable,
} from "@/hooks/useAccessibleKnowledgeGraphs"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { useCompanies } from "@/hooks/useCompanies"
import { usePersistentAvatarSrc } from "@/hooks/usePersistentAvatarSrc"
import { useUserAvatarSource } from "@/hooks/useUser"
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
import { useHippiusStorage } from "@/hooks/useHippiusStorage"
import {
  expandFrozenMessage,
  messageHeightFreezes,
} from "@/lib/message-height-preservation"
import {
  captureChatScrollState,
  type ChatScrollSnapshot,
  clearChatStreamReaderSnapshot,
  collapseGestureBuffer,
  DEFAULT_CHAT_SCROLL_SELECTOR,
  expandGestureBuffer,
  getChatStreamReaderSnapshot,
  rememberChatStreamReaderSnapshot,
  restoreReaderScrollAfterLayout,
  scrollChatFeedToBottom,
  shouldPreserveChatScroll,
} from "@/lib/chat-scroll"
import {
  activeThreadChatTopicForGraph,
  applyQueueMessageEvent,
  chatHistoryToQueueState,
  chatQueueKey,
  type ChatQueueState,
  MAIN_SESSION_ID,
} from "@/lib/chatSocketBridge"
import { buildChatTimeline } from "@/lib/chatTimeline"
import { retryChatQueueMessage } from "@/lib/chatQueueTransport"
import {
  installScrollResetGuard,
  type ScrollResetGuard,
} from "@/lib/scroll-reset-guard"
import { useReducedMotion } from "@/hooks/useMediaQuery"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"
import { SCROLL_CONSTANTS, UI_CONSTANTS } from "./ChatFeed/constants"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { DITTO_AVATAR } from "@/constants"
import { Card, CardContent } from "@/components/ui/card"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import CustomScrollToBottom from "./CustomScrollToBottom"
import NewChat from "./NewChat"
import ChatMessage from "./chat-message/ChatMessage"
import InferenceTraceTurn from "./chat-message/InferenceTraceTurn"
import FailedChatPrompt from "./chat-message/FailedChatPrompt"
import ConversationSkeleton from "./skeletons/ConversationSkeleton"
import {
  AgentTasksSkeleton,
  FilesSkeleton,
  MemoriesSkeleton,
} from "./skeletons/SurfaceSkeletons"

const hippiusBucketLabel = (bucket: HippiusStorageBucket) =>
  bucket.name?.trim() || bucket.bucket || "Hippius bucket"

// ============================================================================
// ChatFeed - Main Component
// ============================================================================

interface ChatFeedProps {
  sendMessage: JSX.Element
}

type FileSourceFilter = "all" | "generated" | "uploaded"

const fileSourceFilterOptions: Array<{
  id: FileSourceFilter
  label: string
  description: string
}> = [
  {
    id: "all",
    label: msg("All files"),
    description: msg("Show generated and uploaded files."),
  },
  {
    id: "generated",
    label: msg("Generated"),
    description: msg("Show files created by Ditto."),
  },
  {
    id: "uploaded",
    label: msg("Uploaded"),
    description: msg("Show files you added."),
  },
]

const ChatFeed: Component<ChatFeedProps> = (props) => {
  const t = useT()
  const conversationHistory = useConversationHistory()
  const { messages, streamingAssistant, fetchNextPage } = conversationHistory
  const { isLoading: isAuthLoading, user: authUser } = useAuth()
  const queryClient = useQueryClient()
  const chatSocket = useChatSocket()
  const userAvatarSource = useUserAvatarSource()
  const { activeThreadId, sessions } = useThreads()
  // "" for main, else the active graph's kgID. Folded into the scroll-arming
  // keys so switching ?graph= re-pins the feed to newest instead of opening at
  // the top with the previous graph's latch still satisfied.
  const activeGraph = useActiveGraphState()
  const activeKgID = () => activeGraph().kgID
  const activeAgentID = createMemo(() => activeThreadId() ?? MAIN_SESSION_ID)
  // Thread compaction: the history (markers in the timeline where each pass
  // folded the conversation) and the live pass progress (indicator at the
  // bottom of the feed).
  const threadCompaction = useThreadCompactions(activeAgentID)
  // Queue rows are the durable source for failed prompts. Fetch them for every
  // visible thread (not only while a response is streaming), then share the
  // exact cache key the composer/socket reducers already maintain.
  const chatQueueQuery = useQuery(() => ({
    queryKey: chatQueueKey(activeKgID(), activeAgentID()),
    queryFn: () =>
      listChatMessagesREST(activeAgentID(), activeKgID()).then((history) =>
        chatHistoryToQueueState(activeAgentID(), history)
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
  const failedPrompts = createMemo<ChatSocketEvent[]>(() => {
    if (
      chatQueueQuery.isLoading ||
      chatQueueQuery.isPending ||
      chatQueueQuery.status !== "success"
    ) {
      return []
    }
    const state = chatQueueQuery.data
    if (!state || (state.agentID && state.agentID !== activeAgentID()))
      return []
    const uid = authUser()?.uid ?? ""
    return state.items
      .filter(
        (row) =>
          row.status === "failed" && (!row.authorUID || row.authorUID === uid)
      )
      .slice()
      .sort((a, b) => {
        const bySequence = a.sequence - b.sequence
        if (bySequence !== 0) return bySequence
        return (a.createdAt || a.updatedAt).localeCompare(
          b.createdAt || b.updatedAt
        )
      })
  })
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
  const accessibleGraphs = useAccessibleKnowledgeGraphs()
  const companies = useCompanies()
  // Moderation is an explicit company capability, not a synonym for canWrite.
  // The accessible graph identifies its owning company; the company list gives
  // the caller's role in that company. Cached query keys make these shared with
  // the existing sender-attribution reads rather than additional requests.
  const canModerateActiveGraph = createMemo(() => {
    if (
      accessibleGraphs.isLoading ||
      accessibleGraphs.isPending ||
      accessibleGraphs.status !== "success" ||
      companies.isLoading ||
      companies.isPending ||
      companies.status !== "success"
    ) {
      return false
    }
    const graph = (
      (accessibleGraphs.data?.knowledgeGraphs ??
        []) as AccessibleKnowledgeGraph[]
    ).find((candidate) => candidate.kgID === activeKgID())
    if (!graph?.companyID) return false
    const company = (companies.data?.companies ?? []).find(
      (candidate) => candidate.id === graph.companyID
    )
    return company?.role === "owner" || company?.role === "admin"
  })
  const liveMode = useLiveMode()
  // Cache projection avoids registering ChatFeed under app-root Suspense during
  // a profile-query reset, while preserving the auth-photo fallback.
  const userAvatarSrc = usePersistentAvatarSrc(userAvatarSource)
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
    on(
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
  )
  // Clear switching state once THIS thread's data is in the cache (the feed
  // memo recomputes when the observer receives the first real page; the
  // placeholder pass yields no cache entry and keeps the mask up).
  // Scroll-to-bottom is handled by CustomScrollToBottom scrollOnReady.
  createEffect(
    on(
      () => messages(),
      () => {
        if (switchingThread() && conversationHistory.hasCachedFeed()) {
          clearTimeout(switchTimer)
          setSwitchingThread(false)
        }
      }
    )
  )

  // Scroll preservation for "Load more messages" pagination
  const { preserveScrollPosition } = useScrollPreservation({
    containerSelector: ".messages-scroll-view",
    isFetching: conversationHistory.isFetchingNextPage,
  })

  const fetchNextPageWithScrollPreservation = () => {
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
    behavior?: ScrollBehavior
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

      const userMessage = scrollContainer?.querySelector(
        `[data-message-id="${pendingId}"] .items-end`
      ) as HTMLElement | null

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

      const sliverHeight = SCROLL_CONSTANTS.USER_MESSAGE_VISIBLE_SLIVER
      const containerRect = scrollContainer.getBoundingClientRect()
      const userMessageRect = userMessage.getBoundingClientRect()

      const currentBottomFromTop = userMessageRect.bottom - containerRect.top
      const desiredBottomFromTop = sliverHeight
      const scrollNeeded = currentBottomFromTop - desiredBottomFromTop

      if (scrollNeeded > 0) {
        const maxScroll = Math.max(
          0,
          scrollContainer.scrollHeight - scrollContainer.clientHeight
        )
        scrollContainer.scrollTo({
          top: Math.min(scrollContainer.scrollTop + scrollNeeded, maxScroll),
          behavior: resolvedBehavior,
        })
      }
    }

    requestAnimationFrame(run)
  }

  // ChatGPT-style slide-up scroll when new message starts streaming
  createEffect(
    on(
      () => streamingAssistant()?.pendingMessageId,
      (pendingId, prevPendingId) => {
        if (pendingId && !prevPendingId) {
          // Leave the New Chat surface when user sends a message.
          setMainSurface("chat")
          // Keep the caret and viewport steady while the user types/queues a
          // follow-up. The sticky composer is already visible; forcing the new
          // prompt to the top at the same time makes focus appear to jump and
          // fights the textarea's own keyboard visibility adjustment.
          if (!isComposerFocused()) {
            scrollPendingMessageIntoView(
              pendingId,
              pendingId.startsWith("remote-") ? "auto" : undefined
            )
          }
        }
      }
    )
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
  const [feedReadyLatch, setFeedReadyLatch] = createSignal(false)
  const feedScopeKey = () => `${activeKgID()}:${activeThreadId() ?? "main"}`
  // On a scope switch, compute the latch for the NEW scope in one step instead
  // of reset-then-rearm across two effects. Effect order within a flush is not
  // creation order: the rearm effect could run before the reset, leaving the
  // latch false for a cached thread (its message count and loading state are
  // unchanged, so nothing re-ran the rearm) — scrollOnReady never fired and the
  // thread rendered at scrollTop 0 until something else nudged it.
  createEffect(
    on(feedScopeKey, () => setFeedReadyLatch(hasContentRaw() && !isLoading()))
  )
  createEffect(() => {
    if (hasContentRaw() && !isLoading()) {
      setFeedReadyLatch(true)
    }
  })
  const hasContent = () => feedReadyLatch() || hasContentRaw()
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
    () => isNewChatSurface() && !isLoading() && failedPrompts().length === 0
  )
  const showFiles = createMemo(() => mainSurface() === "files")
  const showBrowser = browserOpen
  const showSettings = createMemo(() => mainSurface() === "settings")
  const showAgentTasks = createMemo(() => mainSurface() === "agent-tasks")
  const showMemories = createMemo(() => mainSurface() === "memories")
  const filesInitialWorkspaceId = () => {
    const requestedWorkspaceId = requestedFilesWorkspaceId()
    return requestedWorkspaceId === undefined
      ? activeThreadId()
      : requestedWorkspaceId
  }

  createEffect(
    on(
      () => mainSurface(),
      (surface, previousSurface) => {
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
  )

  // Scroll to bottom when dismissing the New Chat surface.
  createEffect(
    on(showHome, (showing, prev) => {
      if (prev === true && showing === false) {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => scrollChatFeedToBottom())
        })
      }
    })
  )

  // Slide-up scroll when switching threads mid-stream (bottom scroll is handled
  // by the switchingThread effect once the new thread's messages render).
  createEffect(
    on(
      () => activeThreadId(),
      (_id, prevId) => {
        if (_id !== prevId) {
          const pendingId = streamingAssistant()?.pendingMessageId
          if (pendingId) {
            scrollPendingMessageIntoView(pendingId)
          }
        }
      }
    )
  )

  // Scroll the summarizing indicator into view when it first appears
  createEffect(
    on(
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
  )

  // Auto-clear the summarizing indicator when new messages arrive.
  // Track the newest message's ID rather than array length because the
  // conversation query uses a fixed page size — new items push old ones
  // off the page, keeping the count constant and preventing the old
  // length-based check from ever firing.
  createEffect(
    on(
      () => messages()[0]?.id,
      (id, prevId) => {
        if (liveMode.isSummarizing() && prevId !== undefined && id !== prevId) {
          liveMode.clearSummarizing()
        }
      }
    )
  )

  return (
    <div class="chat-feed-container">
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
      <Switch>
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
          <Suspense fallback={<FilesSkeleton />}>
            <FilesSurface
              initialWorkspaceId={filesInitialWorkspaceId()}
              sessions={sessions()}
            />
          </Suspense>
        </Match>

        <Match when={showSettings()}>
          {/* Belt-and-suspenders boundary matching the sibling surfaces:
              LazyShow provides the inner Settings boundary, but nothing else
              stands between SettingsSurface and the app-wide AppSkeleton. */}
          <Suspense fallback={<SettingsSkeleton />}>
            <SettingsSurface />
          </Suspense>
        </Match>

        <Match when={showAgentTasks()}>
          <Suspense fallback={<AgentTasksSkeleton />}>
            <AgentTasksSurface />
          </Suspense>
        </Match>

        <Match when={showMemories()}>
          <Suspense fallback={<MemoriesSkeleton />}>
            <MemoriesSurface />
          </Suspense>
        </Match>

        <Match when={true}>
          <CustomScrollToBottom
            class={cn(
              "messages-container",
              showHome() && "home-surface-active"
            )}
            scrollViewClassName="messages-scroll-view"
            scrollOnReady={feedReadyLatch() && !showHome()}
            resetKey={`${activeKgID()}:${activeThreadId() ?? "main"}`}
            isStreaming={!!streamingAssistant()}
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
            <Suspense fallback={<ConversationSkeleton />}>
              <Switch>
                <Match when={showLoadingSkeleton()}>
                  <ConversationSkeleton />
                </Match>

                <Match when={showHome() && !activeThreadId()}>
                  <NewChat />
                </Match>

                {/* Failed cold load: no rendered messages to fall back on, so
                    surface a retryable error instead of an empty state. Gated
                    on !hasContent() so a failed BACKGROUND refetch never
                    clears an already-rendered message list. */}
                <Match when={conversationHistory.isError() && !hasContent()}>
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

                <Match when={!hasContent() && activeThreadId()}>
                  <ThreadEmptyState />
                </Match>

                <Match when={!hasContent()}>
                  <OnboardingEmptyState />
                </Match>

                <Match when={hasContent()}>
                  {/* With normal column flow: DOM order = visual order (top to bottom) */}
                  {/* 1. LoadMoreButton - first in DOM = visual TOP */}
                  <LoadMoreButton
                    hasNextPage={conversationHistory.hasNextPage()}
                    isLoading={conversationHistory.isLoading()}
                    isFetchingNextPage={conversationHistory.isFetchingNextPage()}
                    fetchNextPage={fetchNextPageWithScrollPreservation}
                  />
                  {/* 2. ServerMessages - messages oldest-first (reversed for display) */}
                  {/* User messages are stable DOM, assistant messages swap between streaming/finalized */}
                  {/* Wrapper provides bottom padding for swipe affordance above sticky SendMessage */}
                  <MessagesList
                    messages={displayMessages()}
                    failedPrompts={failedPrompts()}
                    streamingAssistant={streamingAssistant()}
                    userAvatarSrc={userAvatarSrc()}
                    resolveSender={resolveSenderTag()}
                    actorUID={authUser()?.uid}
                    kgID={activeKgID()}
                    canModerate={canModerateActiveGraph()}
                    isStreaming={!!streamingAssistant()}
                    isSummarizing={liveMode.isSummarizing()}
                    compactions={threadCompaction.entries()}
                    liveCompaction={threadCompaction.live()}
                    retryAvailable={chatSocket.supports(
                      CHAT_FAILED_TURN_RETRY_CAPABILITY
                    )}
                    onRetryFailed={retryFailedPrompt}
                    onDismissFailed={dismissFailedPrompt}
                  />
                </Match>
              </Switch>
            </Suspense>
            {/* 4. SendMessage - keep one stable DOM subtree across home -> feed.
                This boundary is only a containment backstop: SendMessage's own
                query/lazy readers must be guarded so the fallback never appears
                during normal navigation. The stability harness asserts both the
                app shell and the composer textarea stay mounted on Settings
                return, so an activated fallback fails the regression test. */}
            <div
              class={
                showHome()
                  ? "home-compose-shell home-compose-floating"
                  : "chat-compose-boundary sticky bottom-0 z-20 bg-background mt-auto"
              }
            >
              <Suspense
                fallback={
                  <div class="h-[88px] w-full animate-pulse rounded-xl bg-muted/40" />
                }
              >
                {props.sendMessage}
              </Suspense>
            </div>
          </CustomScrollToBottom>
        </Match>
      </Switch>
      <Show when={showBrowser()}>
        <Portal>
          <BrowserSurface />
        </Portal>
      </Show>
    </div>
  )
}

export default ChatFeed

// ============================================================================
// Subcomponents
// ============================================================================

const FilesSurface: Component<{
  initialWorkspaceId: string | null
  sessions: Session[]
}> = (props) => {
  const t = useT()
  const [searchQuery, setSearchQuery] = createSignal("")
  const [sourceFilter, setSourceFilter] = createSignal<FileSourceFilter>("all")
  const [sourceFilterDialogOpen, setSourceFilterDialogOpen] =
    createSignal(false)
  const [selectedHippiusBucketID, setSelectedHippiusBucketID] = createSignal<
    string | null
  >(null)
  const [mobileFilesTab, setMobileFilesTab] = createSignal<
    "files" | "agent-tasks"
  >("files")
  const { count: runningJobCount } = useRunningJobCount(
    () => mobileFilesTab() === "agent-tasks"
  )
  const hippiusStatusQuery = useHippiusStorage()
  const hippiusBuckets = createMemo(() =>
    hippiusStatusQuery.isLoading || hippiusStatusQuery.isPending
      ? []
      : (hippiusStatusQuery.data?.buckets ?? [])
  )
  const selectedHippiusBucket = createMemo(() => {
    const selectedID = selectedHippiusBucketID()
    if (!selectedID) return null
    return hippiusBuckets().find((bucket) => bucket.id === selectedID) ?? null
  })
  onMount(() => setFilesSurfaceWorkspaceId(props.initialWorkspaceId))
  const sourceFilterLabel = () =>
    t(
      fileSourceFilterOptions.find((option) => option.id === sourceFilter())
        ?.label ?? msg("All files")
    )

  // Listen for external tab switch (e.g. from DesktopLayout auto-opening agent tasks)
  createEffect(() => {
    const handler = (e: Event) => {
      const tab = (e as CustomEvent).detail?.tab
      if (tab === "files" || tab === "agent-tasks") {
        setMobileFilesTab(tab)
      }
    }
    window.addEventListener("ditto:set-files-tab", handler)
    onCleanup(() => window.removeEventListener("ditto:set-files-tab", handler))
  })

  const workspaceName = (threadId: string | null) => {
    if (!threadId) return t(msg("All conversations"))
    return (
      props.sessions.find((session) => session.id === threadId)?.title ||
      t(msg("Agent"))
    )
  }
  const selectedWorkspaceName = () => {
    const bucket = selectedHippiusBucket()
    if (bucket) return hippiusBucketLabel(bucket)
    return workspaceName(filesSurfaceWorkspaceId())
  }
  const switchFilesWorkspace = (threadId: string | null) => {
    setSelectedHippiusBucketID(null)
    setFilesSurfaceWorkspaceId(threadId)
  }
  const switchHippiusBucket = (bucketID: string) => {
    setSelectedHippiusBucketID(bucketID)
    setFilesSurfaceWorkspaceId(null)
  }

  createEffect(() => {
    const selectedID = selectedHippiusBucketID()
    if (!selectedID) return
    if (hippiusBuckets().some((bucket) => bucket.id === selectedID)) return
    setSelectedHippiusBucketID(null)
  })

  createEffect(
    on(filesSurfaceWorkspaceId, (workspaceId) => {
      if (workspaceId !== null && selectedHippiusBucketID()) {
        setSelectedHippiusBucketID(null)
      }
    })
  )

  return (
    <section
      class="main-surface-shell"
      aria-label={t(msg("Files"))}
      data-main-surface="files"
    >
      <div class="main-surface-header main-surface-header-files">
        <div class="main-surface-title flex items-center gap-1 min-w-0">
          <button
            type="button"
            class={cn(
              "flex items-center gap-1.5 rounded-md px-2 py-1 text-sm font-semibold transition-colors",
              mobileFilesTab() === "files"
                ? "bg-muted text-foreground"
                : "text-muted-foreground hover:text-foreground"
            )}
            onClick={() => setMobileFilesTab("files")}
          >
            <Briefcase class="h-3.5 w-3.5" />
            <T>Files</T>
          </button>
          <button
            type="button"
            class={cn(
              "flex items-center gap-1.5 rounded-md px-2 py-1 text-sm font-semibold transition-colors",
              mobileFilesTab() === "agent-tasks"
                ? "bg-muted text-foreground"
                : "text-muted-foreground hover:text-foreground"
            )}
            onClick={() => setMobileFilesTab("agent-tasks")}
          >
            <Terminal class="h-3.5 w-3.5" />
            <T>Tasks</T>
            <Show when={runningJobCount() > 0}>
              <span class="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-bold text-white">
                {runningJobCount()}
              </span>
            </Show>
          </button>
          <Show when={mobileFilesTab() === "files"}>
            <Show when={!selectedHippiusBucket()}>
              <button
                type="button"
                class={cn(
                  "ml-1 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border bg-muted/10 text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/35",
                  sourceFilter() !== "all" &&
                    "border-primary/50 text-foreground"
                )}
                aria-label={t(msg("Filter files by source: {{filter}}"), {
                  filter: sourceFilterLabel(),
                })}
                aria-pressed={sourceFilter() !== "all"}
                title={t(msg("Filter files by source"))}
                onClick={() => setSourceFilterDialogOpen(true)}
              >
                <ListFilter class="h-3.5 w-3.5" />
              </button>
            </Show>
            <DropdownMenu>
              <DropdownMenuTrigger
                class={cn(
                  "ml-1 flex h-8 min-w-0 shrink items-center gap-1 overflow-hidden rounded-md border border-border bg-muted/20 px-2",
                  "text-xs font-semibold text-foreground transition-colors hover:bg-muted/45",
                  "focus:outline-none focus:ring-2 focus:ring-primary/35"
                )}
                aria-label={t(msg("Filter files by conversation"))}
                title={selectedWorkspaceName()}
              >
                <FolderOpen class="h-3.5 w-3.5 shrink-0 text-primary" />
                <span class="min-w-0 truncate">{selectedWorkspaceName()}</span>
                <ChevronDown class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              </DropdownMenuTrigger>
              <DropdownMenuContent class="w-60">
                <DropdownMenuItem
                  onClick={() => switchFilesWorkspace(null)}
                  class="flex cursor-pointer items-center justify-between gap-2"
                >
                  <span class="min-w-0 truncate">
                    <T>All conversations</T>
                  </span>
                  <Check
                    class={cn(
                      "h-4 w-4 shrink-0 text-primary",
                      filesSurfaceWorkspaceId() === null &&
                        !selectedHippiusBucket()
                        ? "opacity-100"
                        : "opacity-0"
                    )}
                  />
                </DropdownMenuItem>
                <For each={props.sessions}>
                  {(session) => (
                    <DropdownMenuItem
                      onClick={() => switchFilesWorkspace(session.id)}
                      class="flex cursor-pointer items-center justify-between gap-2"
                    >
                      <span class="min-w-0 truncate">
                        {workspaceName(session.id)}
                      </span>
                      <Check
                        class={cn(
                          "h-4 w-4 shrink-0 text-primary",
                          filesSurfaceWorkspaceId() === session.id
                            ? "opacity-100"
                            : "opacity-0"
                        )}
                      />
                    </DropdownMenuItem>
                  )}
                </For>
                <Show when={hippiusBuckets().length > 0}>
                  <DropdownMenuSeparator />
                  <div class="px-2 py-1 text-[11px] font-semibold text-muted-foreground">
                    <T>Hippius buckets</T>
                  </div>
                  <For each={hippiusBuckets()}>
                    {(bucket) => (
                      <DropdownMenuItem
                        onClick={() => switchHippiusBucket(bucket.id)}
                        class="flex cursor-pointer items-center justify-between gap-2"
                        title={bucket.bucket}
                      >
                        <span class="min-w-0 flex-1 truncate">
                          {hippiusBucketLabel(bucket)}
                        </span>
                        <span class="flex shrink-0 items-center gap-1">
                          <Show when={bucket.default}>
                            <span class="rounded border border-primary/30 px-1.5 py-0.5 text-[10px] text-primary">
                              <T>Default</T>
                            </span>
                          </Show>
                          <Show when={!bucket.enabled}>
                            <span class="rounded border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground">
                              <T>Off</T>
                            </span>
                          </Show>
                          <Check
                            class={cn(
                              "h-4 w-4 shrink-0 text-primary",
                              selectedHippiusBucketID() === bucket.id
                                ? "opacity-100"
                                : "opacity-0"
                            )}
                          />
                        </span>
                      </DropdownMenuItem>
                    )}
                  </For>
                </Show>
              </DropdownMenuContent>
            </DropdownMenu>
          </Show>
        </div>
      </div>
      <div class="main-surface-body">
        <Show
          when={mobileFilesTab() === "files"}
          fallback={
            <div class="native-bottom-reachability-scroll h-full overflow-y-auto">
              <AgentJobsList />
            </div>
          }
        >
          <ArtifactsWorkspace
            context="modal"
            variant="workspace"
            agentId={filesSurfaceWorkspaceId()}
            threadTitle={selectedWorkspaceName()}
            searchQuery={searchQuery()}
            onSearchQueryChange={setSearchQuery}
            sourceFilter={sourceFilter()}
            onSourceFilterChange={setSourceFilter}
            hippiusBucket={selectedHippiusBucket()}
            hideBrowserTitle
            nativeBottomReachability
            browserPaneWidth="w-[420px]"
          />
        </Show>
      </div>
      <Dialog
        open={sourceFilterDialogOpen()}
        onOpenChange={setSourceFilterDialogOpen}
      >
        <DialogContent class="max-w-xs">
          <DialogHeader>
            <DialogTitle>
              <T>Filter files</T>
            </DialogTitle>
            <DialogDescription>
              <T>Choose whether Files shows generated or uploaded items.</T>
            </DialogDescription>
          </DialogHeader>
          <div class="space-y-1">
            <For each={fileSourceFilterOptions}>
              {(option) => (
                <button
                  type="button"
                  class={cn(
                    "flex w-full items-start gap-2 rounded-md border px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    sourceFilter() === option.id
                      ? "border-primary/50 bg-muted/50 text-foreground"
                      : "border-border bg-transparent text-muted-foreground hover:bg-muted/35 hover:text-foreground"
                  )}
                  onClick={() => {
                    setSourceFilter(option.id)
                    setSourceFilterDialogOpen(false)
                  }}
                >
                  <Check
                    class={cn(
                      "mt-0.5 h-4 w-4 shrink-0 text-primary",
                      sourceFilter() === option.id ? "opacity-100" : "opacity-0"
                    )}
                  />
                  <span class="min-w-0">
                    <span class="block text-sm font-medium">
                      {t(option.label)}
                    </span>
                    <span class="mt-0.5 block text-xs text-muted-foreground">
                      {t(option.description)}
                    </span>
                  </span>
                </button>
              )}
            </For>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  )
}

const SettingsSurface: Component = () => {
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
    (event) => {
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
      aria-label={t(msg("Settings"))}
      data-main-surface="settings"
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
            <SettingsSurfaceContent showDesktopSidebar={false} />
          )}
        </LazyShow>
      </div>
    </section>
  )
}

// ----------------------------------------------------------------------------
// OnboardingEmptyState - Shown to new users with no conversation history
// Addresses issue #681: Account creation flow - users bounce on blank screen
// ----------------------------------------------------------------------------

const STARTER_PROMPTS = [
  {
    label: msg("What makes you different?"),
    prompt: msg(
      "What makes you different from other AI assistants? What's special about how you remember things?"
    ),
  },
  {
    label: msg("Help me get organized"),
    prompt: msg(
      "I want to get more organized. Can you help me figure out where to start — work, goals, or something else on my mind?"
    ),
  },
  {
    label: msg("Let's brainstorm something"),
    prompt: msg(
      "I have an idea I want to think through. Can you help me brainstorm and poke holes in it?"
    ),
  },
  {
    label: msg("Be my daily companion"),
    prompt: msg(
      "I want to use you every day. What's the best way to build that habit with you?"
    ),
  },
] as const

const OnboardingEmptyState: Component = () => {
  const t = useT()
  const compose = useComposeContext()

  const handleStarterClick = (label: string, prompt: string) => {
    if (compose.isWaitingForResponse()) return
    track("onboarding_starter_click", { label })
    compose.setMessage(t(prompt))
    compose.handleSubmit()
  }

  const handlePassportImport = () => {
    track("passport", { action: "onboarding_card_click" })
    setSettingsSurfaceTab("import")
    requestSettings()
  }

  return (
    <div class="empty-chat-message flex-1">
      <div class="onboarding-welcome">
        <h2 class="onboarding-title">
          <T>What do you want to work on?</T>
        </h2>
        <p class="onboarding-subtitle">
          <T>I remember what matters to you and get smarter over time.</T>
        </p>
        <p class="onboarding-cta">
          <T>Start the conversation or try a prompt:</T>
        </p>
        <div class="onboarding-starters" role="list">
          <For each={STARTER_PROMPTS}>
            {(item) => (
              <button
                class="onboarding-starter-btn"
                role="listitem"
                onClick={() => handleStarterClick(item.label, item.prompt)}
                type="button"
              >
                {t(item.label)}
              </button>
            )}
          </For>
        </div>
        <button
          class="onboarding-passport-card"
          type="button"
          onClick={handlePassportImport}
        >
          <div class="onboarding-passport-icon" aria-hidden="true">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M6 20V8a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v12" />
              <path d="M6 20a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2" />
              <path d="M18 20a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2" />
              <path d="M10 6V4a2 2 0 0 1 4 0v2" />
              <circle cx="12" cy="13" r="2" />
            </svg>
          </div>
          <div class="onboarding-passport-text">
            <span class="onboarding-passport-eyebrow">
              <T>Already use ChatGPT?</T>
            </span>
            <span class="onboarding-passport-title">
              <T>Bring your memory in</T>
            </span>
            <span class="onboarding-passport-sub">
              <T>
                Drop your ChatGPT export and Ditto will index everything it
                knows about you and make it searchable in your workspace.
              </T>
            </span>
          </div>
        </button>
      </div>
    </div>
  )
}

// ----------------------------------------------------------------------------
// AgentEmptyState - Shown when a new agent has no messages yet.
// Fetches dynamic starter prompts from the backend based on agent context.
// Unlike OnboardingEmptyState, this acknowledges the user's existing memories.
// ----------------------------------------------------------------------------

const ThreadEmptyState: Component = () => {
  const t = useT()
  const compose = useComposeContext()
  const { activeThreadId, sessions } = useThreads()
  const { user } = useAuth()
  const isGraphWritable = useSelectedKgWritable()

  const activeSession = createMemo(() => {
    const threadId = activeThreadId()
    if (!threadId) return null
    return sessions().find((s) => s.id === threadId) ?? null
  })

  const threadTitle = createMemo(
    () => activeSession()?.title || t(msg("New chat"))
  )

  // Fetch dynamic starter prompts from the backend
  const [dynamicPrompts] = createResource(
    () => {
      const uid = user()?.uid
      const session = activeSession()
      if (!uid || !session?.id || !isGraphWritable()) return null
      return { uid, sessionId: session.id }
    },
    async (params) => {
      if (!params) return null
      try {
        return await generateStarterPrompts(params.uid, params.sessionId)
      } catch (err) {
        console.warn("Failed to generate starter prompts:", err)
        return null
      }
    },
    { initialValue: null }
  )

  const handleStarterClick = (label: string, prompt: string) => {
    if (compose.isWaitingForResponse()) return
    track("thread_starter_click", { label })
    compose.setMessage(prompt)
    compose.handleSubmit()
  }

  return (
    <div class="empty-chat-message flex-1">
      <div class="onboarding-welcome">
        <h2 class="onboarding-title">{threadTitle()}</h2>
        <p class="onboarding-subtitle">
          <T>Everything Ditto remembers about you is available here.</T>
        </p>
        <Switch>
          <Match when={dynamicPrompts.loading}>
            <div class="onboarding-starters" role="list">
              <div class="onboarding-starter-btn skeleton-pulse" />
              <div class="onboarding-starter-btn skeleton-pulse" />
              <div class="onboarding-starter-btn skeleton-pulse" />
            </div>
          </Match>
          <Match
            when={
              !dynamicPrompts.loading &&
              dynamicPrompts() &&
              (dynamicPrompts() as StarterPrompt[]).length > 0
            }
          >
            <p class="onboarding-cta">
              <T>Pick up where you left off:</T>
            </p>
            <div class="onboarding-starters" role="list">
              <For each={dynamicPrompts() as StarterPrompt[]}>
                {(item) => (
                  <button
                    class="onboarding-starter-btn"
                    role="listitem"
                    onClick={() => handleStarterClick(item.label, item.prompt)}
                    type="button"
                  >
                    {item.label}
                  </button>
                )}
              </For>
            </div>
          </Match>
          <Match when={!dynamicPrompts.loading}>{null}</Match>
        </Switch>
      </div>
    </div>
  )
}

// ----------------------------------------------------------------------------
// LoadMoreButton - Pagination button at top of message list
// ----------------------------------------------------------------------------

interface LoadMoreButtonProps {
  hasNextPage: boolean
  isLoading: boolean
  isFetchingNextPage: boolean
  fetchNextPage: () => void
}

const LoadMoreButton: Component<LoadMoreButtonProps> = (props) => {
  const t = useT()
  // Scroll preservation is handled by the parent (ChatFeed) via fetchNextPageWithScrollPreservation
  const handleLoadMore = () => {
    if (props.hasNextPage && !props.isLoading && !props.isFetchingNextPage) {
      props.fetchNextPage()
    }
  }

  return (
    <Show when={props.hasNextPage}>
      <div class="flex items-center justify-center py-3">
        <button
          onClick={handleLoadMore}
          disabled={props.isFetchingNextPage}
          class="flex items-center gap-2 px-4 py-2 text-sm font-medium text-muted-foreground hover:text-foreground bg-muted/50 hover:bg-muted rounded-full transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          aria-label={t(msg("Load older messages"))}
        >
          <Show
            when={props.isFetchingNextPage}
            fallback={
              <>
                <ChevronUp class="h-4 w-4" />
                <span>
                  <T>Load older messages</T>
                </span>
              </>
            }
          >
            <Loader2 class="h-4 w-4 animate-spin" />
            <span>
              <T>Loading...</T>
            </span>
          </Show>
        </button>
      </div>
    </Show>
  )
}

// ----------------------------------------------------------------------------
// MessagesList - Wrapper that activates gesture buffer on first stream
// ----------------------------------------------------------------------------

interface MessagesListProps {
  messages: Memory[]
  failedPrompts: ChatSocketEvent[]
  streamingAssistant: StreamingAssistant | null
  userAvatarSrc: string
  resolveSender: SenderResolver
  actorUID?: string
  kgID?: string
  canModerate?: boolean
  isStreaming: boolean
  isSummarizing: boolean
  compactions?: ThreadCompactionEntry[]
  liveCompaction?: LiveCompaction | null
  retryAvailable: boolean
  onRetryFailed: (message: ChatSocketEvent) => Promise<void>
  onDismissFailed: (message: ChatSocketEvent) => Promise<void>
}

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

  const restoreStreamReaderSnapshotAfterLayout = (frames = 2) => {
    if (!userScrollDuringStream) return
    const scrollContainer = getStreamScrollContainer()
    if (!scrollContainer) return
    const snapshot = streamReaderSnapshot ?? getChatStreamReaderSnapshot()
    restoreReaderScrollAfterLayout(snapshot, {
      container: scrollContainer,
      frames,
    })
  }

  const captureStreamReaderSnapshot = () => {
    if (!userScrollDuringStream) return
    const scrollContainer = getStreamScrollContainer()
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

  onMount(() => {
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
      userScrollDuringStream = false
      readerWasAwayBeforeStream = false
      streamReaderSnapshot = null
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

    onCleanup(() => {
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
    })
  })

  // Gesture buffer: extra space below the feed during streaming so users can
  // scroll the latest exchange above the sticky composer. Collapse after stream
  // end; smooth animation when pinned to bottom, instant + anchor preserve when reading history.
  createEffect(
    on(
      () => props.isStreaming,
      (isStreaming, wasStreaming) => {
        if (!containerRef) return

        if (isStreaming) {
          clearStreamGuardResetTimer()
          clearCollapseTimer()
          runCollapseCleanup()
          disposeStreamScrollResetGuard()
          // A reader can already be in older history when a reply begins.
          // Preserve that position before the streaming spacer changes layout;
          // waiting for a new wheel/touch event leaves this case unprotected.
          const scrollContainer = getStreamScrollContainer()
          const initialSnapshot = captureChatScrollState(scrollContainer)
          const wasReadingHistory =
            readerWasAwayBeforeStream &&
            shouldPreserveChatScroll(initialSnapshot)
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
          expandGestureBuffer(containerRef)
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
            collapseCleanup = collapseGestureBuffer(containerRef, {
              instant: prefersReducedMotion() === true,
              preserveSnapshot: streamReaderSnapshot,
              userScrolled: readerMovedDuringStream,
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
  )

  createEffect(
    on(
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
  )

  onCleanup(() => {
    clearCollapseTimer()
    clearStreamGuardResetTimer()
    disposeStreamScrollResetGuard()
    runCollapseCleanup()
  })

  // props.messages is oldest-first (ServerMessages/ChatFeed reverse the
  // newest-first cache for top-to-bottom rendering), so the last entry is the
  // latest pair — the only one Edit is allowed on.
  const latestMessageId = createMemo(
    () => props.messages[props.messages.length - 1]?.id
  )

  return (
    <div ref={containerRef} class="messages-list">
      <ServerMessages
        messages={props.messages}
        compactions={props.compactions ?? []}
        onOpenCompaction={setOpenCompactionKey}
        streamingAssistant={props.streamingAssistant}
        userAvatarSrc={props.userAvatarSrc}
        resolveSender={props.resolveSender}
        actorUID={props.actorUID}
        kgID={props.kgID}
        canModerate={props.canModerate}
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
      <CompactionScrollPill
        entries={props.compactions ?? []}
        list={() => containerRef}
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
        <Card class="py-0 bg-orange-50 dark:bg-orange-950/30 text-card-foreground border-orange-200 dark:border-orange-800 rounded-tl-2xl rounded-tr-2xl rounded-br-2xl rounded-bl-sm">
          <CardContent class="p-3 sm:p-4 relative">
            <div class="flex items-center gap-2 text-sm text-orange-700 dark:text-orange-300">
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
          <Avatar class="h-7 w-7 ring-1 ring-border shadow-sm shadow-paper">
            <AvatarImage
              src={DITTO_AVATAR}
              alt={t(msg("Ditto Avatar"))}
              class="object-cover"
              draggable={false}
            />
            <AvatarFallback aria-hidden="true">AI</AvatarFallback>
          </Avatar>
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
  failedPrompts: ChatSocketEvent[]
  /** Compaction history (newest first); rendered as markers in the timeline. */
  compactions?: ThreadCompactionEntry[]
  onOpenCompaction?: (key: string) => void
  streamingAssistant: StreamingAssistant | null
  userAvatarSrc: string
  resolveSender: SenderResolver
  actorUID?: string
  kgID?: string
  canModerate?: boolean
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
  resolveSender: SenderResolver
  actorUID?: string
  kgID?: string
  canModerate?: boolean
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

  return (
    <div
      class={cn(
        "message-pair",
        heightFreeze()?.overflow &&
          !heightFreeze()?.expanded &&
          "message-pair-height-frozen"
      )}
      data-message-id={props.message.id}
      data-streaming={isPending() ? "true" : undefined}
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
            streaming={isPending()}
            streamingArgs={props.streamingAssistant?.streamingArgs}
          />
        )}
      </Show>
      <Show when={!inferenceContext()}>
        {/* User message - always from cache (stable DOM) */}
        <Show when={props.message.input && props.message.input.length > 0}>
          <ChatMessage
            inputParts={props.message.input}
            timestamp={props.message.timestamp}
            isUser={true}
            source={props.message.source}
            isAgentSaved={isAgentSavedMemory()}
            inference={inferenceContext()}
            userAvatarSrc={props.userAvatarSrc}
            senderTag={senderTag()}
            authorUID={props.message.authorUID}
            actorUID={props.actorUID}
            kgID={props.kgID}
            canModerate={props.canModerate}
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
            imagePartial={props.streamingAssistant!.generatedImagePartial}
            actorUID={props.actorUID}
            kgID={props.kgID}
            canModerate={props.canModerate}
            menuProps={{
              id: props.message.id,
            }}
          />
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
      props.compactions ?? []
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
        return (
          <>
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

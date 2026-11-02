import PendingOnboardingSetups from "@/components/PendingOnboardingSetups"
import { useQuery, useQueryClient } from "@tanstack/solid-query"
import {
  Bot,
  ChevronRight,
  Home,
  LoaderCircle,
  Pencil,
  Plus,
  SquarePen,
} from "@/components/shell/AppIcons"
import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
} from "solid-js"
import { toast } from "@/lib/toast"
import type { ChatAgent } from "@/api/chatAgents"
import {
  type ChatQueueSummaryList,
  chatSocketRoutesAvailable,
  listChatQueueSummariesREST,
} from "@/api/chatSocket"
import type { ChatSidebarCounts } from "@/api/chatSidebar"
import { isSearchCardSession, type Session } from "@/api/sessions"
import AgentActionsMenu from "@/components/agents/AgentActionsMenu"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { AgentIconBadge, agentStreamSubtitle, ThreadItem } from "./ThreadItem"
import {
  type AgentFolder,
  buildAgentSidebarModel,
  type ConnectorFolder,
  folderSessions,
  MAIN_AGENT_ID,
  promoteStableId,
  promoteStablePinnedId,
  reconcileStableOrder,
  reconcileStablePinnedOrder,
} from "./agentFolders"
import { Button } from "@/components/ui/button"
import ErrorState from "@/components/ui/ErrorState"
import { InfiniteListSentinel } from "@/components/ui/InfiniteListSentinel"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useComposeContext } from "@/contexts/ComposeContext"
import { msg, T, useT } from "@/i18n"
import {
  useSelectedKgID,
  useSelectedKgWritable,
} from "@/hooks/useAccessibleKnowledgeGraphs"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { useConversationHistory } from "@/hooks/useConversationHistory"
import { useThreads, useThreadSearch } from "@/hooks/useThreads"
import {
  mainSurface,
  requestMainAgent,
  requestNewChat,
  setMainSurface,
} from "@/hooks/useHomeScreen"
import { ModalId, useModal } from "@/hooks/useModal"
import {
  clearPendingAgentThread,
  startNewAgentThread,
} from "@/hooks/usePendingAgentThread"
import { track } from "@/lib/analytics"
import {
  applyQueueSummary,
  chatQueueKey,
  type ChatQueueState,
  MAIN_SESSION_ID,
} from "@/lib/chatSocketBridge"
import {
  isConnectorFolderOpen,
  loadConnectorFolderPrefs,
  persistConnectorFolderPrefs,
} from "@/lib/connectorFolders"
import { disambiguateConnectorTitles } from "@/lib/connectorThreadTitles"
import { cn } from "@/lib/utils"
import type { JSX } from "@solidjs/web"

interface ThreadSidebarContentProps {
  onClose?: () => void
  /** Client-side filter on agent titles */
  searchFilter?: string
  compact?: boolean
  persistent?: boolean
}

// Folder open/closed prefs + the size-based auto-collapse default live in
// connectorFolders.ts, shared with the V2 sidebar so collapsing Telegram in
// one shell keeps it collapsed in the other.

function promoteFolderContainingSession(
  order: string[],
  folders: readonly AgentFolder[],
  sessionId: string
) {
  const folder = folders.find((candidate) =>
    folderSessions(candidate).some((session) => session.id === sessionId)
  )
  if (!folder) return order
  const byKey = new Map(folders.map((candidate) => [candidate.key, candidate]))
  return promoteStablePinnedId(
    order,
    folder.key,
    (key) => !!byKey.get(key)?.mainThread.pinned
  )
}

function promoteConnectorContainingSession(
  order: string[],
  folders: readonly ConnectorFolder[],
  sessionId: string
) {
  const folder = folders.find((candidate) =>
    candidate.sessions.some((session) => session.id === sessionId)
  )
  return folder ? promoteStableId(order, folder.key) : order
}

function stableSessionOrder(
  previous: string[],
  sessions: readonly Pick<Session, "id" | "pinned">[]
) {
  const byId = new Map(sessions.map((session) => [session.id, session]))
  return reconcileStablePinnedOrder(
    previous,
    sessions.map((session) => session.id),
    (id) => !!byId.get(id)?.pinned
  )
}

function stableFolderOrder(
  previous: string[],
  folders: readonly AgentFolder[]
) {
  const byKey = new Map(folders.map((folder) => [folder.key, folder]))
  return reconcileStablePinnedOrder(
    previous,
    folders.map((folder) => folder.key),
    (key) => !!byKey.get(key)?.mainThread.pinned
  )
}

/** Per-row actions the folder hands to the rows it renders. */
interface RowExtras {
  subtitlePrefix?: string
  onNewThread?: () => void
  newThreadLabel?: string
  /** Trailing controls after the row's Archive button (agent actions menu). */
  actions?: JSX.Element
}

export function ThreadSidebarContent(props: ThreadSidebarContentProps) {
  const t = useT()
  const { user: authUser } = useAuth()
  const {
    activeThreadId,
    setActiveThreadId,
    setEditingSession,
    sessions,
    isPending,
    isLoading,
    isFetching,
    isFetchingNextPage,
    isError,
    refetchThreads,
    hasNextPage,
    fetchNextPage,
    hasPinnedNextPage,
    isFetchingPinnedNextPage,
    fetchNextPinnedPage,
    sidebarAgents,
    sidebarCounts,
    unreadSessions,
    hasUnreadNextPage,
    isFetchingUnreadNextPage,
    fetchNextUnreadPage,
    updateThread,
  } = useThreads()
  const queryClient = useQueryClient()
  const modal = useModal()
  // Hide pin/archive actions when the active graph is read-only (Viewer role or
  // subscribed KG). Reuses the same guarded accessor that drives the chat-footer
  // read-only banner in HomeScreen — defaults to writable while loading.
  const isGraphWritable = useSelectedKgWritable()
  const chatSurfaceIsSelected = createMemo(() => mainSurface() === "chat")

  // The graph the listed agents live in; the move / merge / transfer dialogs
  // scope their requests to it. Resolved from the accessible-graph list only
  // (no redirect query): this sits in the always-mounted shell.
  const selectedKgID = useSelectedKgID()
  const currentKgID = () => selectedKgID() ?? ""
  const activeGraph = useActiveGraphState()
  const queueSummaryQueryKey = () =>
    ["chatQueueSummary", activeGraph().kgID, authUser()?.uid ?? ""] as const

  const queueSummaryQuery = useQuery(() => ({
    queryKey: queueSummaryQueryKey(),
    queryFn: listChatQueueSummariesREST,
    enabled:
      !!authUser()?.uid && activeGraph().ready && chatSocketRoutesAvailable(),
    refetchOnWindowFocus: false,
    retry: false,
    staleTime: 15 * 1000,
  }))

  createEffect(
    () => ({
      key: queueSummaryQueryKey(),
      status: queueSummaryQuery.status,
      revision: queueSummaryQuery.dataUpdatedAt,
    }),
    ({ key, status }) => {
      if (status !== "success") return
      const snapshot = queryClient.getQueryData<ChatQueueSummaryList>(key)
      for (const summary of snapshot?.items ?? []) {
        queryClient.setQueryData<ChatQueueState>(
          chatQueueKey(summary.graphID, summary.agentID),
          (old) => applyQueueSummary(old, summary)
        )
      }
    }
  )

  // Background-stream indicator for the Main Agent (session id "main").
  const mainIndicator = useAgentStreamIndicator(
    () => MAIN_SESSION_ID,
    () => queueSummaryQuery.dataUpdatedAt
  )

  // The backend returns a synthetic "main" session (its queue/stream state);
  // it drives the fixed Main Agent item below, so drop it from the named list to
  // avoid a duplicate row.
  // Search-card sessions live in Cards, so they never appear as agents either.
  const isSidebarSession = (session: Session) =>
    session.id !== MAIN_SESSION_ID && !isSearchCardSession(session)
  const namedSessions = createMemo(() => sessions().filter(isSidebarSession))
  const sidebarUnreadSessions = createMemo(() =>
    unreadSessions().filter(isSidebarSession)
  )

  const searching = () => !!props.searchFilter?.trim()
  const search = useThreadSearch(() => props.searchFilter ?? "")
  const agents = (): ChatAgent[] | undefined =>
    searching() ? search.agents() : sidebarAgents()
  const agentsById = createMemo(
    () => new Map((agents() ?? []).map((agent) => [agent.id, agent]))
  )

  const filteredSessions = createMemo(() =>
    searching() ? search.sessions().filter(isSidebarSession) : namedSessions()
  )

  const canonicalModel = createMemo(() =>
    buildAgentSidebarModel(namedSessions(), agents())
  )

  // Agents → folders. During search, the backend returns search-relevant agents
  // too; passing them through lets standalone agent matches render even when no
  // thread row is in the current page.
  const model = createMemo(() =>
    buildAgentSidebarModel(filteredSessions(), agents())
  )

  const [mainThreadOrder, setMainThreadOrder] = createSignal(
    canonicalModel().mainThreads.map((session) => session.id)
  )
  const [chatFolderOrder, setChatFolderOrder] = createSignal(
    canonicalModel().chatFolders.map((folder) => folder.key)
  )
  const [externalFolderOrder, setExternalFolderOrder] = createSignal(
    canonicalModel().externalFolders.map((folder) => folder.key)
  )
  const [connectorFolderOrder, setConnectorFolderOrder] = createSignal(
    canonicalModel().connectorFolders.map((folder) => folder.key)
  )

  const orderScope = () => `${authUser()?.uid ?? ""}:${currentKgID()}`
  let orderedGraphScope = orderScope()
  createEffect(
    () => ({
      current: canonicalModel(),
      graphScope: orderScope(),
      activeId: activeThreadId(),
    }),
    ({ current, graphScope, activeId }) => {
      const resetOrder = graphScope !== orderedGraphScope
      orderedGraphScope = graphScope
      setMainThreadOrder((previous) =>
        activeId &&
        current.mainThreads.some((session) => session.id === activeId)
          ? promoteStablePinnedId(
              resetOrder
                ? current.mainThreads.map((session) => session.id)
                : stableSessionOrder(previous, current.mainThreads),
              activeId,
              (id) =>
                !!current.mainThreads.find((session) => session.id === id)
                  ?.pinned
            )
          : resetOrder
            ? current.mainThreads.map((session) => session.id)
            : stableSessionOrder(previous, current.mainThreads)
      )
      setChatFolderOrder((previous) =>
        activeId
          ? promoteFolderContainingSession(
              resetOrder
                ? current.chatFolders.map((folder) => folder.key)
                : stableFolderOrder(previous, current.chatFolders),
              current.chatFolders,
              activeId
            )
          : resetOrder
            ? current.chatFolders.map((folder) => folder.key)
            : stableFolderOrder(previous, current.chatFolders)
      )
      setExternalFolderOrder((previous) =>
        activeId
          ? promoteFolderContainingSession(
              resetOrder
                ? current.externalFolders.map((folder) => folder.key)
                : stableFolderOrder(previous, current.externalFolders),
              current.externalFolders,
              activeId
            )
          : resetOrder
            ? current.externalFolders.map((folder) => folder.key)
            : stableFolderOrder(previous, current.externalFolders)
      )
      setConnectorFolderOrder((previous) =>
        activeId
          ? promoteConnectorContainingSession(
              resetOrder
                ? current.connectorFolders.map((folder) => folder.key)
                : reconcileStableOrder(
                    previous,
                    current.connectorFolders.map((folder) => folder.key)
                  ),
              current.connectorFolders,
              activeId
            )
          : resetOrder
            ? current.connectorFolders.map((folder) => folder.key)
            : reconcileStableOrder(
                previous,
                current.connectorFolders.map((folder) => folder.key)
              )
      )
    }
  )

  const mainThreadsById = createMemo(
    () => new Map(model().mainThreads.map((session) => [session.id, session]))
  )
  const chatFoldersByKey = createMemo(
    () => new Map(model().chatFolders.map((folder) => [folder.key, folder]))
  )
  const externalFoldersByKey = createMemo(
    () => new Map(model().externalFolders.map((folder) => [folder.key, folder]))
  )
  const connectorFoldersByKey = createMemo(
    () =>
      new Map(model().connectorFolders.map((folder) => [folder.key, folder]))
  )
  const visibleMainThreadOrder = () =>
    searching() ? model().mainThreads.map((row) => row.id) : mainThreadOrder()
  const visibleChatFolderOrder = () =>
    searching() ? model().chatFolders.map((row) => row.key) : chatFolderOrder()
  const visibleExternalFolderOrder = () =>
    searching()
      ? model().externalFolders.map((row) => row.key)
      : externalFolderOrder()
  const visibleConnectorFolderOrder = () =>
    searching()
      ? model().connectorFolders.map((row) => row.key)
      : connectorFolderOrder()
  const orderedMainThreads = () =>
    visibleMainThreadOrder().flatMap((id) => {
      const session = mainThreadsById().get(id)
      return session ? [session] : []
    })

  const hasAnyRow = () =>
    model().mainThreads.length > 0 ||
    model().chatFolders.length > 0 ||
    model().externalFolders.length > 0 ||
    model().connectorFolders.length > 0

  // Threads inside one connector folder can share a name (a group and a
  // channel both called "Ditto Board") or fall back to the same placeholder
  // (every DM whose contact never resolved). Derived per render, scoped per
  // provider; unique titles come back untouched and the sessions are never
  // mutated.
  const connectorTitles = createMemo(() =>
    disambiguateConnectorTitles(
      model().connectorFolders.flatMap((folder) => folder.sessions)
    )
  )

  // Explicit choices persist; anything absent follows the size-based default.
  const [folderPrefs, setFolderPrefs] = createSignal<Record<string, boolean>>(
    loadConnectorFolderPrefs()
  )
  const isFolderOpen = (key: string, size: number) => {
    // While searching, force every folder open: a match hidden inside a
    // collapsed folder reads as "search is broken".
    if (searching()) return true
    return isConnectorFolderOpen(folderPrefs(), key, size)
  }

  const toggleFolder = (key: string, size: number) => {
    const next = { ...folderPrefs(), [key]: !isFolderOpen(key, size) }
    setFolderPrefs(next)
    persistConnectorFolderPrefs(next)
    track("threads", { action: "toggle_connector_folder", entry: "sidebar" })
  }

  const focusMenuTrigger = () => {
    document
      .querySelector<HTMLElement>("[data-modal-return-focus-default='true']")
      ?.focus()
  }

  const handleNewThread = () => {
    track("threads", { action: "open_create", entry: "sidebar" })
    setEditingSession(null)
    focusMenuTrigger()
    modal.createOpenHandler(ModalId.newThread)()
    if (!props.persistent) props.onClose?.()
  }

  const handleEditMainAgent = () => {
    const session = sessions().find(
      (candidate) => candidate.id === MAIN_SESSION_ID
    )
    if (!session) return
    track("threads", {
      action: "open_edit",
      context: "main",
      entry: "sidebar",
    })
    setEditingSession(session)
    modal.createOpenHandler(ModalId.newThread)()
  }

  // The write icon: open the composer aimed at this agent. No thread exists
  // until the first message is sent (see usePendingAgentThread).
  const handleNewAgentThread = (agentId: string, agentName: string) => {
    track("threads", {
      action: "new_agent_thread",
      context: agentId === MAIN_AGENT_ID ? "main" : "named",
      entry: "sidebar",
    })
    startNewAgentThread({ agentId, agentName })
    setActiveThreadId(null)
    requestNewChat()
    if (!props.persistent) props.onClose?.()
  }

  const promoteSession = (sessionId: string) => {
    const current = model()
    const chatFolder = current.chatFolders.find((folder) =>
      folderSessions(folder).some((session) => session.id === sessionId)
    )
    const externalFolder = current.externalFolders.find((folder) =>
      folderSessions(folder).some((session) => session.id === sessionId)
    )
    const connectorFolder = current.connectorFolders.find((folder) =>
      folder.sessions.some((session) => session.id === sessionId)
    )
    if (chatFolder)
      setChatFolderOrder((ids) =>
        promoteFolderContainingSession(ids, current.chatFolders, sessionId)
      )
    if (externalFolder)
      setExternalFolderOrder((ids) =>
        promoteFolderContainingSession(ids, current.externalFolders, sessionId)
      )
    if (connectorFolder)
      setConnectorFolderOrder((ids) =>
        promoteStableId(ids, connectorFolder.key)
      )
    if (current.mainThreads.some((session) => session.id === sessionId))
      setMainThreadOrder((ids) => {
        const byId = new Map(
          current.mainThreads.map((session) => [session.id, session])
        )
        return promoteStablePinnedId(
          ids,
          sessionId,
          (id) => !!byId.get(id)?.pinned
        )
      })
  }

  const handleSwitch = (sessionId: string | null) => {
    track("threads", {
      action: "switch",
      context: sessionId ? "named" : "main",
      entry: "sidebar",
    })
    clearPendingAgentThread()
    if (sessionId) {
      promoteSession(sessionId)
      setMainSurface("chat")
    } else {
      requestMainAgent()
    }
    setActiveThreadId(sessionId)
    if (!props.persistent) props.onClose?.()
  }

  const handleTogglePinned = async (session: Session) => {
    try {
      await updateThread(session.id, { pinned: !session.pinned })
      track("threads", {
        action: session.pinned ? "unpin" : "pin",
        entry: "sidebar",
      })
      toast.success(
        session.pinned ? t(msg("Agent unpinned")) : t(msg("Agent pinned"))
      )
    } catch {
      toast.error(
        session.pinned
          ? t(msg("Failed to unpin agent"))
          : t(msg("Failed to pin agent"))
      )
    }
  }

  const handleArchive = async (session: Session) => {
    props.onClose?.()
    const wasPinned = session.pinned
    try {
      await updateThread(session.id, { status: "archived", pinned: false })
      if (activeThreadId() === session.id) setActiveThreadId(null)
      track("threads", { action: "archive", entry: "sidebar" })
      toast.success(t(msg("Agent archived")), {
        duration: 8_000,
        action: {
          label: t(msg("Undo")),
          onClick: () => {
            void handleUnarchive(session, wasPinned)
          },
        },
      })
    } catch {
      toast.error(t(msg("Failed to archive agent")))
    }
  }

  const handleUnarchive = async (session: Session, restorePinned: boolean) => {
    try {
      await updateThread(session.id, {
        status: "active",
        pinned: restorePinned,
      })
      track("threads", { action: "archive_undo", entry: "sidebar" })
      toast.success(t(msg("Agent restored")))
    } catch {
      toast.error(t(msg("Failed to restore agent")))
    }
  }

  const newThreadLabel = (agentName: string) =>
    t(msg("New thread in {{agent}}"), { agent: agentName })

  const folderProps = () => ({
    compact: props.compact,
    activeThreadId: activeThreadId(),
    chatSurfaceIsSelected: chatSurfaceIsSelected(),
    readOnly: !isGraphWritable(),
    onSwitch: handleSwitch,
    onTogglePinned: handleTogglePinned,
    onArchive: handleArchive,
  })

  // Merge targets: the API's agents, plus a stand-in for every folder the API
  // did not return, so the menu works before (or without) the agents query.
  const menuAgents = createMemo<ChatAgent[]>(() => {
    const known = new Map(agentsById())
    for (const folder of [...model().chatFolders, ...model().externalFolders]) {
      if (!known.has(folder.agentId)) {
        known.set(folder.agentId, agentFromFolder(folder, currentKgID()))
      }
    }
    return [...known.values()]
  })

  const renderAgentFolders = (
    keys: Accessor<string[]>,
    foldersByKey: Accessor<Map<string, AgentFolder>>
  ) => (
    <For each={keys().filter((key) => foldersByKey().has(key))}>
      {(key) => {
        const folder = () => foldersByKey().get(key)!
        return (
          <AgentFolderSection
            agent={agentsById().get(folder().agentId)}
            agents={menuAgents()}
            currentKgID={currentKgID()}
            folder={folder()}
            open={isFolderOpen(folder().key, folder().threads.length + 1)}
            onToggle={() =>
              toggleFolder(folder().key, folder().threads.length + 1)
            }
            onNewThread={() =>
              handleNewAgentThread(folder().agentId, folder().label)
            }
            newThreadLabel={newThreadLabel(folder().label)}
            queueRevision={() => queueSummaryQuery.dataUpdatedAt}
            {...folderProps()}
          />
        )
      }}
    </For>
  )

  return (
    <div class={cn("flex flex-col h-full", props.compact && "items-center")}>
      {/* Header */}
      <Show when={!props.compact}>
        <div class="flex items-center justify-between px-3 py-2 border-b border-border">
          <span class="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
            <T>Agents</T>
          </span>
          <Show when={isGraphWritable()}>
            <Button
              variant="ghost"
              size="icon"
              class="h-6 w-6"
              onClick={handleNewThread}
              aria-label={t(msg("New agent"))}
              title={t(msg("New agent"))}
            >
              <Plus class="h-4 w-4" />
            </Button>
          </Show>
        </div>
      </Show>
      <Show when={props.compact && isGraphWritable()}>
        <div class="w-full shrink-0 border-b border-border py-1">
          <CompactNewAgentButton
            title={t(msg("New agent"))}
            onNewThread={handleNewThread}
          />
        </div>
      </Show>

      {/* Agent list - scrollable */}
      <div
        data-testid="agent-sidebar-scroll"
        class={cn(
          "flex-1 overflow-y-auto",
          props.compact ? "w-full px-0 py-2" : "w-full py-1"
        )}
      >
        <Show when={!props.compact && !searching()}>
          <PendingOnboardingSetups sidebar />
        </Show>
        {/* Main Agent — hidden when searching */}
        <Show when={!searching()}>
          <MainAgentItem
            compact={props.compact}
            selected={chatSurfaceIsSelected() && activeThreadId() === null}
            streaming={mainIndicator.streaming()}
            queuedCount={mainIndicator.queuedCount()}
            onSwitch={() => handleSwitch(null)}
            onEdit={handleEditMainAgent}
            canEdit={sessions().some(
              (candidate) => candidate.id === MAIN_SESSION_ID
            )}
            onNewThread={
              isGraphWritable()
                ? () =>
                    handleNewAgentThread(MAIN_AGENT_ID, t(msg("Main Agent")))
                : undefined
            }
            newThreadLabel={newThreadLabel(t(msg("Main Agent")))}
          />
        </Show>

        <Show when={!searching() && !props.compact && sidebarCounts()}>
          {(counts) => <SidebarCountsSummary counts={counts()} />}
        </Show>

        <Show
          when={
            !searching() && !props.compact && sidebarUnreadSessions().length > 0
          }
        >
          <UnreadThreadsSection
            sessions={sidebarUnreadSessions()}
            hasNextPage={hasUnreadNextPage()}
            isFetching={isFetchingUnreadNextPage()}
            onLoadMore={() => void fetchNextUnreadPage()}
            queueRevision={() => queueSummaryQuery.dataUpdatedAt}
            {...folderProps()}
          />
        </Show>

        {/* The Main Agent's own threads sit right under it, indented. */}
        <Show when={orderedMainThreads().length > 0}>
          <div
            class={cn(
              !props.compact && "ml-[13px] border-l border-border/40 pl-1"
            )}
          >
            <ThreadList
              sessions={orderedMainThreads()}
              queueRevision={() => queueSummaryQuery.dataUpdatedAt}
              {...folderProps()}
            />
          </div>
        </Show>

        <Show when={!searching()}>
          {/* Separator — only when there are chat agents to separate from
              Main Agent. External agents get their own separator below. */}
          <Show when={!isPending() && model().chatFolders.length > 0}>
            <Show
              when={!props.compact}
              fallback={<div class="h-2" aria-hidden="true" />}
            >
              <div class="mx-3 my-1 border-t border-border/50" />
            </Show>
          </Show>
        </Show>

        {/* Initial load states */}
        <Show when={isPending()}>
          <SidebarLoadingState
            compact={props.compact}
            label={
              isLoading()
                ? t(msg("Loading agents"))
                : t(msg("Preparing agents"))
            }
          />
        </Show>

        {/* Background refresh state */}
        <Show when={isFetching() && !isPending()}>
          <div class="flex items-center gap-1.5 px-3 py-1 text-xs text-muted-foreground">
            <LoaderCircle class="h-3 w-3 animate-spin" />
            <span>
              {isFetchingNextPage() ? (
                <T>Loading more agents...</T>
              ) : (
                <T>Refreshing agents...</T>
              )}
            </span>
          </div>
        </Show>

        {/* Error state — only when the fetch failed and there's nothing to
            show. A failed background refetch keeps rendering the last list. */}
        <Show when={isError() && namedSessions().length === 0}>
          <ErrorState
            title={t(msg("Couldn't load agents"))}
            message={t(
              msg(
                "Something went wrong fetching your agents. Check your connection and try again."
              )
            )}
            onRetry={() => void refetchThreads()}
          />
        </Show>

        {/* Empty state — only after fetch completes with 0 agents */}
        <Show
          when={
            !isPending() &&
            !isFetching() &&
            !isError() &&
            namedSessions().length === 0 &&
            !hasAnyRow()
          }
        >
          <EmptyAgentsState
            compact={props.compact}
            writable={isGraphWritable()}
            onNewThread={handleNewThread}
          />
        </Show>

        {/* No search results */}
        <Show
          when={
            searching() &&
            filteredSessions().length === 0 &&
            (agents()?.length ?? 0) === 0 &&
            namedSessions().length > 0
          }
        >
          <div class="px-4 py-4 text-center">
            <p class="text-sm text-muted-foreground">
              <T>No matching agents</T>
            </p>
          </div>
        </Show>

        {/* Chat agents: one folder each — a plain row until the agent has
            threads of its own, then main thread first and threads nested. */}
        {renderAgentFolders(visibleChatFolderOrder, chatFoldersByKey)}

        {/* External agents — inference endpoints, MCP/CLI keys, agent accounts
            and connected services. They get their own section so users can
            distinguish them from Ditto chats. */}
        <Show
          when={
            model().externalFolders.length > 0 ||
            model().connectorFolders.length > 0
          }
        >
          <div
            class={cn(
              props.compact
                ? "mx-auto my-2 w-7 border-t border-border/50"
                : "mx-3 mt-4 mb-1.5"
            )}
          >
            <Show when={!props.compact}>
              <div class="flex items-center gap-2.5">
                <span class="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
                  <T>Connected agents</T>
                </span>
                <div class="h-px flex-1 bg-border/45" />
              </div>
            </Show>
          </div>
          {renderAgentFolders(visibleExternalFolderOrder, externalFoldersByKey)}
          <For
            each={visibleConnectorFolderOrder().filter((key) =>
              connectorFoldersByKey().has(key)
            )}
          >
            {(key) => {
              const group = () => connectorFoldersByKey().get(key)!
              return (
                <ConnectorFolderSection
                  group={group()}
                  open={isFolderOpen(group().key, group().sessions.length)}
                  displayTitles={connectorTitles()}
                  onToggle={() =>
                    toggleFolder(group().key, group().sessions.length)
                  }
                  queueRevision={() => queueSummaryQuery.dataUpdatedAt}
                  {...folderProps()}
                />
              )
            }}
          </For>
        </Show>
        <Show when={searching()}>
          <InfiniteListSentinel
            hasMore={() => search.hasNextPage()}
            isFetching={() => search.isFetching()}
            fetchNext={() => void search.fetchNextPage()}
            label={t(msg("search results"))}
          />
        </Show>
        <Show when={!searching() && !isPending()}>
          {/* Recent and pinned are separate lanes with separate cursors. Both
              controls stay reachable, but only recent AUTO-loads while it has
              pages: two armed sentinels would both fire on the same scroll to
              the bottom and spend two lanes on one gesture. maxAutoPages={0}
              leaves the pinned button fully working, just never self-arming. */}
          <InfiniteListSentinel
            hasMore={hasNextPage}
            isFetching={isFetchingNextPage}
            fetchNext={() => void fetchNextPage()}
            label={t(msg("chats"))}
          />
          <InfiniteListSentinel
            hasMore={hasPinnedNextPage}
            isFetching={isFetchingPinnedNextPage}
            fetchNext={() => void fetchNextPinnedPage()}
            label={t(msg("pinned chats"))}
            maxAutoPages={hasNextPage() ? 0 : 5}
          />
        </Show>
      </div>
    </div>
  )
}

interface FolderCommonProps {
  compact?: boolean
  activeThreadId: string | null
  chatSurfaceIsSelected: boolean
  readOnly: boolean
  onSwitch: (sessionId: string | null) => void
  onTogglePinned: (session: Session) => void
  onArchive: (session: Session) => void
}

function providerLabel(provider: string) {
  if (!provider) return "Other"
  // "Router" is the product name for the inference gateway. The wire value
  // stays "inference" (rows, cursors and counts all carry it); only the label
  // a person reads changes.
  if (provider === "inference") return "Router"
  return provider
    .split(/[-_]/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ")
}

function SidebarCountsSummary(props: { counts: ChatSidebarCounts }) {
  const providerCounts = () =>
    props.counts.providers.filter(
      (provider) =>
        provider.total > 0 ||
        (provider.unread ?? 0) > 0 ||
        (provider.unreadMessages ?? 0) > 0
    )
  const showAgentsTotal = () => props.counts.agentsTotal !== undefined
  return (
    <section
      class="mx-3 my-2 rounded-md border border-border/70 bg-muted/20 px-3 py-2"
      aria-label="Sidebar counts"
    >
      <div
        class={cn(
          "grid gap-2 text-center",
          showAgentsTotal() ? "grid-cols-4" : "grid-cols-3"
        )}
      >
        <div>
          <div class="text-[10px] font-medium uppercase text-muted-foreground">
            <T>Total</T>
          </div>
          <div class="text-sm font-semibold tabular-nums">
            {props.counts.total}
          </div>
        </div>
        <div>
          <div class="text-[10px] font-medium uppercase text-muted-foreground">
            <T>Pinned</T>
          </div>
          <div class="text-sm font-semibold tabular-nums">
            {props.counts.pinnedTotal}
          </div>
        </div>
        <div>
          <div class="text-[10px] font-medium uppercase text-muted-foreground">
            <T>Unread</T>
          </div>
          <div class="text-sm font-semibold tabular-nums">
            {props.counts.unreadTotal}
          </div>
        </div>
        <Show when={showAgentsTotal()}>
          <div>
            <div class="text-[10px] font-medium uppercase text-muted-foreground">
              <T>Agents</T>
            </div>
            <div class="text-sm font-semibold tabular-nums">
              {props.counts.agentsTotal}
            </div>
          </div>
        </Show>
      </div>
      <Show when={providerCounts().length > 0}>
        <div class="mt-2 flex max-h-16 flex-wrap gap-1 overflow-y-auto">
          <For each={providerCounts()}>
            {(provider) => (
              <span class="inline-flex items-center gap-1 rounded border border-border/60 px-1.5 py-0.5 text-[10px] text-muted-foreground">
                <span>{providerLabel(provider.provider)}</span>
                <span class="font-semibold tabular-nums text-foreground">
                  {provider.total}
                </span>
                <Show
                  when={provider.unread !== undefined && provider.unread > 0}
                >
                  <span class="text-primary">({provider.unread})</span>
                </Show>
              </span>
            )}
          </For>
        </div>
      </Show>
    </section>
  )
}

function UnreadThreadsSection(
  props: FolderCommonProps & {
    sessions: Session[]
    hasNextPage: boolean
    isFetching: boolean
    onLoadMore: () => void
    queueRevision: Accessor<number>
  }
) {
  const t = useT()
  return (
    <section class="mb-2" aria-label="Unread threads">
      <div class="mx-3 mb-1.5 mt-2 flex items-center gap-2">
        <span class="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
          <T>Unread</T>
        </span>
        <div class="h-px flex-1 bg-border/45" />
      </div>
      <ThreadList
        sessions={props.sessions}
        activeThreadId={props.activeThreadId}
        chatSurfaceIsSelected={props.chatSurfaceIsSelected}
        readOnly={props.readOnly}
        queueRevision={props.queueRevision}
        onSwitch={props.onSwitch}
        onTogglePinned={props.onTogglePinned}
        onArchive={props.onArchive}
      />
      <InfiniteListSentinel
        hasMore={() => props.hasNextPage}
        isFetching={() => props.isFetching}
        fetchNext={props.onLoadMore}
        label={t(msg("unread chats"))}
      />
    </section>
  )
}

/** A ChatAgent stand-in built from a sidebar folder (see menuAgent). */
function agentFromFolder(folder: AgentFolder, kgID: string): ChatAgent {
  return {
    id: folder.agentId,
    kind: folder.agentKind,
    name: folder.label,
    mainThreadId: folder.mainThread.id,
    kgId: kgID,
    status: folder.mainThread.status ?? "active",
    pinned: folder.mainThread.pinned ?? false,
    threadCount: folder.threads.length + 1,
    lastActivityAt: null,
    metadata: {},
    connections: [],
  }
}

/**
 * One agent in the sidebar. With no threads of its own it is a single row
 * (exactly the old "agent" row, plus a write icon). Once it has threads, a
 * chevron toggles a nested list: the main thread first, then the others.
 */
function AgentFolderSection(
  props: FolderCommonProps & {
    folder: AgentFolder
    /** The folder's first-class agent, when the agents API supplied one. */
    agent?: ChatAgent
    /** Every live agent of the graph (merge targets). */
    agents: readonly ChatAgent[]
    /** The graph the agents live in ("" = personal main). */
    currentKgID: string
    open: boolean
    onToggle: () => void
    onNewThread: () => void
    newThreadLabel: string
    queueRevision: Accessor<number>
  }
) {
  const t = useT()
  const listId = () => `connector-folder-${props.folder.key}`
  const nested = () => props.folder.threads.length > 0
  const variant = () =>
    props.folder.mainThread.type === "external" ? "external" : "chat"
  const holdsActiveThread = () =>
    props.chatSurfaceIsSelected &&
    folderSessions(props.folder).some((s) => s.id === props.activeThreadId)
  // Move / merge / transfer act on the agent by id. The agents API supplies
  // the full row when it has answered; otherwise (still loading, paginated
  // out, or an older backend) the folder itself is enough to identify the
  // agent, so the menu never depends on a second request having landed.
  const menuAgent = (): ChatAgent =>
    props.agent ?? agentFromFolder(props.folder, props.currentKgID)
  // Created ONCE per folder: `extras()` is re-read by the row's reactive
  // props, and rebuilding the menu component on every refetch re-runs its
  // setup (translations, menu state) inside the shell's Suspense boundary.
  const actions = createMemo(() =>
    props.readOnly ? undefined : (
      <AgentActionsMenu
        agent={menuAgent()}
        agents={props.agents}
        currentKgID={props.currentKgID}
      />
    )
  )
  const extras = (): RowExtras => ({
    onNewThread: props.readOnly ? undefined : props.onNewThread,
    newThreadLabel: props.newThreadLabel,
    actions: actions(),
  })

  return (
    <div class="mb-0.5">
      <div class={cn("flex items-center", !props.compact && "px-1")}>
        <Show when={nested() && !props.compact}>
          <button
            type="button"
            onClick={props.onToggle}
            aria-expanded={props.open ? "true" : "false"}
            aria-controls={listId()}
            aria-label={t(msg("{{agent}} threads"), {
              agent: props.folder.label,
            })}
            class={cn(
              "flex h-7 w-5 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors",
              "hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              holdsActiveThread() && !props.open && "bg-accent/30"
            )}
          >
            <ChevronRight
              class={cn(
                "h-3.5 w-3.5 transition-transform duration-150",
                props.open && "rotate-90"
              )}
            />
            <Show when={!props.open}>
              <span class="sr-only">{props.folder.threads.length + 1}</span>
            </Show>
          </button>
        </Show>
        <div class="min-w-0 flex-1">
          <AgentThreadRow
            session={props.folder.mainThread}
            isActive={
              props.chatSurfaceIsSelected &&
              props.activeThreadId === props.folder.mainThread.id
            }
            variant={variant()}
            compact={props.compact}
            readOnly={props.readOnly}
            extras={extras()}
            queueRevision={props.queueRevision}
            onSwitch={() => props.onSwitch(props.folder.mainThread.id)}
            onTogglePinned={() => props.onTogglePinned(props.folder.mainThread)}
            onArchive={() => props.onArchive(props.folder.mainThread)}
          />
        </div>
      </div>
      <Show when={nested() && props.open}>
        <div
          id={listId()}
          class={cn(
            // Indent + rule so nested threads read as belonging to the agent
            // above them rather than as more top-level agents.
            !props.compact && "ml-[13px] border-l border-border/40 pl-1"
          )}
        >
          <ThreadList
            sessions={props.folder.threads}
            variant={variant()}
            compact={props.compact}
            activeThreadId={props.activeThreadId}
            chatSurfaceIsSelected={props.chatSurfaceIsSelected}
            readOnly={props.readOnly}
            queueRevision={props.queueRevision}
            onSwitch={props.onSwitch}
            onTogglePinned={props.onTogglePinned}
            onArchive={props.onArchive}
          />
        </div>
      </Show>
    </div>
  )
}

/**
 * A collapsible folder holding one connected service's conversations.
 *
 * A single connector can contribute dozens of threads (a Telegram account with
 * 38 chats), so they collapse under one header rather than flooding the sidebar.
 * The header is a real <button> so it is keyboard- and screen-reader-navigable,
 * and it carries aria-expanded/aria-controls describing the list it owns.
 */
function ConnectorFolderSection(
  props: FolderCommonProps & {
    group: ConnectorFolder
    open: boolean
    /** Disambiguated labels by session id; rows without an entry keep their title. */
    displayTitles: Map<string, string>
    onToggle: () => void
    queueRevision: Accessor<number>
  }
) {
  const listId = () => `connector-folder-${props.group.key}`
  const count = () => props.group.sessions.length
  // A collapsed folder still surfaces the active conversation, so switching
  // threads from elsewhere never leaves the sidebar pointing at nothing.
  const holdsActiveThread = () =>
    props.chatSurfaceIsSelected &&
    props.group.sessions.some((s) => s.id === props.activeThreadId)

  return (
    <div class="mb-0.5">
      <button
        type="button"
        onClick={props.onToggle}
        aria-expanded={props.open ? "true" : "false"}
        aria-controls={listId()}
        title={props.compact ? `${props.group.label} (${count()})` : undefined}
        class={cn(
          "flex w-full items-center gap-2 rounded-md text-left transition-colors",
          "hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          props.compact ? "justify-center px-1 py-1.5" : "px-2 py-1.5",
          holdsActiveThread() && !props.open && "bg-accent/30"
        )}
      >
        <Show when={!props.compact}>
          <ChevronRight
            class={cn(
              "h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform duration-150",
              props.open && "rotate-90"
            )}
          />
        </Show>
        <ConnectorLogo
          logoKey={props.group.logoKey}
          size={props.compact ? 18 : 14}
          aria-label={`${props.group.label} logo`}
        />
        <Show when={!props.compact}>
          <span class="flex-1 truncate text-xs font-medium text-foreground/90">
            {props.group.label}
          </span>
          <span class="shrink-0 text-[10px] tabular-nums text-muted-foreground">
            {count()}
          </span>
        </Show>
      </button>
      <Show when={props.open}>
        <div
          id={listId()}
          class={cn(
            !props.compact && "ml-[13px] border-l border-border/40 pl-1"
          )}
        >
          <ThreadList
            sessions={props.group.sessions}
            variant="external"
            displayTitles={props.displayTitles}
            compact={props.compact}
            activeThreadId={props.activeThreadId}
            chatSurfaceIsSelected={props.chatSurfaceIsSelected}
            readOnly={props.readOnly}
            queueRevision={props.queueRevision}
            onSwitch={props.onSwitch}
            onTogglePinned={props.onTogglePinned}
            onArchive={props.onArchive}
          />
        </div>
      </Show>
    </div>
  )
}

function ThreadList(
  props: FolderCommonProps & {
    sessions: Session[]
    variant?: "chat" | "external"
    /** Optional disambiguated labels by session id (connector folders only). */
    displayTitles?: Map<string, string>
    queueRevision: Accessor<number>
  }
) {
  const rowHeight = () => (props.compact ? 44 : 58)
  const [sessionOrder, setSessionOrder] = createSignal(
    props.sessions.map((session) => session.id)
  )
  createEffect(
    () =>
      props.sessions.map((session) => ({
        id: session.id,
        pinned: session.pinned,
      })),
    (sessions) => {
      setSessionOrder((previous) => stableSessionOrder(previous, sessions))
    }
  )
  const sessionsById = createMemo(
    () => new Map(props.sessions.map((session) => [session.id, session]))
  )

  return (
    <div class={cn(!props.compact && "px-1")}>
      <For
        each={sessionOrder().filter((sessionId) =>
          sessionsById().has(sessionId)
        )}
      >
        {(sessionId) => {
          const session = () => sessionsById().get(sessionId)!
          return (
            <div
              style={{
                height: `${rowHeight()}px`,
                "content-visibility": "auto",
                "contain-intrinsic-size": `${rowHeight()}px`,
              }}
            >
              <AgentThreadRow
                session={session()}
                isActive={
                  props.chatSurfaceIsSelected &&
                  props.activeThreadId === sessionId
                }
                variant={
                  props.variant ??
                  (session().type === "external" ? "external" : "chat")
                }
                displayTitle={props.displayTitles?.get(sessionId)}
                compact={props.compact}
                readOnly={props.readOnly}
                queueRevision={props.queueRevision}
                onSwitch={() => {
                  setSessionOrder((ids) =>
                    promoteStablePinnedId(
                      ids,
                      sessionId,
                      (id) => !!sessionsById().get(id)?.pinned
                    )
                  )
                  props.onSwitch(sessionId)
                }}
                onTogglePinned={() => props.onTogglePinned(session())}
                onArchive={() => props.onArchive(session())}
              />
            </div>
          )
        }}
      </For>
    </div>
  )
}

/**
 * Per-agent background-stream state for a sidebar row: is this agent's session
 * currently streaming (locally OR via a background/cross-device stream), and how
 * many follow-ups are queued behind it.
 *
 * The queued count reads the per-agent ["chatQueue", agentID] cache — the same
 * cache the composer's queued-messages panel uses, patched in place by the
 * ChatSocketProvider queue-snapshot bridge. The read is GUARDED (isPending → 0)
 * and the fetch is GATED on `streaming` (#1845): a non-streaming agent can't have
 * a live queue, so its query never hits the network — it only reflects whatever
 * a queue-summary socket frame already wrote to the cache.
 */
function useAgentStreamIndicator(
  agentId: Accessor<string>,
  queueRevision: Accessor<number>
) {
  const { isSessionStreaming } = useConversationHistory()
  const { isThreadWaiting } = useComposeContext()
  const activeGraph = useActiveGraphState()
  const queryClient = useQueryClient()

  const streaming = createMemo(
    () => isSessionStreaming(agentId()) || isThreadWaiting(agentId())
  )

  const queuedCount = createMemo(() => {
    void queueRevision()
    const state = queryClient.getQueryData<ChatQueueState>(
      chatQueueKey(activeGraph().kgID, agentId())
    )
    return state?.queuedCount ?? 0
  })

  return { streaming, queuedCount }
}

/**
 * A named/external agent row wired to its background-stream indicator. Kept as a
 * component (not inlined in the <For>) so each row owns its own reactive scope +
 * gated queue query.
 */
function AgentThreadRow(props: {
  session: Session
  isActive: boolean
  variant?: "chat" | "external"
  displayTitle?: string
  compact?: boolean
  readOnly?: boolean
  queueRevision: Accessor<number>
  extras?: RowExtras
  onSwitch: () => void
  onTogglePinned: () => void
  onArchive: () => void
}) {
  const indicator = useAgentStreamIndicator(
    () => props.session.id,
    props.queueRevision
  )
  return (
    <ThreadItem
      session={props.session}
      isActive={props.isActive}
      variant={props.variant}
      displayTitle={props.displayTitle}
      compact={props.compact}
      readOnly={props.readOnly}
      streaming={indicator.streaming()}
      queuedCount={indicator.queuedCount()}
      subtitlePrefix={props.extras?.subtitlePrefix}
      onNewThread={props.extras?.onNewThread}
      newThreadLabel={props.extras?.newThreadLabel}
      actions={props.extras?.actions}
      onSwitch={props.onSwitch}
      onTogglePinned={props.onTogglePinned}
      onArchive={props.onArchive}
    />
  )
}

function SidebarLoadingState(props: { compact?: boolean; label: string }) {
  return (
    <Show
      when={!props.compact}
      fallback={
        <div
          class="grid auto-rows-[44px] gap-1 px-0 py-1"
          role="status"
          aria-label={props.label}
        >
          <For each={[0, 1, 2, 3]}>
            {() => (
              <div class="flex items-center justify-center">
                <Skeleton class="h-9 w-9 rounded-md" />
              </div>
            )}
          </For>
        </div>
      }
    >
      <div class="space-y-1.5 px-2 py-2" role="status" aria-label={props.label}>
        <div class="px-1 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/80">
          {props.label}
        </div>
        <For each={[0, 1, 2]}>
          {(_, index) => (
            <div class="flex items-center gap-3 rounded-md px-2 py-2">
              <Skeleton class="h-8 w-8 shrink-0 rounded-md" />
              <div class="min-w-0 flex-1 space-y-2">
                <Skeleton
                  class={cn(
                    "h-3 rounded-full",
                    index() === 1 ? "w-3/4" : "w-5/6"
                  )}
                />
                <Skeleton class="h-2.5 w-1/2 rounded-full" />
              </div>
            </div>
          )}
        </For>
      </div>
    </Show>
  )
}

function EmptyAgentsState(props: {
  compact?: boolean
  writable: boolean
  onNewThread: () => void
}) {
  const t = useT()
  return (
    <Show when={!props.compact}>
      <div class="flex flex-col items-center gap-2 px-4 py-6 text-center">
        <Bot class="h-8 w-8 text-muted-foreground/50" />
        <div class="space-y-1">
          <p class="text-sm text-muted-foreground">
            <T>No agents yet</T>
          </p>
          <p class="text-xs text-muted-foreground/70">
            <T>Create an agent to organize conversations by topic</T>
          </p>
        </div>
        <Show when={props.writable}>
          <Button
            variant="outline"
            size="sm"
            class="mt-1 text-construction-green border-construction-green/30 hover:bg-construction-green/10"
            onClick={props.onNewThread}
            title={t(msg("New Agent"))}
          >
            <Plus class="h-3.5 w-3.5 mr-1.5" />
            <T>New Agent</T>
          </Button>
        </Show>
      </div>
    </Show>
  )
}

function CompactNewAgentButton(props: {
  title: string
  onNewThread: () => void
}) {
  const t = useT()
  return (
    <Tooltip placement="right">
      <TooltipTrigger
        type="button"
        onClick={props.onNewThread}
        class={cn(
          "mx-auto flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground transition-colors focus:outline-none focus:ring-2 focus:ring-primary/35",
          "hover:bg-muted hover:text-foreground"
        )}
        aria-label={t(msg("New agent"))}
        title={props.title}
      >
        <Plus class="h-[18px] w-[18px] text-primary/85" />
      </TooltipTrigger>
      <TooltipContent side="right" gapSize={8}>
        {props.title}
      </TooltipContent>
    </Tooltip>
  )
}

function MainAgentItem(props: {
  compact?: boolean
  selected: boolean
  streaming?: boolean
  queuedCount?: number
  onSwitch: () => void
  onEdit: () => void
  canEdit: boolean
  onNewThread?: () => void
  newThreadLabel?: string
}) {
  const t = useT()
  const streamSubtitle = () =>
    agentStreamSubtitle(!!props.streaming, props.queuedCount ?? 0)
  const renderItem = () => (
    <div
      class={cn(
        "group relative flex items-center cursor-pointer transition-colors rounded-md",
        "hover:bg-muted/60",
        props.compact
          ? "mx-auto h-10 w-10 justify-center px-0 py-0"
          : "mx-1 gap-2 px-3 py-2.5",
        props.selected && "bg-muted ring-1 ring-border"
      )}
      onClick={() => {
        props.onSwitch()
      }}
      role="button"
      tabindex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter") props.onSwitch()
      }}
      aria-current={props.selected ? "true" : undefined}
      aria-label={t(msg("Main Agent"))}
    >
      <AgentIconBadge
        streaming={props.streaming}
        queuedCount={props.queuedCount}
        compact={props.compact}
      >
        <Home
          class={cn(
            props.compact ? "h-[18px] w-[18px]" : "h-3.5 w-3.5",
            "text-muted-foreground",
            props.selected && "text-primary"
          )}
        />
      </AgentIconBadge>
      <Show when={!props.compact}>
        <div class="flex-1 min-w-0">
          <div class="flex items-center gap-1.5 min-w-0">
            <span
              class={cn(
                "text-sm",
                props.selected && "font-medium text-foreground"
              )}
            >
              <T>Main Agent</T>
            </span>
            <Show when={(props.queuedCount ?? 0) > 0}>
              <span class="shrink-0 rounded-full bg-primary/15 px-1.5 text-[10px] font-semibold leading-4 text-primary">
                {props.queuedCount}
              </span>
            </Show>
          </div>
          <div
            class={cn(
              "text-xs",
              streamSubtitle() ? "text-primary" : "text-muted-foreground"
            )}
          >
            {streamSubtitle() ?? <T>All conversations</T>}
          </div>
        </div>
        <Show when={props.canEdit}>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            class="h-8 w-8 shrink-0 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
            aria-label={t(msg("Edit agent"))}
            onClick={(event) => {
              event.stopPropagation()
              props.onEdit()
            }}
          >
            <Pencil class="h-3.5 w-3.5" />
          </Button>
        </Show>
        <Show when={props.onNewThread}>
          {(onNewThread) => (
            <Button
              variant="ghost"
              size="icon"
              class="h-6 w-6 shrink-0 text-muted-foreground hover:text-foreground md:pointer-events-none md:opacity-0 md:group-hover:pointer-events-auto md:group-hover:opacity-100 md:group-focus-within:pointer-events-auto md:group-focus-within:opacity-100"
              onClick={(e) => {
                e.stopPropagation()
                onNewThread()()
              }}
              aria-label={props.newThreadLabel ?? t(msg("New thread"))}
              title={props.newThreadLabel ?? t(msg("New thread"))}
            >
              <SquarePen class="h-3 w-3" />
            </Button>
          )}
        </Show>
      </Show>
    </div>
  )

  return (
    <Show when={props.compact} fallback={renderItem()}>
      <Tooltip placement="right">
        <TooltipTrigger asChild class="block h-10 w-full">
          {renderItem()}
        </TooltipTrigger>
        <TooltipContent side="right" gapSize={8}>
          <T>Main Agent</T>
        </TooltipContent>
      </Tooltip>
    </Show>
  )
}

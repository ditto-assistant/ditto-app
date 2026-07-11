import { useQuery } from "@tanstack/solid-query"
import { Bot, Home, LoaderCircle, Plus } from "lucide-solid"
import {
  type Accessor,
  createMemo,
  createSignal,
  For,
  onCleanup,
  onMount,
  Show,
} from "solid-js"
import { toast } from "sonner-solid"
import {
  chatSocketRoutesAvailable,
  listChatMessagesREST,
} from "@/api/chatSocket"
import type { Session } from "@/api/sessions"
import { AgentIconBadge, agentStreamSubtitle, ThreadItem } from "./ThreadItem"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useComposeContext } from "@/contexts/ComposeContext"
import { useSelectedKgWritable } from "@/hooks/useAccessibleKnowledgeGraphs"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { useConversationHistory } from "@/hooks/useConversationHistory"
import { useThreads } from "@/hooks/useThreads"
import {
  mainSurface,
  requestMainAgent,
  setMainSurface,
} from "@/hooks/useHomeScreen"
import { ModalId, useModal } from "@/hooks/useModal"
import { track } from "@/lib/analytics"
import {
  chatHistoryToQueueState,
  chatQueueKey,
  MAIN_SESSION_ID,
} from "@/lib/chatSocketBridge"
import { cn } from "@/lib/utils"

interface ThreadSidebarContentProps {
  onClose?: () => void
  /** Client-side filter on agent titles */
  searchFilter?: string
  compact?: boolean
  persistent?: boolean
}

export function ThreadSidebarContent(props: ThreadSidebarContentProps) {
  const {
    activeThreadId,
    setActiveThreadId,
    setEditingSession,
    sessions,
    isPending,
    isLoading,
    isFetching,
    isFetchingNextPage,
    updateThread,
  } = useThreads()
  const modal = useModal()
  // Hide pin/archive actions when the active graph is read-only (Viewer role or
  // subscribed KG). Reuses the same guarded accessor that drives the chat-footer
  // read-only banner in HomeScreen — defaults to writable while loading.
  const isGraphWritable = useSelectedKgWritable()
  const chatSurfaceIsSelected = createMemo(() => mainSurface() === "chat")
  // Scroll metrics that drive the windowed VirtualizedThreadList below.
  const [listScrollTop, setListScrollTop] = createSignal(0)
  const [listViewportHeight, setListViewportHeight] = createSignal(0)
  let listScrollContainer: HTMLDivElement | undefined

  // Background-stream indicator for the Main Agent (session id "main").
  const mainIndicator = useAgentStreamIndicator(() => MAIN_SESSION_ID)

  // The backend now returns a synthetic "main" session (its queue/stream state);
  // it drives the fixed Main Agent item below, so drop it from the named list to
  // avoid a duplicate row.
  const namedSessions = createMemo(() =>
    sessions().filter((s) => s.id !== MAIN_SESSION_ID)
  )

  const filteredSessions = createMemo(() => {
    const filter = props.searchFilter?.toLowerCase().trim()
    if (!filter) return namedSessions()
    return namedSessions().filter((s) => s.title.toLowerCase().includes(filter))
  })

  // Split the (already filtered + sorted) list into chat vs external so we can
  // render external agents in their own section at the bottom of the sidebar.
  const chatSessions = createMemo(() =>
    filteredSessions().filter((s) => s.type !== "external")
  )
  const externalSessions = createMemo(() =>
    filteredSessions().filter((s) => s.type === "external")
  )

  const syncScrollMetrics = () => {
    const el = listScrollContainer
    if (!el) return
    setListScrollTop(el.scrollTop)
    setListViewportHeight(el.clientHeight)
  }

  onMount(() => {
    syncScrollMetrics()
    const el = listScrollContainer
    if (!el) return
    el.addEventListener("scroll", syncScrollMetrics, { passive: true })
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(syncScrollMetrics)
    observer?.observe(el)
    window.addEventListener("resize", syncScrollMetrics)
    onCleanup(() => {
      el.removeEventListener("scroll", syncScrollMetrics)
      observer?.disconnect()
      window.removeEventListener("resize", syncScrollMetrics)
    })
  })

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

  const handleSwitch = (sessionId: string | null) => {
    track("threads", {
      action: "switch",
      context: sessionId ? "named" : "main",
      entry: "sidebar",
    })
    if (sessionId) {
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
      toast.success(session.pinned ? "Agent unpinned" : "Agent pinned")
    } catch {
      toast.error(
        session.pinned ? "Failed to unpin agent" : "Failed to pin agent"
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
      toast.success("Agent archived", {
        duration: 8_000,
        action: {
          label: "Undo",
          onClick: () => {
            void handleUnarchive(session, wasPinned)
          },
        },
      })
    } catch {
      toast.error("Failed to archive agent")
    }
  }

  const handleUnarchive = async (session: Session, restorePinned: boolean) => {
    try {
      await updateThread(session.id, {
        status: "active",
        pinned: restorePinned,
      })
      track("threads", { action: "archive_undo", entry: "sidebar" })
      toast.success("Agent restored")
    } catch {
      toast.error("Failed to restore agent")
    }
  }

  return (
    <div class={cn("flex flex-col h-full", props.compact && "items-center")}>
      {/* Header */}
      <Show when={!props.compact}>
        <div class="flex items-center justify-between px-3 py-2 border-b border-border">
          <span class="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
            Agents
          </span>
          <Button
            variant="ghost"
            size="icon"
            class="h-6 w-6"
            onClick={handleNewThread}
            aria-label="New agent"
            title="New agent"
          >
            <Plus class="h-4 w-4" />
          </Button>
        </div>
      </Show>
      <Show when={props.compact}>
        <div class="w-full shrink-0 border-b border-border py-1">
          <CompactNewAgentButton
            title="New agent"
            onNewThread={handleNewThread}
          />
        </div>
      </Show>

      {/* Agent list - scrollable */}
      <div
        ref={(el) => {
          listScrollContainer = el
        }}
        class={cn(
          "flex-1 overflow-y-auto",
          props.compact ? "w-full px-0 py-2" : "w-full py-1"
        )}
      >
        {/* Main Agent — hidden when searching */}
        <Show when={!props.searchFilter?.trim()}>
          <MainAgentItem
            compact={props.compact}
            selected={chatSurfaceIsSelected() && activeThreadId() === null}
            streaming={mainIndicator.streaming()}
            queuedCount={mainIndicator.queuedCount()}
            onSwitch={() => handleSwitch(null)}
          />

          {/* Separator — only when there are chat agents to separate from
              Main Agent. External agents get their own separator below. */}
          <Show when={!isPending() && chatSessions().length > 0}>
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
            label={isLoading() ? "Loading agents" : "Preparing agents"}
          />
        </Show>

        {/* Background refresh state */}
        <Show when={isFetching() && !isPending()}>
          <div class="flex items-center gap-1.5 px-3 py-1 text-xs text-muted-foreground">
            <LoaderCircle class="h-3 w-3 animate-spin" />
            <span>
              {isFetchingNextPage()
                ? "Loading more agents..."
                : "Refreshing agents..."}
            </span>
          </div>
        </Show>

        {/* Empty state — only after fetch completes with 0 agents */}
        <Show
          when={!isPending() && !isFetching() && namedSessions().length === 0}
        >
          <EmptyAgentsState
            compact={props.compact}
            onNewThread={handleNewThread}
          />
        </Show>

        {/* No search results */}
        <Show
          when={
            props.searchFilter?.trim() &&
            filteredSessions().length === 0 &&
            namedSessions().length > 0
          }
        >
          <div class="px-4 py-4 text-center">
            <p class="text-sm text-muted-foreground">No matching agents</p>
          </div>
        </Show>

        {/* Named agents (type=chat) */}
        <VirtualizedThreadList
          sessions={chatSessions()}
          compact={props.compact}
          scrollTop={listScrollTop}
          viewportHeight={listViewportHeight}
          activeThreadId={activeThreadId()}
          chatSurfaceIsSelected={chatSurfaceIsSelected()}
          readOnly={!isGraphWritable()}
          onSwitch={handleSwitch}
          onTogglePinned={handleTogglePinned}
          onArchive={handleArchive}
        />

        {/* External agents (type=external) — MCP-saved conversation sources.
            The backend derives titles from the external source (e.g. "claude.ai",
            "cursor"), so these get their own section so users can distinguish
            them from real Ditto chats. */}
        <Show when={externalSessions().length > 0}>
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
                  External
                </span>
                <div class="h-px flex-1 bg-border/45" />
              </div>
            </Show>
          </div>
          <VirtualizedThreadList
            sessions={externalSessions()}
            variant="external"
            compact={props.compact}
            scrollTop={listScrollTop}
            viewportHeight={listViewportHeight}
            activeThreadId={activeThreadId()}
            chatSurfaceIsSelected={chatSurfaceIsSelected()}
            readOnly={!isGraphWritable()}
            onSwitch={handleSwitch}
            onTogglePinned={handleTogglePinned}
            onArchive={handleArchive}
          />
        </Show>
      </div>
    </div>
  )
}

function VirtualizedThreadList(props: {
  sessions: Session[]
  variant?: "chat" | "external"
  compact?: boolean
  scrollTop: Accessor<number>
  viewportHeight: Accessor<number>
  activeThreadId: string | null
  chatSurfaceIsSelected: boolean
  readOnly: boolean
  onSwitch: (sessionId: string | null) => void
  onTogglePinned: (session: Session) => void
  onArchive: (session: Session) => void
}) {
  let listRef: HTMLDivElement | undefined
  const rowHeight = () => (props.compact ? 44 : 58)
  const overscanRows = 8

  const visibleRange = createMemo(() => {
    const count = props.sessions.length
    if (count === 0) return { start: 0, end: 0 }
    const listTop = listRef?.offsetTop ?? 0
    const row = rowHeight()
    const viewportTop = Math.max(0, props.scrollTop() - listTop)
    const viewportBottom = props.scrollTop() - listTop + props.viewportHeight()
    const start = Math.max(0, Math.floor(viewportTop / row) - overscanRows)
    const end = Math.min(count, Math.ceil(viewportBottom / row) + overscanRows)
    return { start, end }
  })

  const visibleSessions = createMemo(() => {
    const range = visibleRange()
    return props.sessions.slice(range.start, range.end)
  })

  return (
    <div
      ref={(el) => {
        listRef = el
      }}
      class={cn("relative", !props.compact && "px-1")}
      style={{ height: `${props.sessions.length * rowHeight()}px` }}
    >
      <For each={visibleSessions()}>
        {(session, index) => {
          const absoluteIndex = () => visibleRange().start + index()
          return (
            <div
              class="absolute left-0 right-0"
              style={{
                top: `${absoluteIndex() * rowHeight()}px`,
                height: `${rowHeight()}px`,
              }}
            >
              <AgentThreadRow
                session={session}
                isActive={
                  props.chatSurfaceIsSelected &&
                  props.activeThreadId === session.id
                }
                variant={props.variant}
                compact={props.compact}
                readOnly={props.readOnly}
                onSwitch={() => props.onSwitch(session.id)}
                onTogglePinned={() => props.onTogglePinned(session)}
                onArchive={() => props.onArchive(session)}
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
function useAgentStreamIndicator(agentId: Accessor<string>) {
  const { isSessionStreaming } = useConversationHistory()
  const { isThreadWaiting } = useComposeContext()
  const { user: authUser } = useAuth()
  const activeKgID = useActiveGraphKgID()

  const streaming = createMemo(
    () => isSessionStreaming(agentId()) || isThreadWaiting(agentId())
  )

  const queueQuery = useQuery(() => ({
    queryKey: chatQueueKey(agentId(), activeKgID()),
    queryFn: () =>
      listChatMessagesREST(agentId(), activeKgID()).then((history) =>
        chatHistoryToQueueState(agentId(), history)
      ),
    enabled: !!authUser()?.uid && chatSocketRoutesAvailable() && streaming(),
    refetchOnWindowFocus: false,
    retry: false,
  }))

  const queuedCount = createMemo(() =>
    queueQuery.isPending ? 0 : (queueQuery.data?.queuedCount ?? 0)
  )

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
  compact?: boolean
  readOnly?: boolean
  onSwitch: () => void
  onTogglePinned: () => void
  onArchive: () => void
}) {
  const indicator = useAgentStreamIndicator(() => props.session.id)
  return (
    <ThreadItem
      session={props.session}
      isActive={props.isActive}
      variant={props.variant}
      compact={props.compact}
      readOnly={props.readOnly}
      streaming={indicator.streaming()}
      queuedCount={indicator.queuedCount()}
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
  onNewThread: () => void
}) {
  return (
    <Show when={!props.compact}>
      <div class="flex flex-col items-center gap-2 px-4 py-6 text-center">
        <Bot class="h-8 w-8 text-muted-foreground/50" />
        <div class="space-y-1">
          <p class="text-sm text-muted-foreground">No agents yet</p>
          <p class="text-xs text-muted-foreground/70">
            Create an agent to organize conversations by topic
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          class="mt-1 text-construction-green border-construction-green/30 hover:bg-construction-green/10"
          onClick={props.onNewThread}
          title="New Agent"
        >
          <Plus class="h-3.5 w-3.5 mr-1.5" />
          New Agent
        </Button>
      </div>
    </Show>
  )
}

function CompactNewAgentButton(props: {
  title: string
  onNewThread: () => void
}) {
  return (
    <Tooltip placement="right">
      <TooltipTrigger
        type="button"
        onClick={props.onNewThread}
        class={cn(
          "mx-auto flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground transition-colors focus:outline-none focus:ring-2 focus:ring-primary/35",
          "hover:bg-muted hover:text-foreground"
        )}
        aria-label="New agent"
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
}) {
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
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter") props.onSwitch()
      }}
      aria-current={props.selected ? "true" : undefined}
      aria-label="Main Agent"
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
              Main Agent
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
            {streamSubtitle() ?? "All conversations"}
          </div>
        </div>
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
          Main Agent
        </TooltipContent>
      </Tooltip>
    </Show>
  )
}

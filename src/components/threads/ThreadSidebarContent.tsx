import { useQuery } from "@tanstack/solid-query"
import { Bot, Home, LoaderCircle, Plus } from "lucide-solid"
import { createMemo, For, Show } from "solid-js"
import { toast } from "sonner-solid"
import {
  AgentChatQueueSummary,
  listAgentChatQueueSummaries,
} from "@/api/agentChat"
import { Session } from "@/api/sessions"
import { ThreadItem } from "./ThreadItem"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useThreads } from "@/hooks/useThreads"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import {
  mainSurface,
  requestMainAgent,
  setMainSurface,
} from "@/hooks/useHomeScreen"
import { ModalId, useModal } from "@/hooks/useModal"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"

interface ThreadSidebarContentProps {
  onClose?: () => void
  /** Client-side filter on agent titles */
  searchFilter?: string
  compact?: boolean
  persistent?: boolean
}

const activeQueueTotal = (summary: AgentChatQueueSummary | undefined) =>
  summary
    ? summary.queuedCount +
      summary.runningCount +
      summary.waitingCount +
      summary.pendingPermissionCount
    : 0

const sessionQueueKey = (session: Session) => session.agentID || session.id

function sortSessionsByActiveQueue(
  sessions: Session[],
  summaries: Map<string, AgentChatQueueSummary>
) {
  return sessions
    .map((session, index) => ({ session, index }))
    .sort((left, right) => {
      const leftSummary = summaries.get(sessionQueueKey(left.session))
      const rightSummary = summaries.get(sessionQueueKey(right.session))
      const leftTotal = activeQueueTotal(leftSummary)
      const rightTotal = activeQueueTotal(rightSummary)
      if (leftTotal > 0 || rightTotal > 0) {
        if (leftTotal === 0) return 1
        if (rightTotal === 0) return -1
        const activityOrder = (
          rightSummary?.lastActivityAt ?? ""
        ).localeCompare(leftSummary?.lastActivityAt ?? "")
        if (activityOrder !== 0) return activityOrder
      }
      return left.index - right.index
    })
    .map((item) => item.session)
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
    deleteThread,
  } = useThreads()
  const { showConfirmationDialog } = useConfirmationDialog()
  const modal = useModal()
  const chatSurfaceIsSelected = createMemo(() => mainSurface() === "chat")
  const navigationLocked = () => false
  const newAgentTitle = () => "New agent"
  const isSwitchDisabled = (_sessionId: string | null) => false
  const agentQueueSummariesQuery = useQuery(() => ({
    queryKey: ["agent-chat-queue-summary"],
    queryFn: () => listAgentChatQueueSummaries(),
    staleTime: 5000,
    refetchInterval: 5000,
  }))

  const filteredSessions = createMemo(() => {
    const filter = props.searchFilter?.toLowerCase().trim()
    if (!filter) return sessions()
    return sessions().filter((s) => s.title.toLowerCase().includes(filter))
  })

  const agentQueueSummariesByAgent = createMemo(() => {
    const byAgent = new Map<string, AgentChatQueueSummary>()
    for (const item of agentQueueSummariesQuery.data?.items ?? []) {
      const existing = byAgent.get(item.agentID)
      if (!existing) {
        byAgent.set(item.agentID, item)
        continue
      }
      byAgent.set(item.agentID, {
        ...existing,
        queuedCount: existing.queuedCount + item.queuedCount,
        runningCount: existing.runningCount + item.runningCount,
        waitingCount: existing.waitingCount + item.waitingCount,
        pendingPermissionCount:
          existing.pendingPermissionCount + item.pendingPermissionCount,
        lastActivityAt:
          existing.lastActivityAt.localeCompare(item.lastActivityAt) >= 0
            ? existing.lastActivityAt
            : item.lastActivityAt,
      })
    }
    return byAgent
  })
  // Split the (already filtered + sorted) list into chat vs external so we can
  // render external agents in their own section at the bottom of the sidebar.
  const chatSessions = createMemo(() =>
    sortSessionsByActiveQueue(
      filteredSessions().filter((s) => s.type !== "external"),
      agentQueueSummariesByAgent()
    )
  )
  const externalSessions = createMemo(() =>
    sortSessionsByActiveQueue(
      filteredSessions().filter((s) => s.type === "external"),
      agentQueueSummariesByAgent()
    )
  )
  const agentQueueSummaryForSession = (session: Session) =>
    agentQueueSummariesByAgent().get(session.agentID || session.id)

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
    if (isSwitchDisabled(sessionId)) return
    track("threads", {
      action: "switch",
      context: sessionId ? "named" : "main",
      entry: "sidebar",
    })
    const session = sessionId
      ? sessions().find((item) => item.id === sessionId)
      : undefined
    if (sessionId) {
      setMainSurface("chat")
    } else {
      requestMainAgent()
    }
    setActiveThreadId(sessionId, {
      agentId: session?.agentID || sessionId,
    })
    if (!props.persistent) props.onClose?.()
  }

  const handleEdit = (session: Session) => {
    if (isSwitchDisabled(session.id)) return
    track("threads", { action: "open_edit", entry: "sidebar" })
    setEditingSession(session)
    focusMenuTrigger()
    modal.createOpenHandler(ModalId.newThread)()
  }

  const handleDelete = (session: Session) => {
    if (isSwitchDisabled(session.id)) return
    props.onClose?.()
    showConfirmationDialog({
      title: "Delete Agent",
      content: `Delete "${session.title || "Untitled Agent"}"? This cannot be undone.`,
      confirmLabel: "Delete",
      cancelLabel: "Cancel",
      variant: "destructive",
      onConfirm: async () => {
        try {
          await deleteThread(session.id)
          track("threads", { action: "delete", entry: "sidebar" })
          toast.success("Agent deleted")
        } catch {
          toast.error("Failed to delete agent")
        }
      },
    })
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
            disabled={navigationLocked()}
            aria-label="New agent"
            title={newAgentTitle()}
          >
            <Plus class="h-4 w-4" />
          </Button>
        </div>
      </Show>
      <Show when={props.compact}>
        <div class="w-full shrink-0 border-b border-border py-1">
          <CompactNewAgentButton
            disabled={navigationLocked()}
            title={newAgentTitle()}
            onNewThread={handleNewThread}
          />
        </div>
      </Show>

      {/* Agent list - scrollable */}
      <div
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
            disabled={isSwitchDisabled(null)}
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
            <span>Refreshing agents...</span>
          </div>
        </Show>

        {/* Empty state — only after fetch completes with 0 agents */}
        <Show when={!isPending() && !isFetching() && sessions().length === 0}>
          <EmptyAgentsState
            compact={props.compact}
            disabled={navigationLocked()}
            onNewThread={handleNewThread}
          />
        </Show>

        {/* No search results */}
        <Show
          when={
            props.searchFilter?.trim() &&
            filteredSessions().length === 0 &&
            sessions().length > 0
          }
        >
          <div class="px-4 py-4 text-center">
            <p class="text-sm text-muted-foreground">No matching agents</p>
          </div>
        </Show>

        {/* Named agents (type=chat) */}
        <div
          class={cn(
            props.compact ? "grid auto-rows-[44px]" : "space-y-0.5 px-1"
          )}
        >
          <For each={chatSessions()}>
            {(session) => (
              <ThreadItem
                session={session}
                isActive={
                  chatSurfaceIsSelected() && activeThreadId() === session.id
                }
                compact={props.compact}
                disabled={isSwitchDisabled(session.id)}
                queueSummary={agentQueueSummaryForSession(session)}
                onSwitch={() => handleSwitch(session.id)}
                onEdit={() => handleEdit(session)}
                onDelete={() => handleDelete(session)}
              />
            )}
          </For>
        </div>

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
          <div
            class={cn(
              props.compact ? "grid auto-rows-[44px]" : "space-y-0.5 px-1"
            )}
          >
            <For each={externalSessions()}>
              {(session) => (
                <ThreadItem
                  session={session}
                  isActive={
                    chatSurfaceIsSelected() && activeThreadId() === session.id
                  }
                  variant="external"
                  compact={props.compact}
                  disabled={isSwitchDisabled(session.id)}
                  onSwitch={() => handleSwitch(session.id)}
                  onEdit={() => handleEdit(session)}
                  onDelete={() => handleDelete(session)}
                />
              )}
            </For>
          </div>
        </Show>
      </div>
    </div>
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
  disabled: boolean
  onNewThread: () => void
}) {
  const newAgentTitle = () =>
    props.disabled ? "Wait for the current response to finish" : "New Agent"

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
          disabled={props.disabled}
          title={newAgentTitle()}
        >
          <Plus class="h-3.5 w-3.5 mr-1.5" />
          New Agent
        </Button>
      </div>
    </Show>
  )
}

function CompactNewAgentButton(props: {
  disabled: boolean
  title: string
  onNewThread: () => void
}) {
  return (
    <Tooltip placement="right">
      <TooltipTrigger
        type="button"
        onClick={props.onNewThread}
        disabled={props.disabled}
        class={cn(
          "mx-auto flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground transition-colors focus:outline-none focus:ring-2 focus:ring-primary/35",
          props.disabled
            ? "cursor-not-allowed opacity-45 grayscale"
            : "hover:bg-muted hover:text-foreground"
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
  disabled: boolean
  onSwitch: () => void
}) {
  const renderItem = () => (
    <div
      class={cn(
        "group relative flex items-center cursor-pointer transition-colors rounded-md",
        "hover:bg-muted/60",
        props.compact
          ? "mx-auto h-10 w-10 justify-center px-0 py-0"
          : "mx-1 gap-2 px-3 py-2.5",
        props.selected && "bg-muted ring-1 ring-border",
        props.disabled &&
          "cursor-not-allowed opacity-45 grayscale hover:bg-transparent"
      )}
      onClick={() => {
        if (props.disabled) return
        props.onSwitch()
      }}
      role="button"
      tabIndex={props.disabled ? -1 : 0}
      onKeyDown={(e) => {
        if (props.disabled) return
        if (e.key === "Enter") props.onSwitch()
      }}
      aria-current={props.selected ? "true" : undefined}
      aria-disabled={props.disabled ? "true" : undefined}
      aria-label="Main Agent"
    >
      <Home
        class={cn(
          props.compact ? "h-[18px] w-[18px]" : "h-3.5 w-3.5",
          "flex-shrink-0 text-muted-foreground",
          props.selected && "text-primary"
        )}
      />
      <Show when={!props.compact}>
        <div class="flex-1 min-w-0">
          <div
            class={cn(
              "text-sm",
              props.selected && "font-medium text-foreground"
            )}
          >
            Main Agent
          </div>
          <div class="text-xs text-muted-foreground">All conversations</div>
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

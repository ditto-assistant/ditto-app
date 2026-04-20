import { Home, LoaderCircle, MessageSquarePlus, Plus } from "lucide-solid"
import { createMemo, For, Show } from "solid-js"
import { toast } from "sonner-solid"
import { Session } from "@/api/sessions"
import { ThreadItem } from "./ThreadItem"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useThreads } from "@/hooks/useThreads"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { ModalId, useModal } from "@/hooks/useModal"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"

interface ThreadSidebarContentProps {
  onClose?: () => void
  /** Client-side filter on thread titles */
  searchFilter?: string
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

  const filteredSessions = createMemo(() => {
    const filter = props.searchFilter?.toLowerCase().trim()
    if (!filter) return sessions()
    return sessions().filter((s) => s.title.toLowerCase().includes(filter))
  })

  // Split the (already filtered + sorted) list into chat vs external so we can
  // render external threads in their own section at the bottom of the sidebar.
  const chatSessions = createMemo(() =>
    filteredSessions().filter((s) => s.type !== "external")
  )
  const externalSessions = createMemo(() =>
    filteredSessions().filter((s) => s.type === "external")
  )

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
    props.onClose?.()
  }

  const handleSwitch = (sessionId: string | null) => {
    track("threads", {
      action: "switch",
      context: sessionId ? "named" : "main",
      entry: "sidebar",
    })
    setActiveThreadId(sessionId)
    props.onClose?.()
  }

  const handleEdit = (session: Session) => {
    track("threads", { action: "open_edit", entry: "sidebar" })
    setEditingSession(session)
    focusMenuTrigger()
    modal.createOpenHandler(ModalId.newThread)()
  }

  const handleDelete = (session: Session) => {
    props.onClose?.()
    showConfirmationDialog({
      title: "Delete Thread",
      content: `Delete "${session.title || "Untitled Thread"}"? This cannot be undone.`,
      confirmLabel: "Delete",
      cancelLabel: "Cancel",
      variant: "destructive",
      onConfirm: async () => {
        try {
          await deleteThread(session.id)
          track("threads", { action: "delete", entry: "sidebar" })
          toast.success("Thread deleted")
        } catch {
          toast.error("Failed to delete thread")
        }
      },
    })
  }

  return (
    <div class="flex flex-col h-full">
      {/* Header */}
      <div class="flex items-center justify-between px-3 py-2 border-b border-border">
        <span class="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
          Threads
        </span>
        <Button
          variant="ghost"
          size="icon"
          class="h-6 w-6"
          onClick={handleNewThread}
          aria-label="New thread"
        >
          <Plus class="h-4 w-4" />
        </Button>
      </div>

      {/* Thread List - scrollable */}
      <div class="flex-1 overflow-y-auto py-1">
        {/* Main Thread — hidden when searching */}
        <Show when={!props.searchFilter?.trim()}>
          <div
            class={cn(
              "group relative flex items-center gap-2 px-3 py-2.5 cursor-pointer transition-colors rounded-md mx-1",
              "hover:bg-muted/60",
              activeThreadId() === null &&
                "bg-muted border-l-2 border-primary pl-[10px]"
            )}
            onClick={() => handleSwitch(null)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => e.key === "Enter" && handleSwitch(null)}
            aria-current={activeThreadId() === null ? "true" : undefined}
          >
            <Home
              class={cn(
                "h-3.5 w-3.5 flex-shrink-0 text-muted-foreground",
                activeThreadId() === null && "text-primary"
              )}
            />
            <div class="flex-1 min-w-0">
              <div
                class={cn(
                  "text-sm",
                  activeThreadId() === null && "font-medium text-foreground"
                )}
              >
                Main Thread
              </div>
              <div class="text-xs text-muted-foreground">All conversations</div>
            </div>
          </div>

          {/* Separator — only when there are chat threads to separate from
              Main Thread. External threads get their own separator below. */}
          <Show when={!isPending() && chatSessions().length > 0}>
            <div class="mx-3 my-1 border-t border-border/50" />
          </Show>
        </Show>

        {/* Initial load states */}
        <Show when={isPending()}>
          <div class="space-y-1 px-1 mt-1">
            <div class="px-2 py-1 text-xs text-muted-foreground">
              {isLoading() ? "Loading threads..." : "Preparing threads..."}
            </div>
            <Skeleton class="h-10 w-full rounded-md" />
            <Skeleton class="h-10 w-full rounded-md" />
            <Skeleton class="h-10 w-full rounded-md" />
          </div>
        </Show>

        {/* Background refresh state */}
        <Show when={isFetching() && !isPending()}>
          <div class="flex items-center gap-1.5 px-3 py-1 text-xs text-muted-foreground">
            <LoaderCircle class="h-3 w-3 animate-spin" />
            <span>Refreshing threads...</span>
          </div>
        </Show>

        {/* Empty state — only after fetch completes with 0 threads */}
        <Show when={!isPending() && !isFetching() && sessions().length === 0}>
          <div class="flex flex-col items-center gap-2 px-4 py-6 text-center">
            <MessageSquarePlus class="h-8 w-8 text-muted-foreground/50" />
            <div class="space-y-1">
              <p class="text-sm text-muted-foreground">No threads yet</p>
              <p class="text-xs text-muted-foreground/70">
                Create a thread to organize conversations by topic
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              class="mt-1"
              onClick={handleNewThread}
            >
              <Plus class="h-3.5 w-3.5 mr-1.5" />
              New Thread
            </Button>
          </div>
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
            <p class="text-sm text-muted-foreground">No matching threads</p>
          </div>
        </Show>

        {/* Named Threads (type=chat) */}
        <div class="space-y-0.5 px-1">
          <For each={chatSessions()}>
            {(session) => (
              <ThreadItem
                session={session}
                isActive={activeThreadId() === session.id}
                onSwitch={() => handleSwitch(session.id)}
                onEdit={() => handleEdit(session)}
                onDelete={() => handleDelete(session)}
              />
            )}
          </For>
        </div>

        {/* External Threads (type=external) — MCP-saved conversation sources.
            The backend derives titles from the external source (e.g. "claude.ai",
            "cursor"), so these get their own section so users can distinguish
            them from real Ditto chats. */}
        <Show when={externalSessions().length > 0}>
          <div class="mx-3 mt-3 mb-1 flex items-center gap-2">
            <span class="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
              External
            </span>
            <div class="flex-1 border-t border-border/50" />
          </div>
          <div class="space-y-0.5 px-1">
            <For each={externalSessions()}>
              {(session) => (
                <ThreadItem
                  session={session}
                  isActive={activeThreadId() === session.id}
                  variant="external"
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

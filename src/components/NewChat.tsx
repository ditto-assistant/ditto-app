import { ArrowUpRight, Bot, Plus } from "lucide-solid"
import {
  Component,
  createMemo,
  createSignal,
  For,
  onCleanup,
  onMount,
} from "solid-js"
import { useComposeContext } from "@/contexts/ComposeContext"
import { useAuth } from "@/hooks/useAuth"
import { requestThreadView } from "@/hooks/useHomeScreen"
import { ModalId, useModal } from "@/hooks/useModal"
import { useThreads } from "@/hooks/useThreads"
import { useUser } from "@/hooks/useUser"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"

function getGreeting(): string {
  const hour = new Date().getHours()
  if (hour < 12) return "Good morning"
  if (hour < 17) return "Good afternoon"
  return "Good evening"
}

function formatRelativeTime(dateString: string): string {
  const date = new Date(dateString)
  const now = new Date()
  const diffMs = now.getTime() - date.getTime()
  const diffMins = Math.floor(diffMs / 60000)
  if (diffMins < 1) return "just now"
  if (diffMins < 60) return `${diffMins}m ago`
  const diffHours = Math.floor(diffMins / 60)
  if (diffHours < 24) return `${diffHours}h ago`
  const diffDays = Math.floor(diffHours / 24)
  if (diffDays < 7) return `${diffDays}d ago`
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" })
}

const NewChat: Component = () => {
  const { user } = useAuth()
  const userQuery = useUser()
  const modal = useModal()
  const { sessions, setActiveThreadId, setEditingSession } = useThreads()
  const { focusMainInput, registerBeforeSubmitCallback } = useComposeContext()
  const [selectedAgentId, setSelectedAgentId] = createSignal<string | null>(
    null
  )

  const firstName = createMemo(() => {
    const profile = userQuery.isLoading ? undefined : userQuery.data
    return profile?.firstName || user()?.displayName?.split(" ")[0] || ""
  })

  const greeting = createMemo(() => {
    const name = firstName()
    return name ? `${getGreeting()}, ${name}` : getGreeting()
  })

  const recentAgents = createMemo(() => {
    return sessions()
      .slice()
      .sort(
        (a, b) =>
          new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      )
      .slice(0, 6)
  })

  const selectedSession = createMemo(() => {
    const threadId = selectedAgentId()
    if (!threadId) return null
    return sessions().find((session) => session.id === threadId) ?? null
  })

  const selectedAgentName = createMemo(() => {
    if (!selectedAgentId()) return "Main Agent"
    return selectedSession()?.title || "Untitled"
  })

  const handleAgentClick = (sessionId: string) => {
    track("new_chat", { action: "agent_select" })
    setSelectedAgentId(sessionId)
  }

  const handleOpenSelectedAgent = () => {
    const threadId = selectedAgentId()
    const agentId = selectedSession()?.agentID || threadId
    track("new_chat", {
      action: "open_agent_thread",
      agent: agentId ?? "main",
    })
    setActiveThreadId(threadId, { agentId })
    requestThreadView()
    requestAnimationFrame(() => focusMainInput())
  }

  onMount(() => {
    registerBeforeSubmitCallback(() => {
      const threadId = selectedAgentId()
      if (!threadId) return null
      setActiveThreadId(threadId, {
        agentId: selectedSession()?.agentID || threadId,
        invalidateConversations: false,
      })
      return threadId
    })
  })

  onCleanup(() => {
    registerBeforeSubmitCallback(null)
  })

  return (
    <div class="flex-1 flex items-start justify-center px-5 pb-10 pt-[calc(22vh+10px)] sm:px-6 sm:pt-[24vh]">
      <div class="w-full max-w-4xl space-y-7">
        {/* Greeting */}
        <div class="flex flex-col items-center justify-center gap-4 text-center sm:flex-row sm:gap-5">
          <img
            src="/assets/originals/paperditto.svg"
            alt="Ditto face"
            class="h-16 w-16 shrink-0 rounded-full bg-card shadow-paper ring-1 ring-border/70 sm:h-[4.5rem] sm:w-[4.5rem]"
          />
          <h1 class="text-2xl font-semibold leading-tight text-foreground sm:text-3xl md:text-[2rem]">
            {greeting()}
          </h1>
        </div>

        <div class="space-y-4">
          <div class="mx-auto max-w-3xl rounded-md border border-border bg-card p-3 shadow-paper">
            <div class="flex flex-wrap items-center justify-between gap-3">
              <div class="min-w-0">
                <p class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Send to
                </p>
                <p class="mt-0.5 truncate text-sm font-medium text-foreground">
                  {selectedAgentName()}
                </p>
              </div>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    class={cn(
                      "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full",
                      "border border-border/80 text-primary transition-colors",
                      "hover:bg-muted focus:outline-none focus:ring-2 focus:ring-primary/40"
                    )}
                    onClick={handleOpenSelectedAgent}
                    aria-label={`Open ${selectedAgentName()} chat`}
                  >
                    <ArrowUpRight class="h-4 w-4" />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="top">
                  Open {selectedAgentName()} chat
                </TooltipContent>
              </Tooltip>
            </div>
            <div class="mt-3 flex gap-2 overflow-x-auto pb-1">
              <button
                type="button"
                onClick={() => {
                  track("new_chat", {
                    action: "agent_select",
                    agent: "main",
                  })
                  setSelectedAgentId(null)
                }}
                aria-pressed={selectedAgentId() === null}
                class={cn(
                  "flex min-h-12 min-w-[9rem] shrink-0 items-center gap-2 rounded-md border px-3 text-left transition-colors",
                  selectedAgentId() === null
                    ? "border-primary bg-primary/10 text-foreground"
                    : "border-border bg-background text-muted-foreground hover:text-foreground"
                )}
              >
                <Bot class="h-4 w-4 shrink-0 text-primary" />
                <span class="min-w-0">
                  <span class="block truncate text-sm font-semibold">
                    Main Agent
                  </span>
                  <span class="block text-xs text-muted-foreground">
                    Default
                  </span>
                </span>
              </button>
              <For each={recentAgents()}>
                {(session) => (
                  <button
                    type="button"
                    onClick={() => handleAgentClick(session.id)}
                    aria-pressed={selectedAgentId() === session.id}
                    class={cn(
                      "flex min-h-12 min-w-[10rem] shrink-0 items-center gap-2 rounded-md border px-3 text-left transition-colors",
                      selectedAgentId() === session.id
                        ? "border-primary bg-primary/10 text-foreground"
                        : "border-border bg-background text-muted-foreground hover:text-foreground"
                    )}
                  >
                    <Bot class="h-4 w-4 shrink-0 text-primary/80" />
                    <span class="min-w-0">
                      <span class="block truncate text-sm font-semibold">
                        {session.title || "Untitled"}
                      </span>
                      <span class="block text-xs text-muted-foreground">
                        {formatRelativeTime(session.updatedAt)}
                      </span>
                    </span>
                  </button>
                )}
              </For>
              <button
                type="button"
                onClick={() => {
                  track("new_chat", { action: "new_agent" })
                  setEditingSession(null)
                  modal.createOpenHandler(ModalId.newThread)()
                }}
                class={cn(
                  "flex min-h-12 min-w-[8rem] shrink-0 items-center gap-2 rounded-md border border-dashed border-border px-3 text-left",
                  "text-muted-foreground transition-colors hover:border-primary/60 hover:text-foreground"
                )}
              >
                <Plus class="h-4 w-4 shrink-0" />
                <span class="text-sm font-semibold">New agent</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

export default NewChat

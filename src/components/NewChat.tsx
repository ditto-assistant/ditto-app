import { ArrowUpRight, Bot, ChevronDown, Plus, Sparkles } from "lucide-solid"
import {
  Component,
  createMemo,
  createSignal,
  For,
  onCleanup,
  onMount,
  Show,
} from "solid-js"
import { useComposeContext } from "@/contexts/ComposeContext"
import { useSelectedKgWritable } from "@/hooks/useAccessibleKnowledgeGraphs"
import { useAuth } from "@/hooks/useAuth"
import { requestThreadView } from "@/hooks/useHomeScreen"
import { ModalId, useModal } from "@/hooks/useModal"
import { useThreads } from "@/hooks/useThreads"
import { useUser } from "@/hooks/useUser"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"
import { getGreeting } from "@/lib/time"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"

// Lightweight onboarding: a few concrete prompts that show what Ditto is for
// (and that it remembers). Clicking one drops the text into the composer and
// sends it, so a brand-new user has a working first turn in one tap.
const STARTER_PROMPTS: ReadonlyArray<string> = [
  "What can you help me with?",
  "What do you remember about me?",
  "Help me plan my day",
  "Explain a tricky concept simply",
]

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
  const {
    focusMainInput,
    registerBeforeSubmitCallback,
    setMessage,
    handleSubmit,
  } = useComposeContext()
  const [selectedAgentId, setSelectedAgentId] = createSignal<string | null>(
    null
  )
  // A subscribed (read-only) graph rejects writes on the backend, so the
  // tap-to-send starter prompts would just produce a confusing failed turn.
  // Hide them — and bail in the handler — when the active graph isn't writable.
  const isWritable = useSelectedKgWritable()

  const firstName = createMemo(() => {
    const profile = userQuery.isLoading ? undefined : userQuery.data
    return profile?.firstName || user()?.displayName?.split(" ")[0] || ""
  })

  const greeting = createMemo(() => {
    const name = firstName()
    const timezone = userQuery.data?.preferences?.timezone
    const greetingText = getGreeting(timezone)
    return name ? `${greetingText}, ${name}` : greetingText
  })

  const recentAgents = createMemo(() => {
    return sessions()
      .slice()
      .sort(
        (a, b) =>
          new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      )
      .slice(0, 10) // Increased slightly for dropdown
  })

  const selectedAgentName = createMemo(() => {
    const agentId = selectedAgentId()
    if (!agentId) return "Main Agent"
    return (
      sessions().find((session) => session.id === agentId)?.title || "Untitled"
    )
  })

  const handleAgentClick = (sessionId: string) => {
    track("new_chat", { action: "agent_select" })
    setSelectedAgentId(sessionId)
  }

  const handleOpenSelectedAgent = () => {
    const agentId = selectedAgentId()
    track("new_chat", {
      action: "open_agent_thread",
      agent: agentId ?? "main",
    })
    setActiveThreadId(agentId)
    requestThreadView()
    requestAnimationFrame(() => focusMainInput())
  }

  // Only show the "Send to <agent>" pill once the user has named threads to
  // route between — for a brand-new user it's noise, so we hide it.
  const hasNamedThreads = createMemo(() =>
    sessions().some((session) => (session.title ?? "").trim().length > 0)
  )

  const handleStarterPrompt = (prompt: string) => {
    if (!isWritable()) return
    track("new_chat", { action: "starter_prompt" })
    setMessage(prompt)
    // Leave the new-chat surface so ChatFeed renders the conversation, then
    // submit once the composer is focused.
    requestThreadView()
    requestAnimationFrame(() => {
      focusMainInput()
      handleSubmit()
    })
  }

  onMount(() => {
    registerBeforeSubmitCallback(() => {
      return selectedAgentId()
    })
  })

  onCleanup(() => {
    registerBeforeSubmitCallback(null)
  })

  return (
    <div class="new-chat-surface flex-1 flex items-start justify-center px-5 pb-10 pt-[calc(17vh+10px)] sm:px-6 sm:pt-[20vh]">
      <div class="new-chat-content w-full max-w-4xl space-y-6">
        {/* Greeting */}
        <div class="new-chat-greeting flex flex-col items-center justify-center gap-4 text-center sm:flex-row sm:gap-5">
          <img
            src="/assets/originals/paperditto.svg"
            alt="Ditto face"
            class="h-16 w-16 shrink-0 rounded-full bg-card shadow-paper ring-1 ring-border/70 sm:h-[4.5rem] sm:w-[4.5rem]"
            draggable={false}
          />
          <h1 class="text-2xl font-semibold leading-tight text-foreground sm:text-3xl md:text-[2rem]">
            {greeting()}
          </h1>
        </div>

        {/* One-line capability framing so a first-time user knows what Ditto is
            for before they're staring at an empty composer. */}
        <p class="new-chat-subtitle -mt-2 text-center text-sm text-muted-foreground sm:text-base">
          Ask anything — I'll remember what matters.
        </p>

        {/* Tap-to-send example prompts: the lightweight onboarding for a cold
            start. Each populates the composer and sends it. Hidden on a
            read-only (subscribed) graph since sending would be rejected. */}
        <Show when={isWritable()}>
          <div class="new-chat-starters mx-auto grid w-full max-w-2xl grid-cols-1 gap-2 sm:grid-cols-2">
            <For each={STARTER_PROMPTS}>
              {(prompt) => (
                <button
                  type="button"
                  onClick={() => handleStarterPrompt(prompt)}
                  class={cn(
                    "group flex items-center gap-2.5 rounded-xl border border-border bg-card px-4 py-3",
                    "text-left text-sm text-foreground shadow-paper transition-colors",
                    "hover:bg-muted focus:outline-none focus:ring-2 focus:ring-primary/40"
                  )}
                >
                  <Sparkles class="h-4 w-4 shrink-0 text-primary/70" />
                  <span class="flex-1">{prompt}</span>
                  <ArrowUpRight class="h-3.5 w-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                </button>
              )}
            </For>
          </div>
        </Show>

        <Show when={hasNamedThreads()}>
          <div class="space-y-4">
            <div class="new-chat-send-to-row flex justify-center">
              <div class="new-chat-send-to-pill inline-flex min-h-11 items-center gap-2 rounded-full border border-border bg-card px-2.5 py-1.5 shadow-paper">
                <span class="pl-2.5 text-xs font-medium text-muted-foreground">
                  Send to
                </span>
                <DropdownMenu>
                  <DropdownMenuTrigger
                    class={cn(
                      "flex items-center gap-1.5 rounded-full px-3 py-2",
                      "text-sm font-semibold text-foreground hover:bg-muted",
                      "focus:outline-none focus:ring-2 focus:ring-primary/40"
                    )}
                  >
                    <Bot class="h-3.5 w-3.5 text-primary" />
                    <span class="max-w-[180px] truncate">
                      {selectedAgentName()}
                    </span>
                    <ChevronDown class="h-3.5 w-3.5 text-muted-foreground" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent class="w-64">
                    <DropdownMenuItem
                      onClick={() => {
                        track("new_chat", {
                          action: "agent_select",
                          agent: "main",
                        })
                        setSelectedAgentId(null)
                      }}
                      class="cursor-pointer"
                    >
                      <div class="flex items-center gap-2 min-w-0">
                        <Bot class="h-3.5 w-3.5 text-primary shrink-0" />
                        <span class="truncate">Main Agent</span>
                      </div>
                    </DropdownMenuItem>
                    <For each={recentAgents()}>
                      {(session) => (
                        <DropdownMenuItem
                          onClick={() => handleAgentClick(session.id)}
                          class="flex items-center justify-between gap-2 cursor-pointer"
                        >
                          <div class="flex items-center gap-2 min-w-0">
                            <Bot class="h-3.5 w-3.5 text-primary/70 shrink-0" />
                            <span class="truncate">
                              {session.title || "Untitled"}
                            </span>
                          </div>
                          <span class="text-[10px] text-muted-foreground shrink-0 ml-2">
                            {formatRelativeTime(session.updatedAt)}
                          </span>
                        </DropdownMenuItem>
                      )}
                    </For>
                    <DropdownMenuItem
                      onClick={() => {
                        track("new_chat", { action: "new_agent" })
                        setEditingSession(null)
                        modal.createOpenHandler(ModalId.newThread)()
                      }}
                      class="cursor-pointer"
                    >
                      <Plus class="mr-2 h-3.5 w-3.5" />
                      New agent
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      class={cn(
                        "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full",
                        "border border-border/80 text-primary transition-colors",
                        "hover:bg-muted focus:outline-none focus:ring-2 focus:ring-primary/40"
                      )}
                      onClick={handleOpenSelectedAgent}
                      aria-label={`Open ${selectedAgentName()} chat`}
                    >
                      <ArrowUpRight class="h-3.5 w-3.5" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="top">
                    Open {selectedAgentName()} chat
                  </TooltipContent>
                </Tooltip>
              </div>
            </div>
          </div>
        </Show>
      </div>
    </div>
  )
}

export default NewChat

import { ArrowUpRight, Bot, ChevronDown, Plus } from "lucide-solid"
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
import { useAuth } from "@/hooks/useAuth"
import { requestThreadView } from "@/hooks/useHomeScreen"
import { ModalId, useModal } from "@/hooks/useModal"
import { useThreads } from "@/hooks/useThreads"
import { useUser } from "@/hooks/useUser"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"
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
import "./NewChat.css"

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
  const {
    sessions,
    setActiveThreadId,
    setEditingSession,
    isPending: sessionsPending,
  } = useThreads()
  const { focusMainInput, registerBeforeSubmitCallback, setMessage } =
    useComposeContext()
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

  const isFirstRun = createMemo(
    () => !sessionsPending() && sessions().length === 0
  )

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

  const handleAnswerName = () => {
    track("onboarding_starter_click", { label: "new_chat_name_question" })
    setMessage("You can call me ")
    requestAnimationFrame(() => focusMainInput())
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

  onMount(() => {
    registerBeforeSubmitCallback(() => {
      return selectedAgentId()
    })
  })

  onCleanup(() => {
    registerBeforeSubmitCallback(null)
  })

  return (
    <div class="new-chat-surface flex-1 flex items-start justify-center px-5 pb-10 pt-[calc(22vh+10px)] sm:px-6 sm:pt-[24vh]">
      <div class="new-chat-cosmos" aria-hidden="true" />
      <div class="w-full max-w-4xl space-y-7">
        {/* Greeting */}
        <div class="new-chat-greeting flex flex-col items-center justify-center gap-4 text-center sm:flex-row sm:gap-5">
          <img
            src="/assets/originals/paperditto.svg"
            alt="Ditto face"
            class="h-16 w-16 shrink-0 rounded-full bg-card shadow-paper ring-1 ring-border/70 sm:h-[4.5rem] sm:w-[4.5rem]"
          />
          <h1 class="text-2xl font-semibold leading-tight text-foreground sm:text-3xl md:text-[2rem]">
            {isFirstRun() ? "Hi, I’m Ditto" : greeting()}
          </h1>
        </div>

        <Show when={isFirstRun()}>
          <div class="mx-auto max-w-2xl space-y-4">
            <div class="rounded-[1.35rem] rounded-bl-md bg-card p-5 text-left text-sm leading-6 text-foreground shadow-paper ring-1 ring-border/70 sm:text-base">
              <p>
                I’m your personal knowledge assistant. I’ll help you remember
                what matters, connect the tools you use, and adapt to how you
                like to work.
              </p>
              <p class="mt-3 text-muted-foreground">
                I’ll ask a few quick questions so I can be useful right away.
                You can skip anything, and you can change it later.
              </p>
              <p class="mt-3 font-semibold">First, how should I address you?</p>
            </div>
            <button
              type="button"
              class="w-full rounded-xl bg-card px-4 py-3 text-sm font-medium text-muted-foreground shadow-paper transition hover:text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
              onClick={handleAnswerName}
            >
              Tap to answer in the composer, or just type naturally.
            </button>
          </div>
        </Show>

        <div class="space-y-4">
          <div class="flex justify-center">
            <div class="inline-flex min-h-11 items-center gap-2 rounded-full border border-border bg-card px-2.5 py-1.5 shadow-paper">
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
                        <span class="text-[11px] text-muted-foreground shrink-0 ml-2">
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
                      "inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-2.5",
                      "text-xs font-medium text-primary transition-colors",
                      "hover:bg-muted focus:outline-none focus:ring-2 focus:ring-primary/40"
                    )}
                    onClick={handleOpenSelectedAgent}
                    aria-label={`Open ${selectedAgentName()} chat`}
                  >
                    <span>Open chat</span>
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
      </div>
    </div>
  )
}

export default NewChat

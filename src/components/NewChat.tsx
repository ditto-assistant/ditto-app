import { queryData } from "@/lib/queryData"
import { ArrowUpRight, Bot, ChevronDown, SquarePen, X } from "lucide-solid"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  onSettled,
  Show,
} from "solid-js"
import { Portal } from "@solidjs/web"
import { useComposeContext } from "@/contexts/ComposeContext"
import { isSearchCardSession } from "@/api/sessions"
import { msg, T, useT, Var } from "@/i18n"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { requestThreadView } from "@/hooks/useHomeScreen"
import {
  clearPendingAgentThread,
  pendingAgentThread,
} from "@/hooks/usePendingAgentThread"
import { useThreads } from "@/hooks/useThreads"
import { useUser } from "@/hooks/useUser"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"
import { getGreeting } from "@/lib/time"
import QuickSearch from "@/components/QuickSearch"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { firstNameFromDisplayName } from "@/lib/displayName"

const NewChat: Component = () => {
  const t = useT()
  const { user } = useAuth()
  const userQuery = useUser()
  const { sessions, setActiveThreadId } = useThreads()
  const { focusMainInput, registerBeforeSubmitCallback } = useComposeContext()
  const activeGraph = useActiveGraphState()
  const [selectedAgentId, setSelectedAgentId] = createSignal<string | null>(
    null
  )
  // The agent picker reuses the QuickSearch palette (searchable), opened from
  // the "Send to" pill.
  const [pickerOpen, setPickerOpen] = createSignal(false)

  const graphSelectionKey = () => {
    const graph = activeGraph()
    return `${graph.status}:${graph.alias}:${graph.kgID}`
  }

  // The new-chat surface persists while the active graph changes. A selected
  // agent from graph A must never become the submit target in graph B, even
  // while B's session query is still replacing cached A rows.
  createEffect(graphSelectionKey, (_, previous) => {
    if (previous === undefined) return
    setSelectedAgentId(null)
    setPickerOpen(false)
  })

  const selectedAgentIdForActiveGraph = createMemo(() => {
    const id = selectedAgentId()
    if (!id) return null
    return sessions().some((session) => session.id === id) ? id : null
  })

  const firstName = createMemo(() => {
    const profile =
      userQuery.isLoading || userQuery.isPending
        ? undefined
        : queryData(userQuery)
    return profile?.firstName || firstNameFromDisplayName(user()?.displayName)
  })

  const greeting = createMemo(() => {
    const name = firstName()
    // Guard the .data read so a pending user query doesn't suspend the app-wide
    // boundary while NewChat is mounted on the home surface (optional chaining
    // does not prevent suspense — it fires on the .data getter).
    const timezone =
      userQuery.isLoading || userQuery.isPending
        ? undefined
        : queryData(userQuery)?.preferences?.timezone
    const greetingText = getGreeting(timezone)
    return name ? `${greetingText}, ${name}` : greetingText
  })

  const selectedAgentName = createMemo(() => {
    const agentId = selectedAgentIdForActiveGraph()
    if (!agentId) return t(msg("Main Agent"))
    return (
      sessions().find((session) => session.id === agentId)?.title ||
      t(msg("Untitled"))
    )
  })

  const handleOpenSelectedAgent = () => {
    const agentId = selectedAgentIdForActiveGraph()
    track("new_chat", {
      action: "open_agent_thread",
      agent: agentId ? "named" : "main",
    })
    setActiveThreadId(agentId)
    requestThreadView()
    requestAnimationFrame(() => focusMainInput())
  }

  // Only show the "Send to <agent>" pill once the user has named threads to
  // route between — for a brand-new user it's noise, so we hide it.
  const hasNamedThreads = createMemo(() =>
    sessions().some(
      (session) =>
        !isSearchCardSession(session) && (session.title ?? "").trim().length > 0
    )
  )

  onSettled(() => {
    registerBeforeSubmitCallback(() => {
      return selectedAgentIdForActiveGraph()
    })
  })

  onCleanup(() => {
    registerBeforeSubmitCallback(null)
  })

  return (
    <div
      class="new-chat-surface relative flex-1 flex items-start justify-center px-5 pb-10 sm:px-6"
      data-has-agent-picker={hasNamedThreads() ? "true" : undefined}
    >
      <div class="new-chat-content w-full max-w-4xl space-y-6">
        {/* Greeting */}
        <div class="new-chat-greeting flex flex-col items-center justify-center gap-4 text-center sm:flex-row sm:gap-5">
          <img
            src="/assets/brand-kit/svg/ditto-face.svg"
            alt={t(msg("Ditto face"))}
            class="h-16 w-16 shrink-0 rounded-full bg-card shadow-surface ring-1 ring-border/70 sm:h-[4.5rem] sm:w-[4.5rem]"
            draggable={false}
          />
          <h1 class="text-2xl font-semibold leading-tight text-foreground sm:text-3xl md:text-[2rem]">
            {greeting()}
          </h1>
        </div>

        {/* A thread started from an agent's write icon: the composer is aimed
            at that agent and the thread is created on the first send. */}
        <Show when={pendingAgentThread()}>
          {(pending) => (
            <div class="new-chat-send-to-row flex justify-center">
              <div
                class="new-chat-send-to-pill inline-flex min-h-11 items-center gap-2 rounded-full border border-primary/40 bg-card px-2.5 py-1.5 shadow-paper"
                data-testid="pending-agent-thread"
              >
                <SquarePen class="ml-2 h-3.5 w-3.5 text-primary" />
                <span class="text-sm font-semibold text-foreground">
                  <T>
                    New chat in <Var>{pending().agentName}</Var>
                  </T>
                </span>
                <button
                  type="button"
                  class="inline-flex h-7 w-7 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
                  onClick={() => {
                    track("new_chat", { action: "cancel_agent_thread" })
                    clearPendingAgentThread()
                  }}
                  aria-label={t(msg("Send to Main Agent instead"))}
                >
                  <X class="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}
        </Show>

        <Show when={hasNamedThreads() && !pendingAgentThread()}>
          <div class="space-y-4">
            <div class="new-chat-send-to-row flex justify-center">
              <div class="new-chat-send-to-pill inline-flex min-h-11 items-center gap-2 rounded-full border border-border bg-card px-2.5 py-1.5 shadow-surface">
                <span class="pl-2.5 text-xs font-medium text-muted-foreground">
                  <T>Send to</T>
                </span>
                {/* Searchable agent picker — reuses the QuickSearch palette
                    (agents + settings), replacing the old non-searchable
                    dropdown. */}
                <button
                  type="button"
                  onClick={() => {
                    track("new_chat", { action: "open_agent_picker" })
                    setPickerOpen(true)
                  }}
                  class={cn(
                    "flex items-center gap-1.5 rounded-full px-3 py-2",
                    "text-sm font-semibold text-foreground hover:bg-muted",
                    "focus:outline-none focus:ring-2 focus:ring-primary/40"
                  )}
                  aria-label={t(msg("Choose an agent"))}
                >
                  <Bot class="h-3.5 w-3.5 text-primary" />
                  <span class="max-w-[180px] truncate">
                    {selectedAgentName()}
                  </span>
                  <ChevronDown class="h-3.5 w-3.5 text-muted-foreground" />
                </button>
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
                      aria-label={t(msg("Open {{agent}} chat"), {
                        agent: selectedAgentName(),
                      })}
                    >
                      <ArrowUpRight class="h-3.5 w-3.5" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="top">
                    <T>
                      Open <Var>{selectedAgentName()}</Var> chat
                    </T>
                  </TooltipContent>
                </Tooltip>
              </div>
            </div>
          </div>
        </Show>
      </div>

      <Portal mount={document.getElementById("modal-root") ?? document.body}>
        <QuickSearch
          isOpen={pickerOpen()}
          onClose={() => setPickerOpen(false)}
          sections={["agents", "settings"]}
          showAgentsWhenEmpty
          placeholder={t(msg("Search agents and settings…"))}
          onSelectThread={(thread) => {
            track("new_chat", {
              action: "agent_select",
              agent: thread.id ? "named" : "main",
            })
            setSelectedAgentId(thread.id)
            setPickerOpen(false)
          }}
        />
      </Portal>
    </div>
  )
}

export default NewChat

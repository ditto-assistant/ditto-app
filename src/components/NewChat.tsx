import { ArrowUpRight, Bot, ChevronDown, Plus } from "lucide-solid"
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

const presenceSilhouettePath =
  "M30 1335C18 1240 34 1112 104 1002C176 890 294 840 392 805C438 789 462 756 451 709C420 640 382 548 370 456C351 312 414 175 532 105C650 34 795 64 880 169C955 262 970 414 938 544C910 657 856 733 775 777C889 814 1004 884 1083 1002C1152 1105 1182 1232 1160 1335Z"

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
      <div class="new-chat-cosmos" aria-hidden="true">
        <svg
          class="new-chat-presence-figure"
          viewBox="0 0 1180 1335"
          preserveAspectRatio="xMidYMid meet"
        >
          <defs>
            <mask id="new-chat-presence-silhouette" maskUnits="userSpaceOnUse">
              <path d={presenceSilhouettePath} fill="white" />
            </mask>
            <radialGradient
              id="new-chat-presence-warm"
              cx="67%"
              cy="34%"
              r="55%"
            >
              <stop offset="0%" class="new-chat-presence-stop-coral" />
              <stop offset="48%" class="new-chat-presence-stop-peach" />
              <stop offset="100%" class="new-chat-presence-stop-clear" />
            </radialGradient>
            <radialGradient
              id="new-chat-presence-cool"
              cx="31%"
              cy="62%"
              r="63%"
            >
              <stop offset="0%" class="new-chat-presence-stop-blue" />
              <stop offset="56%" class="new-chat-presence-stop-lilac" />
              <stop offset="100%" class="new-chat-presence-stop-clear" />
            </radialGradient>
            <linearGradient
              id="new-chat-presence-depth"
              x1="24%"
              x2="74%"
              y1="16%"
              y2="92%"
            >
              <stop offset="0%" class="new-chat-presence-stop-surface" />
              <stop offset="47%" class="new-chat-presence-stop-core" />
              <stop offset="100%" class="new-chat-presence-stop-shadow" />
            </linearGradient>
          </defs>

          <g mask="url(#new-chat-presence-silhouette)">
            <rect
              class="new-chat-presence-depth"
              x="-90"
              y="-90"
              width="1360"
              height="1515"
              fill="url(#new-chat-presence-depth)"
            />
            <rect
              class="new-chat-presence-cool"
              x="-150"
              y="-120"
              width="1480"
              height="1600"
              fill="url(#new-chat-presence-cool)"
            />
            <rect
              class="new-chat-presence-warm"
              x="-150"
              y="-120"
              width="1480"
              height="1600"
              fill="url(#new-chat-presence-warm)"
            />
            <ellipse
              class="new-chat-presence-face-light"
              cx="746"
              cy="376"
              rx="240"
              ry="355"
            />
            <path
              class="new-chat-presence-brow-shadow"
              d="M500 348C570 312 684 300 776 328C821 342 851 365 864 393C774 371 656 369 540 393C513 388 498 373 500 348Z"
            />
            <ellipse
              class="new-chat-presence-eye-shadow new-chat-presence-eye-shadow-left"
              cx="604"
              cy="424"
              rx="86"
              ry="34"
            />
            <ellipse
              class="new-chat-presence-eye-shadow new-chat-presence-eye-shadow-right"
              cx="764"
              cy="421"
              rx="70"
              ry="31"
            />
            <path
              class="new-chat-presence-nose-highlight"
              d="M675 336C716 417 731 514 706 592C692 636 652 659 613 642C649 585 662 494 650 405C647 376 657 351 675 336Z"
            />
            <path
              class="new-chat-presence-nose-shadow"
              d="M704 397C754 462 783 541 758 606C744 642 714 665 676 674C718 616 717 517 691 425C690 412 694 403 704 397Z"
            />
            <ellipse
              class="new-chat-presence-cheek-light"
              cx="786"
              cy="537"
              rx="138"
              ry="180"
            />
            <path
              class="new-chat-presence-mouth-shadow"
              d="M596 642C646 664 720 661 779 626C759 676 704 711 636 700C606 695 590 674 596 642Z"
            />
            <ellipse
              class="new-chat-presence-chin-light"
              cx="688"
              cy="704"
              rx="152"
              ry="74"
            />
            <path
              class="new-chat-presence-neck-shadow"
              d="M340 615C444 655 590 672 718 786C634 866 508 900 380 830C312 792 292 690 340 615Z"
            />
            <ellipse
              class="new-chat-presence-shoulder-light"
              cx="823"
              cy="1032"
              rx="344"
              ry="310"
            />
          </g>
          <path
            class="new-chat-presence-rim"
            d={presenceSilhouettePath}
            vector-effect="non-scaling-stroke"
          />
        </svg>
      </div>
      <div class="w-full max-w-4xl space-y-7">
        {/* Greeting */}
        <div class="flex flex-col items-center justify-center gap-4 text-center">
          <h1 class="new-chat-greeting text-2xl font-semibold leading-tight text-foreground sm:text-3xl md:text-[2rem]">
            {greeting()}
          </h1>
        </div>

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
      </div>
    </div>
  )
}

export default NewChat

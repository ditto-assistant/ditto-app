import {
  ArrowRight,
  Brain,
  ChevronDown,
  MessageSquare,
  MessagesSquare,
  Plus,
  Sparkles,
  Tags,
} from "lucide-solid"
import { Component, createMemo, For } from "solid-js"
import { useComposeContext } from "@/contexts/ComposeContext"
import { useAuth } from "@/hooks/useAuth"
import { useMemoryCount } from "@/hooks/useMemoryCount"
import { setRequestedDashboardView } from "@/hooks/useHomeScreen"
import { ModalId, useModal } from "@/hooks/useModal"
import { useSettingsSidebar } from "@/hooks/useSettingsSidebar"
import { useThreads } from "@/hooks/useThreads"
import { useTopSubjects } from "@/hooks/useTopSubjects"
import { useUser } from "@/hooks/useUser"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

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

const WELCOME_PROMPTS = [
  {
    label: "Catch me up",
    prompt:
      "What have we been working on recently? Give me a quick summary of our latest conversations.",
  },
  {
    label: "Help me brainstorm",
    prompt:
      "I have an idea I want to think through. Can you help me brainstorm and poke holes in it?",
  },
  {
    label: "What do you know about me?",
    prompt:
      "Based on our conversations, what do you know about me? What are my main interests and goals?",
  },
] as const

interface WelcomeDashboardProps {
  onDismiss: () => void
}

const WelcomeDashboard: Component<WelcomeDashboardProps> = (props) => {
  const { user } = useAuth()
  const userQuery = useUser()
  const modal = useModal()
  const { count: memoryCount } = useMemoryCount()
  const { sessions, setActiveThreadId, setEditingSession } = useThreads()
  const { totalCount: subjectTotalCount } = useTopSubjects()
  const { setMobileDrawerOpen } = useSettingsSidebar()
  const compose = useComposeContext()

  const firstName = createMemo(() => {
    if (userQuery.isLoading) return ""
    return userQuery.data?.firstName || user()?.displayName?.split(" ")[0] || ""
  })

  const greeting = createMemo(() => {
    const name = firstName()
    return name ? `${getGreeting()}, ${name}` : getGreeting()
  })

  const recentThreads = createMemo(() => {
    return sessions()
      .slice()
      .sort(
        (a, b) =>
          new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      )
      .slice(0, 10) // Increased slightly for dropdown
  })

  const handleThreadClick = (sessionId: string) => {
    track("welcome_dashboard", { action: "thread_click" })
    setActiveThreadId(sessionId)
  }

  const handleContinueMainThread = () => {
    track("welcome_dashboard", { action: "continue_main" })
    props.onDismiss()
  }

  const handlePromptClick = (label: string, prompt: string) => {
    if (compose.isWaitingForResponse()) return
    track("welcome_dashboard", { action: "prompt_click", label })
    props.onDismiss()
    compose.setMessage(prompt)
    compose.handleSubmit()
  }

  // Stat card click handlers
  const handleMemoriesClick = () => {
    track("welcome_dashboard", { action: "stat_memories" })
    setRequestedDashboardView("home")
    modal.createOpenHandler(ModalId.memories)()
  }

  const handleThreadsClick = () => {
    track("welcome_dashboard", { action: "stat_threads" })
    setMobileDrawerOpen(true)
  }

  const handleSubjectsClick = () => {
    track("welcome_dashboard", { action: "stat_subjects" })
    setRequestedDashboardView("subjects")
    modal.createOpenHandler(ModalId.memories)()
  }

  return (
    <div class="flex-1 flex items-start justify-center px-4 py-8 sm:py-12">
      <div class="w-full max-w-2xl space-y-8">
        {/* Greeting */}
        <div class="text-center space-y-3">
          <img
            src="/assets/originals/paperditto.svg"
            alt="Ditto mascot"
            class="h-16 w-16 mx-auto"
            aria-hidden="true"
          />
          <h1 class="text-2xl sm:text-3xl font-bold text-foreground tracking-tight">
            {greeting()}
          </h1>
          <p class="text-sm text-muted-foreground">
            Pick up where you left off, or start something new.
          </p>
        </div>

        {/* Stats */}
        <div class="grid grid-cols-3 gap-3">
          <StatCard
            icon={Brain}
            label="Memories"
            value={memoryCount}
            color="cyan"
            onClick={handleMemoriesClick}
          />
          <StatCard
            icon={MessagesSquare}
            label="Threads"
            value={sessions().length}
            color="emerald"
            onClick={handleThreadsClick}
          />
          <StatCard
            icon={Tags}
            label="Subjects"
            value={subjectTotalCount()}
            color="violet"
            onClick={handleSubjectsClick}
          />
        </div>

        {/* Actions — continue main thread, start new, or view recent */}
        <div class="flex flex-wrap justify-center gap-3">
          <button
            onClick={handleContinueMainThread}
            class={cn(
              "flex-1 min-w-[160px] max-w-[220px]",
              "flex items-center justify-center gap-1.5 text-sm font-bold px-4 py-2.5 rounded-xl",
              "text-[var(--construction-green)] bg-card",
              "shadow-paper border-none ring-1 ring-black/5",
              "hover:-translate-y-0.5 hover:shadow-lg transition-all cursor-pointer"
            )}
          >
            Continue in main thread
            <ArrowRight class="h-3.5 w-3.5" />
          </button>

          <DropdownMenu>
            <DropdownMenuTrigger
              class={cn(
                "flex-1 min-w-[160px] max-w-[220px]",
                "flex items-center justify-center gap-1.5 text-sm font-bold px-4 py-2.5 rounded-xl",
                "text-[var(--construction-green)] bg-card",
                "shadow-paper border-none ring-1 ring-black/5",
                "hover:-translate-y-0.5 hover:shadow-lg transition-all cursor-pointer"
              )}
            >
              Recent Threads
              <ChevronDown class="h-3.5 w-3.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent class="w-56">
              <For each={recentThreads()}>
                {(session) => (
                  <DropdownMenuItem
                    onClick={() => handleThreadClick(session.id)}
                    class="flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <div class="flex items-center gap-2 min-w-0">
                      <MessageSquare class="h-3.5 w-3.5 text-emerald-500/60 shrink-0" />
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
            </DropdownMenuContent>
          </DropdownMenu>

          <button
            onClick={() => {
              track("welcome_dashboard", { action: "new_thread" })
              setEditingSession(null)
              modal.createOpenHandler(ModalId.newThread)()
            }}
            class={cn(
              "flex-1 min-w-[160px] max-w-[220px]",
              "flex items-center justify-center gap-1.5 text-sm font-bold px-4 py-2.5 rounded-xl",
              "text-[var(--construction-blue)] bg-card",
              "shadow-paper border-none ring-1 ring-black/5",
              "hover:-translate-y-0.5 hover:shadow-lg transition-all cursor-pointer"
            )}
          >
            <Plus class="h-3.5 w-3.5" />
            New thread
          </button>
        </div>

        {/* Starter Prompts */}
        <section>
          <h2 class="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-3">
            Quick Start
          </h2>
          <div class="grid gap-2 sm:grid-cols-3">
            <For each={WELCOME_PROMPTS}>
              {(item) => (
                <button
                  onClick={() => handlePromptClick(item.label, item.prompt)}
                  class={cn(
                    "rounded-xl px-4 py-3.5",
                    "bg-card shadow-paper border-none ring-1 ring-black/5",
                    "hover:-translate-y-0.5 hover:shadow-lg",
                    "transition-all text-left cursor-pointer group"
                  )}
                >
                  <div class="flex items-center gap-2">
                    <Sparkles class="h-3.5 w-3.5 text-[var(--construction-yellow)] transition-colors shrink-0" />
                    <span class="text-sm font-bold text-foreground">
                      {item.label}
                    </span>
                  </div>
                </button>
              )}
            </For>
          </div>
        </section>
      </div>
    </div>
  )
}

export default WelcomeDashboard

// --- Subcomponents ---

const COLOR_MAP = {
  cyan: {
    border: "border-none shadow-paper ring-1 ring-black/5",
    bg: "bg-card",
    hoverBg: "hover:-translate-y-0.5 hover:shadow-lg",
    hoverBorder: "",
    icon: "text-[var(--construction-blue)]",
    value: "text-[var(--construction-blue)]",
  },
  emerald: {
    border: "border-none shadow-paper ring-1 ring-black/5",
    bg: "bg-card",
    hoverBg: "hover:-translate-y-0.5 hover:shadow-lg",
    hoverBorder: "",
    icon: "text-[var(--construction-green)]",
    value: "text-[var(--construction-green)]",
  },
  violet: {
    border: "border-none shadow-paper ring-1 ring-black/5",
    bg: "bg-card",
    hoverBg: "hover:-translate-y-0.5 hover:shadow-lg",
    hoverBorder: "",
    icon: "text-[var(--construction-purple)]",
    value: "text-[var(--construction-purple)]",
  },
} as const

interface StatCardProps {
  icon: Component<{ class?: string }>
  label: string
  value: number
  color: keyof typeof COLOR_MAP
  onClick: () => void
}

const StatCard: Component<StatCardProps> = (props) => {
  const Icon = props.icon
  const colors = () => COLOR_MAP[props.color]
  const formatCount = (n: number): string => {
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
    if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`
    return n.toString()
  }

  return (
    <button
      onClick={props.onClick}
      class={cn(
        "rounded-2xl border px-4 py-4 text-center cursor-pointer",
        "transition-all",
        colors().border,
        colors().bg,
        colors().hoverBg,
        colors().hoverBorder
      )}
      aria-label={`${formatCount(props.value)} ${props.label}`}
    >
      <Icon class={cn("h-5 w-5 mx-auto mb-2", colors().icon)} />
      <div class={cn("text-xl font-bold leading-none mb-1", colors().value)}>
        {formatCount(props.value)}
      </div>
      <div class="text-[10px] text-muted-foreground font-bold uppercase tracking-widest">
        {props.label}
      </div>
      <ChevronDown
        class={cn("h-3 w-3 mx-auto mt-2 opacity-50", colors().icon)}
      />
    </button>
  )
}

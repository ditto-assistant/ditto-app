import {
  ArrowRight,
  Bot,
  Brain,
  ChevronDown,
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

  const recentAgents = createMemo(() => {
    return sessions()
      .slice()
      .sort(
        (a, b) =>
          new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      )
      .slice(0, 10) // Increased slightly for dropdown
  })

  const handleAgentClick = (sessionId: string) => {
    track("welcome_dashboard", { action: "agent_click" })
    setActiveThreadId(sessionId)
  }

  const handleContinueMainAgent = () => {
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

  const handleAgentsClick = () => {
    track("welcome_dashboard", { action: "stat_agents" })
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
            hideBar={true}
          />
          <StatCard
            icon={Bot}
            label="Agents"
            value={sessions().length}
            color="emerald"
            onClick={handleAgentsClick}
            hideBar={true}
          />
          <StatCard
            icon={Tags}
            label="Subjects"
            value={subjectTotalCount()}
            color="violet"
            onClick={handleSubjectsClick}
            hideBar={true}
          />
        </div>

        {/* Actions — continue main agent, start new, or view recent */}
        <div class="flex flex-wrap justify-center gap-3">
          <button
            onClick={handleContinueMainAgent}
            class={cn(
              "flex-1 min-w-[160px] max-w-[220px]",
              "flex items-center justify-center gap-1.5 text-sm font-bold px-4 py-2.5 rounded-xl",
              "text-construction-green-text bg-card",
              "shadow-paper border-none ring-1 ring-border",
              "hover:-translate-y-0.5 hover:shadow-lg transition-all cursor-pointer"
            )}
          >
            Continue in main agent
            <ArrowRight class="h-3.5 w-3.5" />
          </button>

          <DropdownMenu>
            <DropdownMenuTrigger
              class={cn(
                "flex-1 min-w-[160px] max-w-[220px]",
                "flex items-center justify-center gap-1.5 text-sm font-bold px-4 py-2.5 rounded-xl",
                "text-construction-green-text bg-card",
                "shadow-paper border-none ring-1 ring-border",
                "hover:-translate-y-0.5 hover:shadow-lg transition-all cursor-pointer"
              )}
            >
              Recent Agents
              <ChevronDown class="h-3.5 w-3.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent class="w-56">
              <For each={recentAgents()}>
                {(session) => (
                  <DropdownMenuItem
                    onClick={() => handleAgentClick(session.id)}
                    class="flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <div class="flex items-center gap-2 min-w-0">
                      <Bot class="h-3.5 w-3.5 text-emerald-500/60 shrink-0" />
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
              track("welcome_dashboard", { action: "new_agent" })
              setEditingSession(null)
              modal.createOpenHandler(ModalId.newThread)()
            }}
            class={cn(
              "flex-1 min-w-[160px] max-w-[220px]",
              "flex items-center justify-center gap-1.5 text-sm font-bold px-4 py-2.5 rounded-xl",
              "text-construction-green-text bg-card",
              "shadow-paper border-none ring-1 ring-border",
              "hover:-translate-y-0.5 hover:shadow-lg transition-all cursor-pointer"
            )}
          >
            <Plus class="h-3.5 w-3.5" />
            New agent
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
                    "bg-card shadow-paper border-none ring-1 ring-border",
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
    border: "border-none shadow-paper ring-1 ring-border",
    bg: "bg-card",
    hoverBg: "hover:-translate-y-0.5 hover:shadow-lg",
    icon: "text-white",
    iconBg: "bg-[#dd776d]",
    accent: "bg-[#dd776d]",
    value: "text-construction-red-text",
  },
  emerald: {
    border: "border-none shadow-paper ring-1 ring-border",
    bg: "bg-card",
    hoverBg: "hover:-translate-y-0.5 hover:shadow-lg",
    icon: "text-white",
    iconBg: "bg-[#79bd82]",
    accent: "bg-[#79bd82]",
    value: "text-construction-green-text",
  },
  violet: {
    border: "border-none shadow-paper ring-1 ring-border",
    bg: "bg-card",
    hoverBg: "hover:-translate-y-0.5 hover:shadow-lg",
    icon: "text-white",
    iconBg: "bg-[#c8bbe6]",
    accent: "bg-[#c8bbe6]",
    value: "text-construction-purple-text",
  },
} as const

interface StatCardProps {
  icon: Component<{ class?: string }>
  label: string
  value: number
  color: keyof typeof COLOR_MAP
  onClick: () => void
  hideBar?: boolean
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
        "rounded-2xl overflow-hidden text-left cursor-pointer",
        "transition-all duration-200",
        colors().border,
        colors().bg,
        colors().hoverBg
      )}
      aria-label={`${formatCount(props.value)} ${props.label}`}
    >
      {!props.hideBar && <div class={cn("h-1 w-full", colors().accent)} />}
      <div class="p-4 flex items-center gap-3">
        <div
          class={cn(
            "p-2.5 rounded-xl shadow-sm shrink-0",
            colors().iconBg,
            colors().icon
          )}
        >
          <Icon class="h-5 w-5" />
        </div>
        <div class="min-w-0 flex-1">
          <div
            class={cn("text-lg font-bold leading-none mb-0.5", colors().value)}
          >
            {formatCount(props.value)}
          </div>
          <div class="text-[10px] text-muted-foreground font-bold tracking-widest truncate">
            {props.label}
          </div>
        </div>
      </div>
    </button>
  )
}

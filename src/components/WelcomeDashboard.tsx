import {
  ArrowRight,
  Brain,
  Hash,
  MessageSquare,
  MessagesSquare,
  Plus,
  Sparkles,
  Tags,
} from "lucide-solid"
import { Component, createMemo, For, Show } from "solid-js"
import { Badge } from "@/components/ui/badge"
import { useComposeContext } from "@/contexts/ComposeContext"
import { useAuth } from "@/hooks/useAuth"
import { useMemoryCount } from "@/hooks/useMemoryCount"
import { setRequestedDashboardView } from "@/hooks/useHomeScreen"
import { ModalId, useModal } from "@/hooks/useModal"
import { useSettingsSidebar } from "@/hooks/useSettingsSidebar"
import { useSubjectViewer } from "@/hooks/useSubjectViewer"
import { useThreads } from "@/hooks/useThreads"
import { useTopSubjects } from "@/hooks/useTopSubjects"
import { useUser } from "@/hooks/useUser"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"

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
  const {
    subjects,
    totalCount: subjectTotalCount,
    isLoading: subjectsLoading,
  } = useTopSubjects()
  const { viewSubject } = useSubjectViewer()
  const { setMobileDrawerOpen } = useSettingsSidebar()
  const compose = useComposeContext()

  const firstName = createMemo(() => {
    if (userQuery.isLoading) return ""
    // Priority: 1) explicit preferred name set in Ditto settings
    //           2) current Google / OAuth display name (always fresh)
    //           3) backend first_name (may be stale from account creation)
    const preferredName = userQuery.data?.preferences?.preferredName?.trim()
    if (preferredName) return preferredName
    return user()?.displayName?.split(" ")[0] || userQuery.data?.firstName || ""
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
      .slice(0, 6)
  })

  const topSubjectsList = createMemo(() => {
    return subjects().slice(0, 12)
  })

  const handleThreadClick = (sessionId: string) => {
    track("welcome_dashboard", { action: "thread_click" })
    setActiveThreadId(sessionId)
  }

  const handleContinueMainThread = () => {
    track("welcome_dashboard", { action: "continue_main" })
    props.onDismiss()
  }

  const handleSubjectClick = (subject: {
    id: string
    subjectText: string
    description?: string | null
  }) => {
    track("welcome_dashboard", { action: "subject_click" })
    viewSubject({
      id: subject.id,
      name: subject.subjectText,
      description: subject.description,
    })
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
            src="/icons/round/ditto-avatar-192x192.png"
            alt=""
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

        {/* Actions — continue main thread or start new */}
        <div class="flex justify-center gap-3">
          <button
            onClick={handleContinueMainThread}
            class={cn(
              "flex items-center gap-1.5 text-sm font-medium px-4 py-2 rounded-lg",
              "text-emerald-600 dark:text-emerald-400",
              "hover:bg-emerald-100/60 dark:hover:bg-emerald-900/30",
              "border border-emerald-500/20 dark:border-emerald-500/15",
              "transition-colors cursor-pointer"
            )}
          >
            Continue in main thread
            <ArrowRight class="h-3.5 w-3.5" />
          </button>
          <button
            onClick={() => {
              track("welcome_dashboard", { action: "new_thread" })
              setEditingSession(null)
              modal.createOpenHandler(ModalId.newThread)()
            }}
            class={cn(
              "flex items-center gap-1.5 text-sm font-medium px-4 py-2 rounded-lg",
              "text-primary",
              "hover:bg-primary/10",
              "border border-primary/20",
              "transition-colors cursor-pointer"
            )}
          >
            <Plus class="h-3.5 w-3.5" />
            New thread
          </button>
        </div>

        {/* Recent Threads */}
        <Show when={recentThreads().length > 0}>
          <section>
            <h2 class="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-3">
              Recent Threads
            </h2>
            <div class="flex gap-2.5 overflow-x-auto pb-2 -mx-1 px-1 scrollbar-none">
              <For each={recentThreads()}>
                {(session) => (
                  <button
                    onClick={() => handleThreadClick(session.id)}
                    class={cn(
                      "flex-shrink-0 w-44 rounded-xl border p-3.5",
                      "border-emerald-500/20 dark:border-emerald-500/15",
                      "bg-emerald-50/50 dark:bg-emerald-950/20",
                      "hover:bg-emerald-100/60 dark:hover:bg-emerald-900/30",
                      "hover:border-emerald-500/40 dark:hover:border-emerald-500/30",
                      "transition-all text-left group cursor-pointer"
                    )}
                  >
                    <div class="flex items-start gap-2 mb-2">
                      <MessageSquare class="h-3.5 w-3.5 text-emerald-600/60 dark:text-emerald-400/60 mt-0.5 shrink-0" />
                      <span class="text-sm font-medium text-foreground truncate leading-tight">
                        {session.title || "Untitled"}
                      </span>
                    </div>
                    <span class="text-xs text-muted-foreground">
                      {formatRelativeTime(session.updatedAt)}
                    </span>
                  </button>
                )}
              </For>
            </div>
          </section>
        </Show>

        {/* Top Subjects */}
        <Show when={!subjectsLoading() && topSubjectsList().length > 0}>
          <section>
            <h2 class="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-3">
              Your Knowledge
            </h2>
            <div class="flex flex-wrap gap-2">
              <For each={topSubjectsList()}>
                {(subject) => (
                  <button
                    onClick={() => handleSubjectClick(subject)}
                    class="group"
                  >
                    <Badge
                      variant="outline"
                      class={cn(
                        "px-3 py-1.5 text-xs cursor-pointer",
                        "border-violet-500/20 dark:border-violet-500/15",
                        "hover:bg-violet-100/60 dark:hover:bg-violet-900/30",
                        "hover:border-violet-500/40 dark:hover:border-violet-500/30",
                        "hover:text-violet-700 dark:hover:text-violet-300",
                        "transition-colors"
                      )}
                    >
                      <Hash class="h-3 w-3 mr-1 text-violet-500/60 dark:text-violet-400/50 group-hover:text-violet-600 dark:group-hover:text-violet-300 transition-colors" />
                      {subject.subjectText}
                      <Show when={subject.pairCount}>
                        <span class="ml-1.5 text-muted-foreground/70 text-[10px]">
                          {subject.pairCount}
                        </span>
                      </Show>
                    </Badge>
                  </button>
                )}
              </For>
            </div>
          </section>
        </Show>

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
                    "rounded-xl border px-4 py-3",
                    "border-amber-500/20 dark:border-amber-500/15",
                    "bg-amber-50/50 dark:bg-amber-950/20",
                    "hover:bg-amber-100/60 dark:hover:bg-amber-900/30",
                    "hover:border-amber-500/40 dark:hover:border-amber-500/30",
                    "transition-all text-left cursor-pointer group"
                  )}
                >
                  <div class="flex items-center gap-2">
                    <Sparkles class="h-3.5 w-3.5 text-amber-500/70 dark:text-amber-400/60 group-hover:text-amber-600 dark:group-hover:text-amber-300 transition-colors shrink-0" />
                    <span class="text-sm text-foreground">{item.label}</span>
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
    border: "border-cyan-500/20 dark:border-cyan-500/15",
    bg: "bg-cyan-50/50 dark:bg-cyan-950/20",
    hoverBg: "hover:bg-cyan-100/60 dark:hover:bg-cyan-900/30",
    hoverBorder: "hover:border-cyan-500/40 dark:hover:border-cyan-500/30",
    icon: "text-cyan-600 dark:text-cyan-400",
    value: "text-cyan-700 dark:text-cyan-300",
  },
  emerald: {
    border: "border-emerald-500/20 dark:border-emerald-500/15",
    bg: "bg-emerald-50/50 dark:bg-emerald-950/20",
    hoverBg: "hover:bg-emerald-100/60 dark:hover:bg-emerald-900/30",
    hoverBorder: "hover:border-emerald-500/40 dark:hover:border-emerald-500/30",
    icon: "text-emerald-600 dark:text-emerald-400",
    value: "text-emerald-700 dark:text-emerald-300",
  },
  violet: {
    border: "border-violet-500/20 dark:border-violet-500/15",
    bg: "bg-violet-50/50 dark:bg-violet-950/20",
    hoverBg: "hover:bg-violet-100/60 dark:hover:bg-violet-900/30",
    hoverBorder: "hover:border-violet-500/40 dark:hover:border-violet-500/30",
    icon: "text-violet-600 dark:text-violet-400",
    value: "text-violet-700 dark:text-violet-300",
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
        "rounded-xl border px-4 py-3 text-center cursor-pointer",
        "transition-all",
        colors().border,
        colors().bg,
        colors().hoverBg,
        colors().hoverBorder
      )}
      aria-label={`${formatCount(props.value)} ${props.label}`}
    >
      <Icon class={cn("h-4 w-4 mx-auto mb-1.5", colors().icon)} />
      <div
        class={cn("text-lg font-semibold leading-none mb-0.5", colors().value)}
      >
        {formatCount(props.value)}
      </div>
      <div class="text-[10px] text-muted-foreground uppercase tracking-wide">
        {props.label}
      </div>
    </button>
  )
}

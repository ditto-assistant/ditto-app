import {
  Brain,
  Hash,
  MessageSquare,
  MessagesSquare,
  Sparkles,
  Tags,
} from "lucide-solid"
import { Component, createMemo, For, Show } from "solid-js"
import { Badge } from "@/components/ui/badge"
import { useComposeContext } from "@/contexts/ComposeContext"
import { useAuth } from "@/hooks/useAuth"
import { useMemoryCount } from "@/hooks/useMemoryCount"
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
  const { count: memoryCount } = useMemoryCount()
  const { sessions, setActiveThreadId } = useThreads()
  const { subjects, isLoading: subjectsLoading } = useTopSubjects()
  const { viewSubject } = useSubjectViewer()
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
      .slice(0, 6)
  })

  const topSubjectsList = createMemo(() => {
    return subjects().slice(0, 12)
  })

  const handleThreadClick = (sessionId: string) => {
    track("welcome_dashboard", { action: "thread_click" })
    setActiveThreadId(sessionId)
  }

  const handleSubjectClick = (subject: { id: string; subjectText: string }) => {
    track("welcome_dashboard", { action: "subject_click" })
    viewSubject({ id: subject.id, name: subject.subjectText })
  }

  const handlePromptClick = (label: string, prompt: string) => {
    if (compose.isWaitingForResponse()) return
    track("welcome_dashboard", { action: "prompt_click", label })
    props.onDismiss()
    compose.setMessage(prompt)
    compose.handleSubmit()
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
          <StatCard icon={Brain} label="Memories" value={memoryCount} />
          <StatCard
            icon={MessagesSquare}
            label="Threads"
            value={sessions().length}
          />
          <StatCard icon={Tags} label="Subjects" value={subjects().length} />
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
                      "flex-shrink-0 w-44 rounded-xl border border-border/60 p-3.5",
                      "bg-card/50 hover:bg-card hover:border-border",
                      "transition-all text-left group cursor-pointer"
                    )}
                  >
                    <div class="flex items-start gap-2 mb-2">
                      <MessageSquare class="h-3.5 w-3.5 text-muted-foreground mt-0.5 shrink-0" />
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
                        "hover:bg-primary/10 hover:border-primary/30 hover:text-primary",
                        "transition-colors"
                      )}
                    >
                      <Hash class="h-3 w-3 mr-1 text-muted-foreground group-hover:text-primary transition-colors" />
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
                    "rounded-xl border border-border/60 px-4 py-3",
                    "bg-card/50 hover:bg-card hover:border-border",
                    "transition-all text-left cursor-pointer group"
                  )}
                >
                  <div class="flex items-center gap-2">
                    <Sparkles class="h-3.5 w-3.5 text-muted-foreground group-hover:text-primary transition-colors shrink-0" />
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

interface StatCardProps {
  icon: Component<{ class?: string }>
  label: string
  value: number
}

const StatCard: Component<StatCardProps> = (props) => {
  const Icon = props.icon
  const formatCount = (n: number): string => {
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
    if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`
    return n.toString()
  }

  return (
    <div
      class={cn(
        "rounded-xl border border-border/60 px-4 py-3",
        "bg-card/50 text-center"
      )}
    >
      <Icon class="h-4 w-4 text-muted-foreground mx-auto mb-1.5" />
      <div class="text-lg font-semibold text-foreground leading-none mb-0.5">
        {formatCount(props.value)}
      </div>
      <div class="text-[10px] text-muted-foreground uppercase tracking-wide">
        {props.label}
      </div>
    </div>
  )
}

import { createSignal, onCleanup, Show } from "solid-js"
import {
  Clock,
  HelpCircle,
  Pause,
  Play,
  Send,
  StopCircle,
  Trash2,
} from "lucide-solid"
import {
  type AgentJob,
  pauseAgentJob,
  resumeAgentJob,
  sendAgentJobMessage,
} from "@/api/agentJobs"
import { useAuth } from "@/hooks/useAuth"
import { cn } from "@/lib/utils"
import { StatusBadge } from "./StatusBadge"

interface AgentJobCardProps {
  job: AgentJob
  selected?: boolean
  onClick: () => void
  onDelete: (jobId: string) => Promise<void>
  onCancel: (jobId: string) => Promise<void>
}

function relativeTime(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime()
  const seconds = Math.floor(diff / 1000)
  if (seconds < 60) return "just now"
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  return `${days}d ago`
}

function truncatePrompt(prompt: string, max = 120): string {
  if (prompt.length <= max) return prompt
  return prompt.slice(0, max) + "..."
}

// Live countdown of the agent's remaining run time. The wall-clock timeout keeps
// ticking even while paused, so this always counts down for a running job.
function TimeRemaining(props: { startISO: string; timeoutSeconds: number }) {
  const [now, setNow] = createSignal(Date.now())
  const timer = setInterval(() => setNow(Date.now()), 1000)
  onCleanup(() => clearInterval(timer))
  const remaining = () => {
    const start = new Date(props.startISO).getTime()
    return Math.max(
      0,
      props.timeoutSeconds - Math.floor((now() - start) / 1000)
    )
  }
  const label = () => {
    const r = remaining()
    const m = Math.floor(r / 60)
    const s = r % 60
    return `${m}:${String(s).padStart(2, "0")}`
  }
  return (
    <span
      class={cn(
        "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium tabular-nums",
        remaining() <= 60
          ? "bg-amber-400/15 text-amber-400"
          : "bg-muted text-muted-foreground"
      )}
      title="Time remaining"
    >
      <Clock class="h-3 w-3" />
      {label()}
    </span>
  )
}

export function AgentJobCard(props: AgentJobCardProps) {
  const { user } = useAuth()
  const [acting, setActing] = createSignal(false)
  const [paused, setPaused] = createSignal(false)
  const [message, setMessage] = createSignal("")
  const [askMode, setAskMode] = createSignal(false)
  const [sending, setSending] = createSignal(false)

  const isRunning = () =>
    props.job.status === "running" || props.job.status === "pending"
  // Live controls (message/pause) need an actually-running agent.
  const isLive = () => props.job.status === "running"
  const startISO = () => props.job.startedAt ?? props.job.createdAt

  const stop = (e: Event) => {
    e.stopPropagation()
    e.preventDefault()
  }

  const handleAction = async (
    e: MouseEvent,
    action: (id: string) => Promise<void>
  ) => {
    stop(e)
    if (acting()) return
    setActing(true)
    try {
      await action(props.job.id)
    } finally {
      setActing(false)
    }
  }

  const handlePauseResume = async (e: MouseEvent) => {
    stop(e)
    const uid = user()?.uid
    if (!uid || acting()) return
    setActing(true)
    const next = !paused()
    try {
      if (next) await pauseAgentJob(uid, props.job.id)
      else await resumeAgentJob(uid, props.job.id)
      setPaused(next)
    } finally {
      setActing(false)
    }
  }

  const handleSend = async (e: Event) => {
    stop(e)
    const uid = user()?.uid
    const text = message().trim()
    if (!uid || !text || sending()) return
    setSending(true)
    try {
      await sendAgentJobMessage(
        uid,
        props.job.id,
        text,
        askMode() ? "ask" : "steer"
      )
      setMessage("")
    } finally {
      setSending(false)
    }
  }

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={props.onClick}
      onKeyDown={(e) => e.key === "Enter" && props.onClick()}
      class={cn(
        "group w-full cursor-pointer rounded-xl border border-white/[0.08] p-4 text-left transition-colors",
        props.selected
          ? "bg-white/[0.04] ring-1 ring-primary/50"
          : "hover:bg-white/[0.03]"
      )}
    >
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <StatusBadge status={props.job.status} />
          <Show when={isLive() && paused()}>
            <span class="rounded-md bg-sky-400/15 px-1.5 py-0.5 text-[10px] font-medium text-sky-400">
              Paused
            </span>
          </Show>
        </div>
        <div class="flex items-center gap-1.5">
          <Show when={isLive()}>
            <TimeRemaining
              startISO={startISO()}
              timeoutSeconds={props.job.timeoutSeconds}
            />
            <button
              type="button"
              onClick={handlePauseResume}
              disabled={acting()}
              class="flex h-6 w-6 items-center justify-center rounded-md text-sky-400 transition-all hover:bg-sky-400/15"
              title={paused() ? "Resume" : "Pause"}
            >
              <Show when={paused()} fallback={<Pause class="h-3.5 w-3.5" />}>
                <Play class="h-3.5 w-3.5" />
              </Show>
            </button>
          </Show>
          <Show when={isRunning()}>
            <button
              type="button"
              onClick={(e) => handleAction(e, props.onCancel)}
              disabled={acting()}
              class="flex h-6 w-6 items-center justify-center rounded-md text-amber-400 opacity-0 transition-all hover:bg-amber-400/15 group-hover:opacity-100"
              title="Stop"
            >
              <StopCircle class="h-3.5 w-3.5" />
            </button>
          </Show>
          <button
            type="button"
            onClick={(e) => handleAction(e, props.onDelete)}
            disabled={acting()}
            class="flex h-6 w-6 items-center justify-center rounded-md text-red-400 opacity-0 transition-all hover:bg-red-400/15 group-hover:opacity-100"
            title="Delete"
          >
            <Trash2 class="h-3.5 w-3.5" />
          </button>
          <span class="text-[11px] text-muted-foreground">
            {relativeTime(props.job.createdAt)}
          </span>
        </div>
      </div>
      <p class="mt-2 text-[13px] leading-snug text-foreground/85">
        {truncatePrompt(props.job.prompt)}
      </p>
      <div class="mt-2 flex items-center gap-2">
        <span class="rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
          Ditto Code
        </span>
      </div>

      {/* Live message + /ask controls — shown only for the selected running job */}
      <Show when={props.selected && isLive()}>
        <div class="mt-3 flex items-center gap-1.5" onClick={stop}>
          <button
            type="button"
            onClick={(e) => {
              stop(e)
              setAskMode((v) => !v)
            }}
            class={cn(
              "flex h-8 shrink-0 items-center gap-1 rounded-md px-2 text-[11px] font-medium transition-colors",
              askMode()
                ? "bg-primary/15 text-primary"
                : "bg-muted text-muted-foreground hover:text-foreground"
            )}
            title={askMode() ? "Ask mode: answered inline" : "Steer mode"}
          >
            <HelpCircle class="h-3.5 w-3.5" />
            {askMode() ? "Ask" : "Steer"}
          </button>
          <input
            type="text"
            value={message()}
            onInput={(e) => setMessage(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleSend(e)
            }}
            placeholder={
              askMode()
                ? "Ask the agent a question…"
                : "Send guidance to the agent…"
            }
            class="h-8 min-w-0 flex-1 rounded-md border border-white/[0.08] bg-background/60 px-2 text-[12px] outline-none focus-visible:ring-1 focus-visible:ring-primary"
          />
          <button
            type="button"
            onClick={handleSend}
            disabled={sending() || !message().trim()}
            class="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground transition-opacity disabled:opacity-40"
            title="Send"
          >
            <Send class="h-3.5 w-3.5" />
          </button>
        </div>
      </Show>
    </div>
  )
}

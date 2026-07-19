import { createSignal, onCleanup, Show } from "solid-js"
import { Clock, StopCircle, Trash2 } from "lucide-solid"
import type { AgentJob } from "@/api/agentJobs"
import { cn } from "@/lib/utils"
import { StatusBadge } from "./StatusBadge"
import { harnessLabel } from "@/lib/harness"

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

// At-a-glance countdown of the agent's remaining run time. Full live controls
// (message / pause / resume) live in the detail view (AgentJobDetail).
function TimeRemaining(props: { startISO: string; timeoutSeconds: number }) {
  const [now, setNow] = createSignal(Date.now())
  const timer = setInterval(() => setNow(Date.now()), 1000)
  onCleanup(() => clearInterval(timer))
  const remaining = () =>
    Math.max(
      0,
      props.timeoutSeconds -
        Math.floor((now() - new Date(props.startISO).getTime()) / 1000)
    )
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
  const [acting, setActing] = createSignal(false)
  const isRunning = () =>
    props.job.status === "running" || props.job.status === "pending"
  const isLive = () => props.job.status === "running"
  const pipelineLabel = () =>
    props.job.executionKind === "docx"
      ? "DOCX Studio"
      : harnessLabel(props.job.harness)

  const handleAction = async (
    e: MouseEvent,
    action: (id: string) => Promise<void>
  ) => {
    e.stopPropagation()
    e.preventDefault()
    if (acting()) return
    setActing(true)
    try {
      await action(props.job.id)
    } finally {
      setActing(false)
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
        <StatusBadge status={props.job.status} />
        <div class="flex items-center gap-1.5">
          <Show when={isLive()}>
            <TimeRemaining
              startISO={props.job.startedAt ?? props.job.createdAt}
              timeoutSeconds={props.job.timeoutSeconds}
            />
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
        {props.job.title?.trim() || truncatePrompt(props.job.prompt)}
      </p>
      <div class="mt-2 flex items-center gap-2">
        <span class="rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
          {pipelineLabel()}
        </span>
      </div>
    </div>
  )
}

import { createSignal, onCleanup, Show } from "solid-js"
import { Clock, StopCircle, Trash2 } from "lucide-solid"
import type { AgentJob } from "@/api/agentJobs"
import { msg, useT } from "@/i18n"
import { cn } from "@/lib/utils"
import { StatusBadge } from "./StatusBadge"
import { harnessLabel } from "@/lib/harness"

interface AgentJobCardProps {
  job: AgentJob
  selected?: boolean
  canMutate: boolean
  onClick: () => void
  onDelete: (jobId: string) => Promise<void>
  onCancel: (jobId: string) => Promise<void>
}

function relativeTime(dateStr: string, t: ReturnType<typeof useT>): string {
  const diff = Date.now() - new Date(dateStr).getTime()
  const seconds = Math.floor(diff / 1000)
  if (seconds < 60) return t(msg("just now"))
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return t(msg("{{minutes}}m ago"), { minutes })
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return t(msg("{{hours}}h ago"), { hours })
  const days = Math.floor(hours / 24)
  return t(msg("{{days}}d ago"), { days })
}

function truncatePrompt(prompt: string, max = 120): string {
  if (prompt.length <= max) return prompt
  return prompt.slice(0, max) + "..."
}

// At-a-glance countdown of the agent's remaining run time. Full live controls
// (message / pause / resume) live in the detail view (AgentJobDetail).
function TimeRemaining(props: { startISO: string; timeoutSeconds: number }) {
  const t = useT()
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
          ? "bg-[color-mix(in_oklch,var(--v2-warning,var(--status-warning))_10%,var(--card))] text-[var(--v2-warning,var(--status-warning))]"
          : "bg-muted text-muted-foreground"
      )}
      title={t(msg("Time remaining"))}
    >
      <Clock class="h-3 w-3" />
      {label()}
    </span>
  )
}

export function AgentJobCard(props: AgentJobCardProps) {
  const t = useT()
  const [acting, setActing] = createSignal(false)
  const isRunning = () =>
    props.job.status === "running" || props.job.status === "pending"
  const isLive = () => props.job.status === "running"
  const pipelineLabel = () =>
    props.job.executionKind === "docx"
      ? t(msg("DOCX Studio"))
      : harnessLabel(props.job.harness)

  const handleAction = async (action: (id: string) => Promise<void>) => {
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
      class={cn(
        "group relative w-full rounded-xl border border-border/60 transition-colors",
        props.selected
          ? "bg-primary/5 ring-1 ring-primary/50"
          : "hover:bg-muted/30"
      )}
    >
      <button
        type="button"
        onClick={props.onClick}
        class="w-full rounded-xl p-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        <div
          class={cn(
            "flex flex-wrap items-center justify-between gap-x-2 gap-y-1",
            props.canMutate && (isRunning() ? "min-h-9 pr-24" : "min-h-9 pr-12")
          )}
        >
          <StatusBadge status={props.job.status} />
          <Show when={isLive()}>
            <TimeRemaining
              startISO={props.job.startedAt ?? props.job.createdAt}
              timeoutSeconds={props.job.timeoutSeconds}
            />
          </Show>
          <span class="shrink-0 whitespace-nowrap text-[11px] text-muted-foreground">
            {relativeTime(props.job.createdAt, t)}
          </span>
        </div>
        <p class="mt-2 text-[13px] leading-snug text-foreground/85">
          {props.job.title?.trim() || truncatePrompt(props.job.prompt)}
        </p>
        <div class="mt-2 flex items-center gap-2">
          <span class="rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
            {pipelineLabel()}
          </span>
        </div>
      </button>
      <Show when={props.canMutate}>
        <div class="absolute right-2 top-2 flex items-center gap-1">
          <Show when={isRunning()}>
            <button
              type="button"
              onClick={() => handleAction(props.onCancel)}
              disabled={acting()}
              class="flex h-11 w-11 items-center justify-center rounded-lg text-[var(--v2-warning,var(--status-warning))]! transition-colors hover:bg-[var(--v2-warning,var(--status-warning))]/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-40"
              aria-label={t(msg("Stop task"))}
            >
              <StopCircle class="h-4 w-4" />
            </button>
          </Show>
          <button
            type="button"
            onClick={() => handleAction(props.onDelete)}
            disabled={acting()}
            class="flex h-11 w-11 items-center justify-center rounded-lg text-[var(--v2-danger,var(--status-danger))]! transition-colors hover:bg-[var(--v2-danger,var(--status-danger))]/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-40"
            aria-label={t(msg("Delete task"))}
          >
            <Trash2 class="h-4 w-4" />
          </button>
        </div>
      </Show>
    </div>
  )
}

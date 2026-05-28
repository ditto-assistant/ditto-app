import { createSignal, Show } from "solid-js"
import { StopCircle, Trash2 } from "lucide-solid"
import type { AgentJob } from "@/api/agentJobs"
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

function backendLabel(job: AgentJob): string {
  return job.executionBackend === "cursor" ? "Cursor Cloud" : "Ditto Code"
}

export function AgentJobCard(props: AgentJobCardProps) {
  const [acting, setActing] = createSignal(false)
  const isRunning = () =>
    props.job.status === "running" || props.job.status === "pending"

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
          {backendLabel(props.job)}
        </span>
        <Show
          when={
            props.job.executionBackend === "cursor" && props.job.cursorStatus
          }
        >
          <span class="rounded-md border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground">
            {props.job.cursorStatus}
          </span>
        </Show>
      </div>
    </div>
  )
}

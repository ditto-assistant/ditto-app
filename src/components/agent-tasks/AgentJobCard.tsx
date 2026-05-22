import type { AgentJob } from "@/api/agentJobs"
import { cn } from "@/lib/utils"
import { StatusBadge } from "./StatusBadge"

interface AgentJobCardProps {
  job: AgentJob
  selected?: boolean
  onClick: () => void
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

export function AgentJobCard(props: AgentJobCardProps) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      class={cn(
        "w-full rounded-xl border border-border p-4 text-left transition-colors",
        props.selected
          ? "bg-muted ring-1 ring-primary/50"
          : "bg-card hover:bg-muted/50"
      )}
    >
      <div class="flex items-center justify-between gap-2">
        <StatusBadge status={props.job.status} />
        <span class="text-[11px] text-muted-foreground">
          {relativeTime(props.job.createdAt)}
        </span>
      </div>
      <p class="mt-2 text-[13px] leading-snug text-foreground/85">
        {truncatePrompt(props.job.prompt)}
      </p>
      <div class="mt-2 flex items-center gap-2">
        <span class="rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
          {props.job.model}
        </span>
      </div>
    </button>
  )
}

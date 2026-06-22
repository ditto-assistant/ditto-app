import type { AgentJobStatus } from "@/api/agentJobs"
import { cn } from "@/lib/utils"

const STATUS_STYLES: Record<
  AgentJobStatus,
  { dot: string; text: string; label: string }
> = {
  awaiting_approval: {
    dot: "bg-blue-400",
    text: "text-blue-400",
    label: "Awaiting approval",
  },
  pending: {
    dot: "bg-muted-foreground",
    text: "text-muted-foreground",
    label: "Pending",
  },
  running: {
    dot: "bg-amber-400 animate-pulse",
    text: "text-amber-400",
    label: "Running",
  },
  completed: {
    dot: "bg-emerald-400",
    text: "text-emerald-400",
    label: "Completed",
  },
  failed: {
    dot: "bg-red-400",
    text: "text-red-400",
    label: "Failed",
  },
  cancelled: {
    dot: "bg-muted-foreground",
    text: "text-muted-foreground",
    label: "Cancelled",
  },
}

interface StatusBadgeProps {
  status: AgentJobStatus
  class?: string
}

export function StatusBadge(props: StatusBadgeProps) {
  const style = () => STATUS_STYLES[props.status]

  return (
    <span
      class={cn(
        "code-workspace-status-label inline-flex items-center gap-1.5 text-[11px] font-semibold",
        style().text,
        props.class
      )}
    >
      <span class={cn("code-workspace-status-dot rounded-full", style().dot)} />
      {style().label}
    </span>
  )
}

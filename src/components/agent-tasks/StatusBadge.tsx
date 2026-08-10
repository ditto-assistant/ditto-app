import type { AgentJobStatus } from "@/api/agentJobs"
import { msg, useT } from "@/i18n"
import { cn } from "@/lib/utils"

const STATUS_STYLES: Record<
  AgentJobStatus,
  { dot: string; text: string; bg: string; label: string }
> = {
  awaiting_approval: {
    dot: "bg-blue-400",
    text: "text-blue-400",
    bg: "bg-blue-400/10",
    label: msg("Awaiting approval"),
  },
  pending: {
    dot: "bg-muted-foreground",
    text: "text-muted-foreground",
    bg: "bg-muted/50",
    label: msg("Pending"),
  },
  running: {
    dot: "bg-amber-400 animate-pulse",
    text: "text-amber-400",
    bg: "bg-amber-400/10",
    label: msg("Running"),
  },
  completed: {
    dot: "bg-emerald-400",
    text: "text-emerald-400",
    bg: "bg-emerald-400/10",
    label: msg("Completed"),
  },
  failed: {
    dot: "bg-red-400",
    text: "text-red-400",
    bg: "bg-red-400/10",
    label: msg("Failed"),
  },
  cancelled: {
    dot: "bg-muted-foreground",
    text: "text-muted-foreground",
    bg: "bg-muted/50",
    label: msg("Cancelled"),
  },
}

interface StatusBadgeProps {
  status: AgentJobStatus
  class?: string
}

export function StatusBadge(props: StatusBadgeProps) {
  const t = useT()
  const style = () => STATUS_STYLES[props.status]

  return (
    <span
      class={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium",
        style().bg,
        style().text,
        props.class
      )}
    >
      <span class={cn("h-1.5 w-1.5 rounded-full", style().dot)} />
      {t(style().label)}
    </span>
  )
}

import type { AgentJobStatus } from "@/api/agentJobs"
import { msg, useT } from "@/i18n"
import { cn } from "@/lib/utils"

/** A part of a multi-step task can also end without ever having had a job. */
export type TaskPartStatus = AgentJobStatus | "not_started"

const STATUS_STYLES: Record<
  TaskPartStatus,
  { dot: string; text: string; bg: string; label: string }
> = {
  awaiting_approval: {
    dot: "bg-foreground",
    text: "text-foreground",
    bg: "bg-muted",
    label: msg("Awaiting approval"),
  },
  pending: {
    dot: "bg-muted-foreground",
    text: "text-muted-foreground",
    bg: "bg-muted/50",
    label: msg("Pending"),
  },
  running: {
    dot: "bg-[var(--app-warning,var(--status-warning))] animate-pulse",
    text: "text-[var(--app-warning,var(--status-warning))]",
    bg: "bg-[color-mix(in_oklch,var(--app-warning,var(--status-warning))_10%,var(--card))]",
    label: msg("Running"),
  },
  completed: {
    dot: "bg-[var(--app-positive,var(--status-positive))]",
    text: "text-[var(--app-positive,var(--status-positive))]",
    bg: "bg-[color-mix(in_oklch,var(--app-positive,var(--status-positive))_10%,var(--card))]",
    label: msg("Completed"),
  },
  failed: {
    dot: "bg-[var(--app-danger,var(--status-danger))]",
    text: "text-[var(--app-danger,var(--status-danger))]",
    bg: "bg-[color-mix(in_oklch,var(--app-danger,var(--status-danger))_10%,var(--card))]",
    label: msg("Failed"),
  },
  cancelled: {
    dot: "bg-muted-foreground",
    text: "text-muted-foreground",
    bg: "bg-muted/50",
    label: msg("Cancelled"),
  },
  not_started: {
    dot: "bg-muted-foreground",
    text: "text-muted-foreground",
    bg: "bg-muted/50",
    label: msg("Not started"),
  },
}

interface StatusBadgeProps {
  status: TaskPartStatus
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

import { createSignal, Show } from "solid-js"
import { Layers, StopCircle } from "lucide-solid"
import type { AgentWorkflow, AgentWorkflowStatus } from "@/api/agentWorkflows"
import { isWorkflowRunning } from "@/hooks/useAgentWorkflows"
import { msg, Plural, T, useT, Var } from "@/i18n"
import { cn } from "@/lib/utils"

interface AgentWorkflowCardProps {
  workflow: AgentWorkflow
  selected?: boolean
  canMutate: boolean
  onClick: () => void
  onCancel: (workflowId: string) => Promise<void>
}

const WORKFLOW_STATUS_STYLES: Record<
  AgentWorkflowStatus,
  { dot: string; text: string; bg: string; label: string }
> = {
  planning: {
    dot: "bg-muted-foreground animate-pulse",
    text: "text-muted-foreground",
    bg: "bg-muted/50",
    label: msg("Planning"),
  },
  awaiting_approval: {
    dot: "bg-foreground",
    text: "text-foreground",
    bg: "bg-muted",
    label: msg("Awaiting approval"),
  },
  fanning_out: {
    dot: "bg-[var(--v2-warning,var(--status-warning))] animate-pulse",
    text: "text-[var(--v2-warning,var(--status-warning))]",
    bg: "bg-[color-mix(in_oklch,var(--v2-warning,var(--status-warning))_10%,var(--card))]",
    label: msg("Starting workers"),
  },
  running: {
    dot: "bg-[var(--v2-warning,var(--status-warning))] animate-pulse",
    text: "text-[var(--v2-warning,var(--status-warning))]",
    bg: "bg-[color-mix(in_oklch,var(--v2-warning,var(--status-warning))_10%,var(--card))]",
    label: msg("Running"),
  },
  synthesizing: {
    dot: "bg-foreground animate-pulse",
    text: "text-foreground",
    bg: "bg-muted",
    label: msg("Synthesizing"),
  },
  completed: {
    dot: "bg-[var(--v2-positive,var(--status-positive))]",
    text: "text-[var(--v2-positive,var(--status-positive))]",
    bg: "bg-[color-mix(in_oklch,var(--v2-positive,var(--status-positive))_10%,var(--card))]",
    label: msg("Completed"),
  },
  failed: {
    dot: "bg-[var(--v2-danger,var(--status-danger))]",
    text: "text-[var(--v2-danger,var(--status-danger))]",
    bg: "bg-[color-mix(in_oklch,var(--v2-danger,var(--status-danger))_10%,var(--card))]",
    label: msg("Failed"),
  },
  cancelled: {
    dot: "bg-muted-foreground",
    text: "text-muted-foreground",
    bg: "bg-muted/50",
    label: msg("Cancelled"),
  },
}

export function WorkflowStatusBadge(props: { status: AgentWorkflowStatus }) {
  const t = useT()
  const style = () => WORKFLOW_STATUS_STYLES[props.status]
  return (
    <span
      class={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium",
        style().bg,
        style().text
      )}
    >
      <span class={cn("h-1.5 w-1.5 rounded-full", style().dot)} />
      {t(style().label)}
    </span>
  )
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

function truncate(s: string, max = 140): string {
  if (s.length <= max) return s
  return s.slice(0, max) + "..."
}

function formatCost(millicents: number): string {
  if (!Number.isFinite(millicents) || millicents <= 0) return "$0.00"
  return `$${(millicents / 100_000).toFixed(4)}`
}

export function AgentWorkflowCard(props: AgentWorkflowCardProps) {
  const t = useT()
  const [acting, setActing] = createSignal(false)
  const subtaskCount = () => props.workflow.plan?.subTasks?.length ?? 0
  const isRunning = () => isWorkflowRunning(props.workflow.status)

  const handleCancel = async () => {
    if (acting()) return
    setActing(true)
    try {
      await props.onCancel(props.workflow.id)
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
            isRunning() && props.canMutate && "min-h-9 pr-12"
          )}
        >
          <div class="flex min-w-0 items-center gap-2">
            <Layers class="h-3.5 w-3.5 shrink-0 text-primary" />
            <WorkflowStatusBadge status={props.workflow.status} />
          </div>
          <span class="shrink-0 whitespace-nowrap text-[11px] text-muted-foreground">
            {relativeTime(props.workflow.createdAt, t)}
          </span>
        </div>
        <p class="mt-2 text-[13px] leading-snug text-foreground/85">
          {truncate(props.workflow.goal)}
        </p>
        <div class="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
          <span class="rounded-md bg-primary/10 px-1.5 py-0.5 font-medium text-primary">
            <T>Workflow</T>
          </span>
          <Show when={subtaskCount() > 0}>
            <span>
              <Plural
                n={subtaskCount()}
                one="{n} sub-agent"
                other="{n} sub-agents"
              />
            </span>
          </Show>
          <span>
            <Show
              when={props.workflow.actualMillicents > 0}
              fallback={t(msg("est. {{cost}}"), {
                cost: formatCost(props.workflow.estimatedMillicents),
              })}
            >
              <T>
                <Var>{formatCost(props.workflow.actualMillicents)}</Var> spent
              </T>
            </Show>
          </span>
        </div>
      </button>
      <Show when={isRunning() && props.canMutate}>
        <button
          type="button"
          onClick={handleCancel}
          disabled={acting()}
          class="absolute right-2 top-2 flex h-11 w-11 items-center justify-center rounded-lg text-[var(--v2-warning,var(--status-warning))]! transition-colors hover:bg-[var(--v2-warning,var(--status-warning))]/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-40"
          aria-label={t(msg("Cancel workflow"))}
        >
          <StopCircle class="h-4 w-4" />
        </button>
      </Show>
    </div>
  )
}

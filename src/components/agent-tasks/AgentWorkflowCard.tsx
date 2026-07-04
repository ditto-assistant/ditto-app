import { createSignal, Show } from "solid-js"
import { Layers, StopCircle } from "lucide-solid"
import type { AgentWorkflow, AgentWorkflowStatus } from "@/api/agentWorkflows"
import { isWorkflowRunning } from "@/hooks/useAgentWorkflows"
import { cn } from "@/lib/utils"

interface AgentWorkflowCardProps {
  workflow: AgentWorkflow
  selected?: boolean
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
    label: "Planning",
  },
  awaiting_approval: {
    dot: "bg-(--chart-5)",
    text: "text-(--chart-5)",
    bg: "bg-(--chart-5)/10",
    label: "Awaiting approval",
  },
  fanning_out: {
    dot: "bg-(--status-warning) animate-pulse",
    text: "text-(--status-warning)",
    bg: "bg-(--status-warning)/10",
    label: "Starting workers",
  },
  running: {
    dot: "bg-(--status-warning) animate-pulse",
    text: "text-(--status-warning)",
    bg: "bg-(--status-warning)/10",
    label: "Running",
  },
  synthesizing: {
    dot: "bg-(--chart-2) animate-pulse",
    text: "text-(--chart-2)",
    bg: "bg-(--chart-2)/10",
    label: "Synthesizing",
  },
  completed: {
    dot: "bg-(--status-positive)",
    text: "text-(--status-positive)",
    bg: "bg-(--status-positive)/10",
    label: "Completed",
  },
  failed: {
    dot: "bg-red-400",
    text: "text-red-400",
    bg: "bg-red-400/10",
    label: "Failed",
  },
  cancelled: {
    dot: "bg-muted-foreground",
    text: "text-muted-foreground",
    bg: "bg-muted/50",
    label: "Cancelled",
  },
}

export function WorkflowStatusBadge(props: { status: AgentWorkflowStatus }) {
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
      {style().label}
    </span>
  )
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

function truncate(s: string, max = 140): string {
  if (s.length <= max) return s
  return s.slice(0, max) + "..."
}

function formatCost(millicents: number): string {
  if (!Number.isFinite(millicents) || millicents <= 0) return "$0.00"
  return `$${(millicents / 100_000).toFixed(4)}`
}

export function AgentWorkflowCard(props: AgentWorkflowCardProps) {
  const [acting, setActing] = createSignal(false)
  const subtaskCount = () => props.workflow.plan?.subTasks?.length ?? 0
  const isRunning = () => isWorkflowRunning(props.workflow.status)

  const handleCancel = async (e: MouseEvent) => {
    e.stopPropagation()
    e.preventDefault()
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
      role="button"
      tabIndex={0}
      onClick={props.onClick}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault()
          props.onClick()
        }
      }}
      class={cn(
        "group w-full cursor-pointer rounded-xl border border-foreground/[0.08] p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50",
        props.selected
          ? "bg-foreground/[0.04] ring-1 ring-primary/50"
          : "hover:bg-foreground/[0.03]"
      )}
    >
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <Layers class="h-3.5 w-3.5 text-(--chart-5)" />
          <WorkflowStatusBadge status={props.workflow.status} />
        </div>
        <div class="flex items-center gap-1.5">
          <Show when={isRunning()}>
            <button
              type="button"
              onClick={handleCancel}
              disabled={acting()}
              class="flex h-6 w-6 items-center justify-center rounded-md text-(--status-warning) opacity-0 transition-all hover:bg-(--status-warning)/15 group-hover:opacity-100"
              title="Cancel workflow"
            >
              <StopCircle class="h-3.5 w-3.5" />
            </button>
          </Show>
          <span class="text-[11px] text-muted-foreground">
            {relativeTime(props.workflow.createdAt)}
          </span>
        </div>
      </div>
      <p class="mt-2 text-[13px] leading-snug text-foreground/85">
        {truncate(props.workflow.goal)}
      </p>
      <div class="mt-2 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
        <span class="rounded-md bg-(--chart-5)/10 px-1.5 py-0.5 font-medium text-(--chart-5)">
          Workflow
        </span>
        <Show when={subtaskCount() > 0}>
          <span>
            {subtaskCount()} sub-agent{subtaskCount() === 1 ? "" : "s"}
          </span>
        </Show>
        <span>
          <Show
            when={props.workflow.actualMillicents > 0}
            fallback={`est. ${formatCost(props.workflow.estimatedMillicents)}`}
          >
            {formatCost(props.workflow.actualMillicents)} spent
          </Show>
        </span>
      </div>
    </div>
  )
}

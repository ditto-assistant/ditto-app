import { Bot, Pencil, Plug2, Trash2 } from "lucide-solid"
import { createMemo, Show } from "solid-js"
import type { AgentChatQueueSummary } from "@/api/agentChat"
import { Session } from "@/api/sessions"
import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

interface ThreadItemProps {
  session: Session
  isActive: boolean
  /** Visual variant; "external" swaps the default Bot icon for a Plug2 glyph. Defaults to "chat". */
  variant?: "chat" | "external"
  compact?: boolean
  disabled?: boolean
  queueSummary?: AgentChatQueueSummary
  onSwitch: () => void
  onEdit: () => void
  onDelete: () => void
}

export const compactQueueBadgeLabel = (total: number) =>
  total > 9 ? "9+" : String(total)

interface ThreadQueueCounts {
  queued: number
  running: number
  waiting: number
  approvals: number
  total: number
}

export const threadQueueBadgeText = (summary: ThreadQueueCounts) => {
  if (summary.total > 1) return compactQueueBadgeLabel(summary.total)
  if (summary.waiting > 0) return "waiting"
  if (summary.approvals > 0) return "approval"
  if (summary.running > 0) return "running"
  if (summary.queued > 0) return String(summary.queued)
  return ""
}

export function ThreadItem(props: ThreadItemProps) {
  const queueSummary = createMemo(() => {
    const summary = props.queueSummary
    const queued = summary?.queuedCount ?? 0
    const running = summary?.runningCount ?? 0
    const waiting = summary?.waitingCount ?? 0
    const approvals = summary?.pendingPermissionCount ?? 0
    return {
      queued,
      running,
      waiting,
      approvals,
      total: queued + running + waiting + approvals,
    }
  })
  const queueLabel = createMemo(() => {
    const summary = queueSummary()
    if (summary.waiting > 0 || summary.approvals > 0) {
      const parts = []
      if (summary.waiting > 0) parts.push(`${summary.waiting} paused`)
      if (summary.approvals > 0) {
        parts.push(
          `${summary.approvals} ${
            summary.approvals === 1 ? "approval" : "approvals"
          }`
        )
      }
      if (summary.running > 0) parts.push(`${summary.running} running`)
      if (summary.queued > 0) parts.push(`${summary.queued} queued`)
      return parts.join(" / ")
    }
    if (summary.running > 0 && summary.queued > 0) {
      return `${summary.running} running, ${summary.queued} queued`
    }
    if (summary.running > 0) return `${summary.running} running`
    if (summary.queued > 0) return `${summary.queued} queued`
    return ""
  })

  const formatDate = (dateStr: string) => {
    const date = new Date(dateStr)
    const now = new Date()
    const diffMs = now.getTime() - date.getTime()
    const diffMins = Math.floor(diffMs / (1000 * 60))
    if (diffMins < 1) return "Just now"
    if (diffMins < 60) return `${diffMins}m ago`
    const diffHours = Math.floor(diffMs / (1000 * 60 * 60))
    if (diffHours < 24) return `${diffHours}h ago`
    const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24))
    if (diffDays === 1) return "Yesterday"
    if (diffDays < 7) return `${diffDays}d ago`
    return date.toLocaleDateString()
  }

  const renderItem = () => (
    <div
      class={cn(
        "group relative flex items-center cursor-pointer transition-colors rounded-md",
        "hover:bg-muted/60",
        props.compact
          ? "m-auto h-10 w-10 justify-center px-0 py-0"
          : "gap-2 px-3 py-2.5",
        props.isActive && "bg-muted ring-1 ring-border",
        props.disabled &&
          "cursor-not-allowed opacity-45 grayscale hover:bg-transparent"
      )}
      onClick={() => {
        if (props.disabled) return
        props.onSwitch()
      }}
      role="button"
      tabIndex={props.disabled ? -1 : 0}
      onKeyDown={(e) => {
        if (props.disabled) return
        if (e.key === "Enter") props.onSwitch()
      }}
      aria-current={props.isActive ? "true" : undefined}
      aria-disabled={props.disabled ? "true" : undefined}
      aria-label={props.session.title || "Untitled Agent"}
    >
      <Show
        when={props.variant === "external"}
        fallback={
          <Bot
            class={cn(
              props.compact ? "h-[18px] w-[18px]" : "h-3.5 w-3.5",
              "flex-shrink-0 text-muted-foreground",
              props.isActive && "text-primary"
            )}
          />
        }
      >
        <Plug2
          class={cn(
            props.compact ? "h-[18px] w-[18px]" : "h-3.5 w-3.5",
            "flex-shrink-0 text-primary/80",
            props.isActive && "text-primary"
          )}
        />
      </Show>
      <Show when={props.compact && queueSummary().total > 0}>
        <span
          class="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full border border-background bg-primary px-1 text-[9px] font-semibold leading-none text-primary-foreground shadow-sm"
          aria-label={queueLabel()}
          title={queueLabel()}
        >
          {compactQueueBadgeLabel(queueSummary().total)}
        </span>
      </Show>
      <Show when={!props.compact}>
        <div class="flex-1 min-w-0">
          <div class="flex min-w-0 items-center gap-2">
            <div
              class={cn(
                "min-w-0 truncate text-sm",
                props.isActive && "font-medium text-foreground"
              )}
            >
              {props.session.title || "Untitled Agent"}
            </div>
            <Show when={queueSummary().total > 0}>
              <span
                class={cn(
                  "shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-medium leading-none",
                  queueSummary().waiting > 0
                    ? "border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                    : queueSummary().approvals > 0
                      ? "border-primary/30 bg-primary/10 text-primary"
                      : queueSummary().running > 0
                        ? "border-primary/30 bg-primary/10 text-primary"
                        : "border-border bg-muted text-muted-foreground"
                )}
                aria-label={queueLabel()}
                title={queueLabel()}
              >
                {threadQueueBadgeText(queueSummary())}
              </span>
            </Show>
          </div>
          <div class="text-xs text-muted-foreground">
            {queueLabel() || formatDate(props.session.updatedAt)}
          </div>
        </div>
      </Show>
      <div class={cn("flex gap-0.5 shrink-0", props.compact && "hidden")}>
        <Show when={props.variant !== "external"}>
          <Button
            variant="ghost"
            size="icon"
            class="h-6 w-6"
            disabled={props.disabled}
            onClick={(e) => {
              e.stopPropagation()
              if (props.disabled) return
              props.onEdit()
            }}
            aria-label="Edit agent"
          >
            <Pencil class="h-3 w-3" />
          </Button>
        </Show>
        <Button
          variant="ghost"
          size="icon"
          class="h-6 w-6 text-destructive hover:text-destructive"
          disabled={props.disabled}
          onClick={(e) => {
            e.stopPropagation()
            if (props.disabled) return
            props.onDelete()
          }}
          aria-label="Delete agent"
        >
          <Trash2 class="h-3 w-3" />
        </Button>
      </div>
    </div>
  )

  return (
    <Show when={props.compact} fallback={renderItem()}>
      <Tooltip placement="right">
        <TooltipTrigger asChild>{renderItem()}</TooltipTrigger>
        <TooltipContent side="right" gapSize={8}>
          <div class="grid gap-0.5">
            <span>{props.session.title || "Untitled Agent"}</span>
            <Show when={queueLabel()}>
              <span class="text-xs text-muted-foreground">{queueLabel()}</span>
            </Show>
          </div>
        </TooltipContent>
      </Tooltip>
    </Show>
  )
}

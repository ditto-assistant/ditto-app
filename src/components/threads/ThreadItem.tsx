import { Bot, LoaderCircle, Pencil, Plug2, Trash2 } from "lucide-solid"
import { Show } from "solid-js"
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
  queuedCount?: number
  runningCount?: number
  isStreaming?: boolean
  onSwitch: () => void
  onEdit: () => void
  onDelete: () => void
}

export function ThreadItem(props: ThreadItemProps) {
  const title = () => props.session.title || "Untitled Agent"
  const queuedCount = () => props.queuedCount ?? 0
  const isStreaming = () => !!props.isStreaming || (props.runningCount ?? 0) > 0
  const statusLabel = () => {
    if (isStreaming() && queuedCount() > 0) {
      return `Streaming, ${queuedCount()} queued`
    }
    if (isStreaming()) return "Streaming"
    if (queuedCount() > 0) return `${queuedCount()} queued`
    return ""
  }
  const accessibleLabel = () =>
    statusLabel() ? `${title()}, ${statusLabel()}` : title()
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
      aria-label={accessibleLabel()}
    >
      <span class="relative flex shrink-0 items-center justify-center">
        <Show
          when={props.variant === "external"}
          fallback={
            <Bot
              class={cn(
                props.compact ? "h-[18px] w-[18px]" : "h-3.5 w-3.5",
                "text-muted-foreground",
                props.isActive && "text-primary"
              )}
            />
          }
        >
          <Plug2
            class={cn(
              props.compact ? "h-[18px] w-[18px]" : "h-3.5 w-3.5",
              "text-primary/80",
              props.isActive && "text-primary"
            )}
          />
        </Show>
        <Show when={isStreaming()}>
          <span
            class="absolute -right-1 -bottom-1 grid h-3 w-3 place-items-center rounded-full bg-background text-primary"
            aria-label={`${title()} streaming`}
            title="Streaming"
          >
            <LoaderCircle class="h-2.5 w-2.5 animate-spin" />
          </span>
        </Show>
      </span>
      <Show when={!props.compact}>
        <div class="flex-1 min-w-0">
          <div
            class={cn(
              "text-sm truncate",
              props.isActive && "font-medium text-foreground"
            )}
          >
            {title()}
          </div>
          <div class="text-xs text-muted-foreground">
            <Show
              when={statusLabel()}
              fallback={formatDate(props.session.updatedAt)}
            >
              {statusLabel()}
            </Show>
          </div>
        </div>
      </Show>
      <Show when={props.compact && queuedCount() > 0}>
        <span class="absolute right-0 top-0 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] font-medium leading-4 text-primary-foreground">
          {queuedCount()}
        </span>
      </Show>
      <Show when={!props.compact && queuedCount() > 0}>
        <span class="rounded-full bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium leading-none text-primary">
          {queuedCount()}
        </span>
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
          <Show when={statusLabel()} fallback={title()}>
            {title()} - {statusLabel()}
          </Show>
        </TooltipContent>
      </Tooltip>
    </Show>
  )
}

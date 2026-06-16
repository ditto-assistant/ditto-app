import { Archive, Bot, Pin, Plug2, Users } from "lucide-solid"
import { Show } from "solid-js"
import type { Session } from "@/api/sessions"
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
  onSwitch: () => void
  onTogglePinned: () => void
  onArchive: () => void
}

export function ThreadItem(props: ThreadItemProps) {
  const isFriendThread = () => props.session.metadata?.thread_type === "friend"
  const friendUsername = () => props.session.metadata?.friend_username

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
        props.isActive && !isFriendThread() && "bg-muted ring-1 ring-border",
        props.isActive &&
          isFriendThread() &&
          "bg-muted border-l-2 border-teal-500 pl-[10px]",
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
        when={isFriendThread()}
        fallback={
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
        }
      >
        <Users
          class={cn(
            props.compact ? "h-[18px] w-[18px]" : "h-3.5 w-3.5",
            "flex-shrink-0 text-teal-500",
            props.isActive && "text-teal-400"
          )}
        />
      </Show>
      <Show when={!props.compact}>
        <div class="flex-1 min-w-0">
          <div
            class={cn(
              "text-sm truncate",
              props.isActive && "font-medium text-foreground"
            )}
          >
            {props.session.title || "Untitled Agent"}
          </div>
          <div class="text-xs text-muted-foreground flex items-center gap-1.5">
            <Show when={isFriendThread() && friendUsername()}>
              <span class="text-teal-500 font-medium">@{friendUsername()}</span>
              <span class="text-border">·</span>
            </Show>
            {formatDate(props.session.updatedAt)}
          </div>
        </div>
      </Show>
      <div
        class={cn(
          "flex shrink-0 gap-0.5 transition-opacity",
          props.compact && "hidden",
          !props.compact &&
            "md:pointer-events-none md:opacity-0 md:group-hover:pointer-events-auto md:group-hover:opacity-100 md:group-focus-within:pointer-events-auto md:group-focus-within:opacity-100"
        )}
      >
        <Button
          variant="ghost"
          size="icon"
          class={cn(
            "h-6 w-6 text-muted-foreground hover:text-foreground",
            props.session.pinned && "text-primary hover:text-primary"
          )}
          disabled={props.disabled}
          onClick={(e) => {
            e.stopPropagation()
            if (props.disabled) return
            props.onTogglePinned()
          }}
          aria-label={props.session.pinned ? "Unpin agent" : "Pin agent"}
          title={props.session.pinned ? "Unpin agent" : "Pin agent"}
        >
          <Pin class={cn("h-3 w-3", props.session.pinned && "fill-current")} />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          class="h-6 w-6 text-muted-foreground hover:text-foreground"
          disabled={props.disabled}
          onClick={(e) => {
            e.stopPropagation()
            if (props.disabled) return
            props.onArchive()
          }}
          aria-label="Archive agent"
          title="Archive agent"
        >
          <Archive class="h-3 w-3" />
        </Button>
      </div>
    </div>
  )

  return (
    <Show when={props.compact} fallback={renderItem()}>
      <Tooltip placement="right">
        <TooltipTrigger asChild>{renderItem()}</TooltipTrigger>
        <TooltipContent side="right" gapSize={8}>
          {props.session.title || "Untitled Agent"}
        </TooltipContent>
      </Tooltip>
    </Show>
  )
}

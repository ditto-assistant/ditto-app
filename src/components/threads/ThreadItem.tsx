import { MessageSquare, Pencil, Plug2, Trash2 } from "lucide-solid"
import { Show } from "solid-js"
import { Session } from "@/api/sessions"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

interface ThreadItemProps {
  session: Session
  isActive: boolean
  /** Visual variant; "external" swaps the default MessageSquare icon for a Plug2 glyph. Defaults to "chat". */
  variant?: "chat" | "external"
  onSwitch: () => void
  onEdit: () => void
  onDelete: () => void
}

export function ThreadItem(props: ThreadItemProps) {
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

  return (
    <div
      class={cn(
        "group relative flex items-center gap-2 px-3 py-2.5 cursor-pointer transition-colors rounded-md",
        "hover:bg-muted/60",
        props.isActive && "bg-muted border-l-2 border-primary pl-[10px]"
      )}
      onClick={props.onSwitch}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => e.key === "Enter" && props.onSwitch()}
      aria-current={props.isActive ? "true" : undefined}
    >
      <Show
        when={props.variant === "external"}
        fallback={
          <MessageSquare
            class={cn(
              "h-3.5 w-3.5 flex-shrink-0 text-muted-foreground",
              props.isActive && "text-primary"
            )}
          />
        }
      >
        <Plug2
          class={cn(
            "h-3.5 w-3.5 flex-shrink-0 text-cyan-500/80",
            props.isActive && "text-primary"
          )}
        />
      </Show>
      <div class="flex-1 min-w-0">
        <div
          class={cn(
            "text-sm truncate",
            props.isActive && "font-medium text-foreground"
          )}
        >
          {props.session.title || "Untitled Thread"}
        </div>
        <div class="text-xs text-muted-foreground">
          {formatDate(props.session.updatedAt)}
        </div>
      </div>
      <div class="flex gap-0.5 shrink-0">
        <Show when={props.variant !== "external"}>
          <Button
            variant="ghost"
            size="icon"
            class="h-6 w-6"
            onClick={(e) => {
              e.stopPropagation()
              props.onEdit()
            }}
            aria-label="Edit thread"
          >
            <Pencil class="h-3 w-3" />
          </Button>
        </Show>
        <Button
          variant="ghost"
          size="icon"
          class="h-6 w-6 text-destructive hover:text-destructive"
          onClick={(e) => {
            e.stopPropagation()
            props.onDelete()
          }}
          aria-label="Delete thread"
        >
          <Trash2 class="h-3 w-3" />
        </Button>
      </div>
    </div>
  )
}

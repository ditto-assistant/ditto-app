import { MessageSquare, Pencil, Trash2 } from "lucide-solid"
import { Session } from "@/api/sessions"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

interface ThreadItemProps {
  session: Session
  isActive: boolean
  onSwitch: () => void
  onEdit: () => void
  onDelete: () => void
}

export function ThreadItem(props: ThreadItemProps) {
  const formatDate = (dateStr: string) => {
    const date = new Date(dateStr)
    const now = new Date()
    const diffMs = now.getTime() - date.getTime()
    const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24))
    if (diffDays === 0) {
      const diffHours = Math.floor(diffMs / (1000 * 60 * 60))
      if (diffHours === 0) return "Just now"
      return `${diffHours}h ago`
    }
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
      <MessageSquare
        class={cn(
          "h-3.5 w-3.5 flex-shrink-0 text-muted-foreground",
          props.isActive && "text-primary"
        )}
      />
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
      <div
        class={cn(
          "flex gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity",
          "shrink-0"
        )}
      >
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

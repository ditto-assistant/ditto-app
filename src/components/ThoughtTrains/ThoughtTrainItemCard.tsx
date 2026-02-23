import { type Component } from "solid-js"
import {
  Brain,
  GripVertical,
  MessageCircle,
  Plus,
  StickyNote,
  X,
} from "lucide-solid"
import { cn } from "@/lib/utils"

interface ThoughtTrainItemCardProps {
  itemType: "subject" | "memory" | "note"
  label: string
  /** Show add button (source pane) vs remove button (canvas) */
  mode: "source" | "canvas"
  /** Whether this item is already in the active train */
  alreadyAdded?: boolean
  onAdd?: () => void
  onRemove?: () => void
  /** Enable drag */
  draggable?: boolean
  onDragStart?: (e: DragEvent) => void
}

const ThoughtTrainItemCard: Component<ThoughtTrainItemCardProps> = (props) => {
  return (
    <div
      draggable={props.draggable}
      onDragStart={props.onDragStart}
      class={cn(
        "group flex items-center gap-2 px-3 py-2 rounded-lg border border-border text-sm transition-colors",
        props.mode === "source" &&
          !props.alreadyAdded &&
          "hover:bg-muted/50 cursor-grab active:cursor-grabbing",
        props.mode === "source" &&
          props.alreadyAdded &&
          "opacity-50 cursor-default",
        props.mode === "canvas" &&
          "bg-muted/30 hover:bg-muted/50 cursor-grab active:cursor-grabbing"
      )}
    >
      {props.mode === "canvas" && (
        <GripVertical class="h-3.5 w-3.5 text-muted-foreground shrink-0" />
      )}
      {props.itemType === "subject" ? (
        <Brain class="h-3.5 w-3.5 text-emerald-500 shrink-0" />
      ) : props.itemType === "note" ? (
        <StickyNote class="h-3.5 w-3.5 text-amber-500 shrink-0" />
      ) : (
        <MessageCircle class="h-3.5 w-3.5 text-blue-500 shrink-0" />
      )}
      <span class="truncate flex-1 text-foreground">{props.label}</span>
      <span class="text-[10px] text-muted-foreground uppercase shrink-0">
        {props.itemType}
      </span>
      {props.mode === "source" && !props.alreadyAdded && (
        <button
          onClick={(e) => {
            e.stopPropagation()
            props.onAdd?.()
          }}
          class="p-0.5 hover:bg-primary/10 rounded opacity-0 group-hover:opacity-100 transition-opacity"
          aria-label={`Add ${props.label} to thought train`}
        >
          <Plus class="h-3.5 w-3.5 text-primary" />
        </button>
      )}
      {props.mode === "canvas" && (
        <button
          onClick={(e) => {
            e.stopPropagation()
            props.onRemove?.()
          }}
          class="p-0.5 hover:bg-destructive/10 rounded opacity-0 group-hover:opacity-100 transition-opacity"
          aria-label={`Remove ${props.label} from thought train`}
        >
          <X class="h-3.5 w-3.5 text-destructive" />
        </button>
      )}
    </div>
  )
}

export default ThoughtTrainItemCard

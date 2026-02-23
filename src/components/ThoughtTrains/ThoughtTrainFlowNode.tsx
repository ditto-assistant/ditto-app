import { Brain, MessageCircle, StickyNote, X } from "lucide-solid"
import { Handle, type NodeProps } from "@dschz/solid-flow"
import { cn } from "@/lib/utils"

export interface ThoughtTrainNodeData {
  [key: string]: unknown
  itemType: "subject" | "memory" | "note"
  label: string
  itemId: number
  content?: string
  onRemove: (itemId: number) => void
}

export type ThoughtTrainFlowNodeProps = NodeProps<
  ThoughtTrainNodeData,
  "thoughtItem"
>

const nodeIcon = {
  subject: () => <Brain class="h-3.5 w-3.5 text-emerald-500 shrink-0" />,
  memory: () => <MessageCircle class="h-3.5 w-3.5 text-blue-500 shrink-0" />,
  note: () => <StickyNote class="h-3.5 w-3.5 text-amber-500 shrink-0" />,
}

const nodeBadge = {
  subject: "SUB",
  memory: "MEM",
  note: "NOTE",
}

const ThoughtTrainFlowNode = (props: ThoughtTrainFlowNodeProps) => {
  const isNote = () => props.data.itemType === "note"

  return (
    <div
      class={cn(
        "group flex items-center gap-2 px-3 py-2 rounded-lg border border-border bg-background text-sm shadow-sm min-w-[140px]",
        "hover:shadow-md transition-shadow",
        isNote() ? "max-w-[280px]" : "max-w-[220px]"
      )}
    >
      <Handle type="target" position="top" />

      {nodeIcon[props.data.itemType]()}
      <span class="truncate flex-1 text-foreground text-xs">
        {props.data.label}
      </span>
      <span class="text-[9px] text-muted-foreground uppercase shrink-0">
        {nodeBadge[props.data.itemType]}
      </span>
      <button
        onClick={(e) => {
          e.stopPropagation()
          props.data.onRemove(props.data.itemId)
        }}
        class="p-0.5 hover:bg-destructive/10 rounded opacity-0 group-hover:opacity-100 transition-opacity"
        aria-label={`Remove ${props.data.label}`}
      >
        <X class="h-3 w-3 text-destructive" />
      </button>

      <Handle type="source" position="bottom" />
    </div>
  )
}

export default ThoughtTrainFlowNode

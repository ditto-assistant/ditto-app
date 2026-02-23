import { Brain, MessageCircle, X } from "lucide-solid"
import { Handle, type NodeProps } from "@dschz/solid-flow"
import { cn } from "@/lib/utils"

export interface ThoughtTrainNodeData {
  [key: string]: unknown
  itemType: "subject" | "memory"
  label: string
  itemId: number
  onRemove: (itemId: number) => void
}

export type ThoughtTrainFlowNodeProps = NodeProps<
  ThoughtTrainNodeData,
  "thoughtItem"
>

const ThoughtTrainFlowNode = (props: ThoughtTrainFlowNodeProps) => {
  return (
    <div
      class={cn(
        "group flex items-center gap-2 px-3 py-2 rounded-lg border border-border bg-background text-sm shadow-sm min-w-[140px] max-w-[220px]",
        "hover:shadow-md transition-shadow"
      )}
    >
      <Handle type="target" position="top" />

      {props.data.itemType === "subject" ? (
        <Brain class="h-3.5 w-3.5 text-emerald-500 shrink-0" />
      ) : (
        <MessageCircle class="h-3.5 w-3.5 text-blue-500 shrink-0" />
      )}
      <span class="truncate flex-1 text-foreground text-xs">
        {props.data.label}
      </span>
      <span class="text-[9px] text-muted-foreground uppercase shrink-0">
        {props.data.itemType === "subject" ? "SUB" : "MEM"}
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

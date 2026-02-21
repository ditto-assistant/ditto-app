import { Clock, ExternalLink } from "lucide-solid"
import { Component, Show } from "solid-js"
import { ExternalMemory } from "@/api/memories"
import { formatTimestamp } from "@/lib/time"

interface ExternalMemoryListItemProps {
  externalMemory: ExternalMemory
  onClick?: (em: ExternalMemory) => void
  class?: string
}

/**
 * Compact card for displaying an external memory (from MCP save_memory) in a vertical list.
 */
const ExternalMemoryListItem: Component<ExternalMemoryListItemProps> = (
  props
) => {
  const truncatedContent = () => {
    const content = props.externalMemory.content
    return content.length > 150 ? content.substring(0, 150) + "..." : content
  }

  const timestamp = () => formatTimestamp(props.externalMemory.timestamp)

  return (
    <button
      onClick={() => props.onClick?.(props.externalMemory)}
      class={`w-full text-left bg-card border border-cyan-500/20 rounded-lg p-3 hover:border-cyan-500/40 hover:bg-cyan-500/5 transition-all cursor-pointer ${props.class ?? ""}`}
      aria-label={`External memory: ${truncatedContent()}`}
    >
      {/* Source badge */}
      <div class="flex items-center gap-2 mb-1.5">
        <ExternalLink class="h-3.5 w-3.5 text-cyan-500 flex-shrink-0" />
        <span class="text-[10px] font-medium text-cyan-600 dark:text-cyan-400 uppercase tracking-wider">
          {props.externalMemory.source}
        </span>
        <Show when={props.externalMemory.sourceContext}>
          <span class="text-[10px] text-muted-foreground truncate">
            {props.externalMemory.sourceContext}
          </span>
        </Show>
      </div>

      {/* Content */}
      <p class="text-sm text-foreground leading-snug mb-2">
        {truncatedContent()}
      </p>

      {/* Footer */}
      <div class="flex items-center gap-2">
        <Show when={timestamp()}>
          <span class="inline-flex items-center gap-1 text-[10px] text-muted-foreground">
            <Clock class="h-3 w-3" />
            {timestamp()}
          </span>
        </Show>
        <Show when={props.externalMemory.similarity != null}>
          <span class="text-[10px] text-cyan-500 font-mono">
            {((props.externalMemory.similarity ?? 0) * 100).toFixed(0)}% match
          </span>
        </Show>
      </div>
    </button>
  )
}

export default ExternalMemoryListItem

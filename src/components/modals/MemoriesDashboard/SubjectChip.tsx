import { Component, Show } from "solid-js"

interface SubjectChipProps {
  name: string
  count?: number
  similarity?: number
  onClick?: () => void
  class?: string
}

/**
 * A small clickable badge for displaying a subject.
 * Used in the home view (top subjects row), search results, and memory list items.
 */
const SubjectChip: Component<SubjectChipProps> = (props) => {
  return (
    <button
      onClick={(e) => {
        e.stopPropagation()
        props.onClick?.()
      }}
      class={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-colors border border-amber-500/15 bg-amber-500/10 hover:bg-amber-500/20 hover:border-amber-500/30 text-amber-700 dark:text-amber-400 cursor-pointer ${props.class ?? ""}`}
      aria-label={`View subject: ${props.name}`}
    >
      <span class="truncate max-w-[160px]">{props.name}</span>
      <Show when={props.count != null}>
        <span class="text-amber-600/70 dark:text-amber-500/70 font-mono text-[10px]">
          {props.count}
        </span>
      </Show>
      <Show when={props.similarity != null}>
        <span class="text-amber-600/70 dark:text-amber-500/70 font-mono text-[10px]">
          {((props.similarity ?? 0) * 100).toFixed(0)}%
        </span>
      </Show>
    </button>
  )
}

export default SubjectChip

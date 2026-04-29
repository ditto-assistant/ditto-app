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
      class={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-colors border border-primary/15 bg-primary/5 hover:bg-primary/10 hover:border-primary/25 text-primary cursor-pointer ${props.class ?? ""}`}
      aria-label={`View subject: ${props.name}`}
    >
      <span class="truncate max-w-[160px]">{props.name}</span>
      <Show when={props.count != null}>
        <span class="text-primary/60 font-mono text-[10px]">
          {props.count}
        </span>
      </Show>
      <Show when={props.similarity != null}>
        <span class="text-primary/60 font-mono text-[10px]">
          {((props.similarity ?? 0) * 100).toFixed(0)}%
        </span>
      </Show>
    </button>
  )
}

export default SubjectChip

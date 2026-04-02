import { Clock, MessageCircle, Network, User } from "lucide-solid"
import { Component, For, Show } from "solid-js"
import { Memory } from "@/api/memories"
import { getMemoryText } from "@/lib/memory-utils"
import SubjectChip from "./SubjectChip"

interface MemoryListItemSubject {
  subjectText: string
}

interface MemoryListItemDetails {
  timestampFormatted?: string
  subjects?: MemoryListItemSubject[] | null
}

interface MemoryListItemProps {
  memory: Memory
  details?: MemoryListItemDetails
  onClick: (memory: Memory) => void
  onSubjectClick?: (subjectText: string) => void
  onGraphClick?: (memory: Memory) => void
  class?: string
}

/**
 * Compact card for displaying a memory in a vertical scrollable list.
 * Shows truncated prompt/response, timestamp, and subject tags.
 */
const MemoryListItem: Component<MemoryListItemProps> = (props) => {
  const text = () => getMemoryText(props.memory)

  const cleanText = (raw: string) =>
    raw.replace(/!\[[^\]]*\]\([^)]+\)/g, "[image]")

  const truncatedPrompt = () => {
    const prompt = cleanText(text().prompt)
    return prompt.length > 120 ? prompt.substring(0, 120) + "..." : prompt
  }

  const truncatedResponse = () => {
    const response = cleanText(text().response)
    return response.length > 80 ? response.substring(0, 80) + "..." : response
  }

  const timestamp = () => props.details?.timestampFormatted ?? ""

  const subjects = () => props.details?.subjects ?? []

  return (
    <button
      onClick={() => props.onClick(props.memory)}
      class={`w-full text-left bg-card border border-border rounded-lg p-3 hover:border-primary/30 hover:bg-accent/50 transition-all cursor-pointer group ${props.class ?? ""}`}
      aria-label={`View memory: ${truncatedPrompt()}`}
    >
      {/* Prompt */}
      <Show when={text().prompt}>
        <div class="flex items-start gap-2 mb-1.5">
          <User class="h-3.5 w-3.5 text-muted-foreground mt-0.5 flex-shrink-0" />
          <p class="text-sm text-foreground leading-snug">
            {truncatedPrompt()}
          </p>
        </div>
      </Show>

      {/* Response */}
      <Show when={text().response}>
        <div class="flex items-start gap-2 mb-2">
          <MessageCircle class="h-3.5 w-3.5 text-primary/60 mt-0.5 flex-shrink-0" />
          <p class="text-xs text-muted-foreground leading-snug">
            {truncatedResponse()}
          </p>
        </div>
      </Show>

      {/* Footer: timestamp + subjects + graph */}
      <div class="flex items-center gap-2 flex-wrap">
        <Show when={timestamp()}>
          <span class="inline-flex items-center gap-1 text-[10px] text-muted-foreground">
            <Clock class="h-3 w-3" />
            {timestamp()}
          </span>
        </Show>
        <Show when={subjects().length > 0}>
          <div class="flex items-center gap-1 flex-wrap">
            <For each={subjects().slice(0, 3)}>
              {(subj) => (
                <SubjectChip
                  name={subj.subjectText}
                  onClick={() => props.onSubjectClick?.(subj.subjectText)}
                  class="!text-[10px] !px-2 !py-0.5"
                />
              )}
            </For>
            <Show when={subjects().length > 3}>
              <span class="text-[10px] text-muted-foreground">
                +{subjects().length - 3}
              </span>
            </Show>
          </div>
        </Show>
        <Show when={props.onGraphClick}>
          <button
            onClick={(e) => {
              e.stopPropagation()
              props.onGraphClick?.(props.memory)
            }}
            class="ml-auto inline-flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground transition-colors p-0.5 rounded"
            aria-label="Show memory graph"
            title="Show graph"
          >
            <Network class="h-3 w-3" />
          </button>
        </Show>
      </div>
    </button>
  )
}

export default MemoryListItem

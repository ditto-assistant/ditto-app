import { ExternalLink, Eye, FileText, Loader2, Network } from "lucide-solid"
import { createSignal, Show } from "solid-js"
import MarkdownRenderer from "@/components/MarkdownRenderer"
import { useMemoryViewer } from "@/hooks/useMemoryViewer"
import { useSubjectViewer } from "@/hooks/useSubjectViewer"

interface MemoryResultCardProps {
  result: {
    id?: string
    url?: string
    title?: string
    description?: string
    content?: string
    error?: string
    prompt?: string
    response?: string
    timestamp?: string
    // Subject-specific fields
    name?: string
    similarity?: number
    pairCount?: number
  }
  type: "memory" | "url" | "subject"
}

export function MemoryResultCard(props: MemoryResultCardProps) {
  const { viewMemory, isLoading } = useMemoryViewer()
  const { viewSubject } = useSubjectViewer()
  const [isExpanded, setIsExpanded] = createSignal(false)

  const handleViewMemory = () => {
    if (!props.result.id) return
    viewMemory(props.result.id)
  }

  const handleViewSubject = () => {
    if (!props.result.id || !props.result.name) return
    viewSubject({
      id: props.result.id,
      name: props.result.name,
      description: props.result.description,
    })
  }

  // Create a helper to check loading state for this card's memory
  const isMemoryLoading = () =>
    props.result.id ? isLoading(props.result.id) : false

  // Subject type - show subject name, description, and button to view memory graph
  const SubjectCard = () => {
    const similarity = props.result.similarity
    const similarityPct = similarity ? `${Math.round(similarity * 100)}%` : null

    return (
      <div class="p-2 bg-background/50 rounded border border-green-300/30">
        <div class="flex items-start gap-2">
          <button
            onClick={handleViewSubject}
            class="text-sm text-teal-600 dark:text-teal-400 hover:underline flex items-center gap-1 flex-shrink-0"
            aria-label="View subject memory graph"
          >
            <Network size={14} />
            View
          </button>
          <div class="flex-1 min-w-0 flex flex-col gap-0.5">
            <span class="text-xs font-medium text-foreground">
              {props.result.name}
            </span>
            <Show when={props.result.description}>
              <span class="text-xs text-muted-foreground truncate">
                {props.result.description}
              </span>
            </Show>
            <Show when={similarityPct}>
              <span class="text-xs text-muted-foreground">
                {similarityPct} match
              </span>
            </Show>
          </div>
        </div>
      </div>
    )
  }

  // Memory type - show preview and button to view
  const MemoryCard = () => {
    const preview = props.result.prompt
      ? props.result.prompt.length > 120
        ? props.result.prompt.slice(0, 120) + "..."
        : props.result.prompt
      : null

    return (
      <div class="p-2 bg-background/50 rounded border border-green-300/30">
        <div class="flex items-start gap-2">
          <button
            onClick={handleViewMemory}
            disabled={isMemoryLoading()}
            class="text-sm text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1 disabled:opacity-50 flex-shrink-0"
            aria-label="View memory details"
          >
            <Show when={isMemoryLoading()} fallback={<Eye size={14} />}>
              <Loader2 size={14} class="animate-spin" />
            </Show>
            {isMemoryLoading() ? "Loading..." : "View"}
          </button>
          <div class="flex-1 min-w-0 flex flex-col gap-0.5">
            <Show
              when={preview}
              fallback={
                <span class="text-xs text-muted-foreground">
                  Memory {props.result.id?.slice(-8)}
                </span>
              }
            >
              <span class="text-xs text-muted-foreground truncate">
                {preview}
              </span>
            </Show>
            <Show when={props.result.timestamp}>
              <span class="text-xs text-muted-foreground">
                {props.result.timestamp}
              </span>
            </Show>
          </div>
        </div>
      </div>
    )
  }

  // URL type - show link + collapsible content
  const UrlCard = () => {
    const hasContent = props.result.content || props.result.description

    return (
      <div class="p-2 bg-background/50 rounded border border-green-300/30">
        <div class="flex items-start justify-between gap-2 mb-1">
          <a
            href={props.result.url}
            target="_blank"
            rel="noopener noreferrer"
            class="text-xs text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1 flex-1 break-all"
          >
            {props.result.title || props.result.url}
            <ExternalLink size={10} class="flex-shrink-0" />
          </a>
          <Show when={hasContent}>
            <button
              onClick={() => setIsExpanded(!isExpanded())}
              class="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1 flex-shrink-0"
              aria-label={isExpanded() ? "Hide content" : "View content"}
              aria-expanded={isExpanded()}
            >
              <FileText size={12} />
              {isExpanded() ? "Hide" : "View"} Content
            </button>
          </Show>
        </div>

        <Show when={props.result.error}>
          <div class="text-xs text-red-600 dark:text-red-400 mt-1">
            Error: {props.result.error}
          </div>
        </Show>

        <Show when={isExpanded() && hasContent}>
          <div class="mt-2 pt-2 border-t border-green-300/30">
            <div class="text-xs text-foreground/80 max-h-96 overflow-auto">
              <Show
                when={props.result.content}
                fallback={<p>{props.result.description}</p>}
              >
                <MarkdownRenderer>{props.result.content}</MarkdownRenderer>
              </Show>
            </div>
          </div>
        </Show>
      </div>
    )
  }

  return (
    <Show
      when={props.type === "subject" && props.result.id && props.result.name}
      fallback={
        <Show
          when={props.type === "memory" && props.result.id}
          fallback={
            <Show when={props.type === "url" && props.result.url}>
              <UrlCard />
            </Show>
          }
        >
          <MemoryCard />
        </Show>
      }
    >
      <SubjectCard />
    </Show>
  )
}

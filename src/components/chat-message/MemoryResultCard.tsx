import { ExternalLink, Eye, FileText } from "lucide-solid"
import { createSignal, Show } from "solid-js"
import { toast } from "sonner-solid"
import { Memory } from "@/api/getMemories"
import { fetchSingleMemory } from "@/api/getSingleMemory"
import MarkdownRenderer from "@/components/MarkdownRenderer"
import { useAuth } from "@/hooks/useAuth"
import { createMemoryDeletion } from "@/hooks/useMemoryDeletion"
import { createMemoryNodeViewer } from "@/hooks/useMemoryNodeViewer"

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
  }
  type: "memory" | "url"
}

export function MemoryResultCard(props: MemoryResultCardProps) {
  // Use optional: true to gracefully handle cases where provider isn't available
  const memoryNodeViewer = createMemoryNodeViewer({ optional: true })
  const { user } = useAuth()
  const { confirmMemoryDeletion } = createMemoryDeletion()
  const [isLoading, setIsLoading] = createSignal(false)
  const [isExpanded, setIsExpanded] = createSignal(false)

  const handleDelete = async (memory: Memory) => {
    if (!memory) return
    confirmMemoryDeletion(memory.id, { isMessage: false })
  }

  const handleViewMemory = async () => {
    const currentUser = user()
    if (!props.result.id || !currentUser?.uid) return

    setIsLoading(true)
    try {
      const memoryResult = await fetchSingleMemory(
        currentUser.uid,
        props.result.id
      )

      if (memoryResult.err) {
        toast.error(memoryResult.err)
        console.error(memoryResult.err)
        return
      }

      if (memoryResult.ok) {
        memoryNodeViewer.showMemoryNode(memoryResult.ok, handleDelete)
      }
    } catch (error) {
      console.error("Error fetching memory:", error)
      const errorMessage =
        error instanceof Error ? error.message : "Failed to load memory"
      toast.error(errorMessage)
    } finally {
      setIsLoading(false)
    }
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
            disabled={isLoading()}
            class="text-sm text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1 disabled:opacity-50 flex-shrink-0"
          >
            <Eye size={14} />
            {isLoading() ? "Loading..." : "View"}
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
      when={props.type === "memory" && props.result.id}
      fallback={
        <Show when={props.type === "url" && props.result.url}>
          <UrlCard />
        </Show>
      }
    >
      <MemoryCard />
    </Show>
  )
}

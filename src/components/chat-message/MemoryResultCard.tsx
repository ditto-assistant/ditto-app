import { ExternalLink, Eye, FileText } from "lucide-solid"
import { createSignal } from "solid-js"
import { toast } from "sonner-solid"
import { Memory } from "@/api/getMemories"
import { fetchSingleMemory } from "@/api/getSingleMemory"
import MarkdownRenderer from "@/components/MarkdownRenderer"
import { createMemoryDeletion } from "@/hooks/createMemoryDeletion"
import { createMemoryNodeViewer } from "@/hooks/createMemoryNodeViewer"
import { useAuth } from "@/hooks/useAuth"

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

export function MemoryResultCard({ result, type }: MemoryResultCardProps) {
  const { showMemoryNode } = createMemoryNodeViewer()
  const { user } = useAuth()
  const { confirmMemoryDeletion } = createMemoryDeletion()
  const [isLoading, setIsLoading] = createSignal(false)
  const [isExpanded, setIsExpanded] = createSignal(false)

  const handleDelete = async (memory: Memory) => {
    if (!memory) return
    confirmMemoryDeletion(memory.id, { isMessage: false })
  }

  const handleViewMemory = async () => {
    if (!result.id || !user?.uid) return

    setIsLoading(true)
    try {
      const memoryResult = await fetchSingleMemory(user.uid, result.id)

      if (memoryResult.err) {
        toast.error(memoryResult.err)
        console.error(memoryResult.err)
        return
      }

      if (memoryResult.ok) {
        showMemoryNode(memoryResult.ok, handleDelete)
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
  if (type === "memory" && result.id) {
    const preview = result.prompt
      ? result.prompt.length > 120
        ? result.prompt.slice(0, 120) + "..."
        : result.prompt
      : null

    return (
      <div className="p-2 bg-background/50 rounded border border-green-300/30">
        <div className="flex items-start gap-2">
          <button
            onClick={handleViewMemory}
            disabled={isLoading}
            className="text-sm text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1 disabled:opacity-50 flex-shrink-0"
          >
            <Eye size={14} />
            {isLoading ? "Loading..." : "View"}
          </button>
          <div className="flex-1 min-w-0 flex flex-col gap-0.5">
            {preview ? (
              <span className="text-xs text-muted-foreground truncate">
                {preview}
              </span>
            ) : (
              <span className="text-xs text-muted-foreground">
                Memory {result.id.slice(-8)}
              </span>
            )}
            {result.timestamp && (
              <span className="text-xs text-muted-foreground">
                {result.timestamp}
              </span>
            )}
          </div>
        </div>
      </div>
    )
  }

  // URL type - show link + collapsible content
  if (type === "url" && result.url) {
    const hasContent = result.content || result.description

    return (
      <div className="p-2 bg-background/50 rounded border border-green-300/30">
        <div className="flex items-start justify-between gap-2 mb-1">
          <a
            href={result.url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1 flex-1 break-all"
          >
            {result.title || result.url}
            <ExternalLink size={10} className="flex-shrink-0" />
          </a>
          {hasContent && (
            <button
              onClick={() => setIsExpanded(!isExpanded)}
              className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1 flex-shrink-0"
            >
              <FileText size={12} />
              {isExpanded ? "Hide" : "View"} Content
            </button>
          )}
        </div>

        {result.error && (
          <div className="text-xs text-red-600 dark:text-red-400 mt-1">
            Error: {result.error}
          </div>
        )}

        {isExpanded && hasContent && (
          <div className="mt-2 pt-2 border-t border-green-300/30">
            <div className="text-xs text-foreground/80 max-h-96 overflow-auto">
              {result.content ? (
                <MarkdownRenderer>{result.content}</MarkdownRenderer>
              ) : (
                <p>{result.description}</p>
              )}
            </div>
          </div>
        )}
      </div>
    )
  }

  return null
}

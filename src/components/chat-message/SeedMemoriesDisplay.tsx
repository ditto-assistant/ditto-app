import { ChevronDown, ChevronRight, Eye } from "lucide-solid"
import { createMemo, createSignal } from "solid-js"
import { toast } from "sonner-solid"
import { Memory } from "@/api/getMemories"
import { fetchSingleMemory } from "@/api/getSingleMemory"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { createMemoryDeletion } from "@/hooks/createMemoryDeletion"
import { createMemoryNodeViewer } from "@/hooks/createMemoryNodeViewer"
import { useAuth } from "@/hooks/useAuth"

interface SeedMemoriesDisplayProps {
  memories: Array<{
    pairID: string
    parent?: string
    preview?: string
    timestamp?: string
  }>
}

export function SeedMemoriesDisplay({ memories }: SeedMemoriesDisplayProps) {
  const { showMemoryNode } = createMemoryNodeViewer()
  const { user } = useAuth()
  const { confirmMemoryDeletion } = createMemoryDeletion()
  const [isExpanded, setIsExpanded] = createSignal(false) // Default to collapsed
  const [expandedNodes, setExpandedNodes] = createSignal<Set<string>>(new Set())
  const [loadingIds, setLoadingIds] = createSignal<Set<string>>(new Set())

  // Build parent/child tree structure
  const memoryTree = createMemo(() => {
    const memoryMap = new Map<
      string,
      {
        pairID: string
        parent?: string
        preview?: string
        timestamp?: string
        children: string[]
      }
    >()

    // Initialize all memories
    memories.forEach((mem) => {
      memoryMap.set(mem.pairID, {
        pairID: mem.pairID,
        parent: mem.parent,
        preview: mem.preview,
        timestamp: mem.timestamp,
        children: [],
      })
    })

    // Build parent-child relationships
    memories.forEach((mem) => {
      if (mem.parent) {
        const parent = memoryMap.get(mem.parent)
        if (parent) {
          parent.children.push(mem.pairID)
        }
      }
    })

    // Get root nodes (no parent)
    const roots = Array.from(memoryMap.values()).filter((m) => !m.parent)
    return { roots, memoryMap }
  }, [memories])

  const handleDelete = async (memory: Memory) => {
    if (!memory) return
    confirmMemoryDeletion(memory.id, { isMessage: false })
  }

  const handleViewMemory = async (pairID: string) => {
    if (!user?.uid) {
      toast.error("You must be logged in to view memories")
      return
    }

    setLoadingIds((prev) => new Set(prev).add(pairID))
    try {
      const memoryResult = await fetchSingleMemory(user.uid, pairID)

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
      setLoadingIds((prev) => {
        const next = new Set(prev)
        next.delete(pairID)
        return next
      })
    }
  }

  const toggleNodeExpansion = (pairID: string) => {
    setExpandedNodes((prev) => {
      const next = new Set(prev)
      if (next.has(pairID)) {
        next.delete(pairID)
      } else {
        next.add(pairID)
      }
      return next
    })
  }

  const renderMemoryNode = (pairID: string, depth: number = 0): JSX.Element => {
    const node = memoryTree.memoryMap.get(pairID)
    if (!node) return null

    const isLoading = loadingIds.has(pairID)
    const hasChildren = node.children.length > 0
    const isNodeExpanded = expandedNodes.has(pairID)

    return (
      <div key={pairID} className={depth > 0 ? "ml-4 mt-2" : ""}>
        <div className="flex items-center gap-2 p-2 bg-background/50 rounded border border-green-300/30 hover:bg-background/70 transition-colors">
          {hasChildren && (
            <button
              onClick={() => toggleNodeExpansion(pairID)}
              className="text-muted-foreground hover:text-foreground"
            >
              {isNodeExpanded ? (
                <ChevronDown size={14} />
              ) : (
                <ChevronRight size={14} />
              )}
            </button>
          )}
          <button
            onClick={() => handleViewMemory(pairID)}
            disabled={isLoading}
            className="text-sm text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1 disabled:opacity-50 flex-1 text-left min-w-0"
          >
            <Eye size={14} className="shrink-0" />
            <div className="flex-1 min-w-0 flex flex-col gap-0.5">
              {isLoading ? (
                <span>Loading...</span>
              ) : node.preview ? (
                <span className="truncate text-xs">{node.preview}</span>
              ) : (
                <span className="text-xs">View Memory {pairID.slice(-8)}</span>
              )}
              {node.timestamp && (
                <span className="text-xs text-muted-foreground">
                  {node.timestamp}
                </span>
              )}
            </div>
          </button>
        </div>
        {hasChildren && isNodeExpanded && (
          <div className="mt-1">
            {node.children.map((childID) =>
              renderMemoryNode(childID, depth + 1)
            )}
          </div>
        )}
      </div>
    )
  }

  if (memoryTree.roots.length === 0) {
    return null
  }

  return (
    <Collapsible open={isExpanded} onOpenChange={setIsExpanded}>
      <div className="bg-purple-50 dark:bg-purple-950/20 rounded-md border border-purple-200 dark:border-purple-800 mb-2">
        <CollapsibleTrigger asChild>
          <div className="flex items-center gap-2 p-3 cursor-pointer hover:bg-purple-100 dark:hover:bg-purple-950/30 transition-colors">
            <Eye size={16} className="text-purple-600 dark:text-purple-400" />
            <div className="flex-1">
              <span className="text-sm font-medium text-purple-700 dark:text-purple-300">
                Seed Memories ({memories.length})
              </span>
            </div>
            {isExpanded ? (
              <ChevronDown
                size={16}
                className="text-purple-600 dark:text-purple-400"
              />
            ) : (
              <ChevronRight
                size={16}
                className="text-purple-600 dark:text-purple-400"
              />
            )}
          </div>
        </CollapsibleTrigger>
        <CollapsibleContent className="px-3 pb-3">
          <div className="space-y-1">
            {memoryTree.roots.map((root) => renderMemoryNode(root.pairID))}
          </div>
        </CollapsibleContent>
      </div>
    </Collapsible>
  )
}

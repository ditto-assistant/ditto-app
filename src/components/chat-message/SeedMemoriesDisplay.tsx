import { ChevronDown, ChevronRight, Eye } from "lucide-solid"
import { createMemo, createSignal, For, JSX, Show } from "solid-js"
import { toast } from "sonner-solid"
import { Memory } from "@/api/getMemories"
import { fetchSingleMemory } from "@/api/getSingleMemory"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { useAuth } from "@/hooks/useAuth"
import { createMemoryDeletion } from "@/hooks/useMemoryDeletion"
import { createMemoryNodeViewer } from "@/hooks/useMemoryNodeViewer"

interface SeedMemoriesDisplayProps {
  memories: Array<{
    pairID: string
    parent?: string
    preview?: string
    timestamp?: string
  }>
}

export function SeedMemoriesDisplay(props: SeedMemoriesDisplayProps) {
  // Use optional: true to gracefully handle cases where provider isn't available
  // (e.g., during navigation errors or when rendered outside the provider tree)
  const memoryNodeViewer = createMemoryNodeViewer({ optional: true })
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
    props.memories.forEach((mem) => {
      memoryMap.set(mem.pairID, {
        pairID: mem.pairID,
        parent: mem.parent,
        preview: mem.preview,
        timestamp: mem.timestamp,
        children: [],
      })
    })

    // Build parent-child relationships
    props.memories.forEach((mem) => {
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
  })

  const handleDelete = async (memory: Memory) => {
    if (!memory) return
    confirmMemoryDeletion(memory.id, { isMessage: false })
  }

  const handleViewMemory = async (pairID: string) => {
    const currentUser = user()
    if (!currentUser?.uid) {
      toast.error("You must be logged in to view memories")
      return
    }

    setLoadingIds((prev) => new Set(prev).add(pairID))
    try {
      const memoryResult = await fetchSingleMemory(currentUser.uid, pairID)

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
    const tree = memoryTree()
    const node = tree.memoryMap.get(pairID)
    if (!node) return null as unknown as JSX.Element

    const isLoading = loadingIds().has(pairID)
    const hasChildren = node.children.length > 0
    const isNodeExpanded = expandedNodes().has(pairID)

    return (
      <div class={depth > 0 ? "ml-4 mt-2" : ""}>
        <div class="flex items-center gap-2 p-2 bg-background/50 rounded border border-green-300/30 hover:bg-background/70 transition-colors">
          <Show when={hasChildren}>
            <button
              onClick={() => toggleNodeExpansion(pairID)}
              class="text-muted-foreground hover:text-foreground"
            >
              <Show when={isNodeExpanded} fallback={<ChevronRight size={14} />}>
                <ChevronDown size={14} />
              </Show>
            </button>
          </Show>
          <button
            onClick={() => handleViewMemory(pairID)}
            disabled={isLoading}
            class="text-sm text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1 disabled:opacity-50 flex-1 text-left min-w-0"
          >
            <Eye size={14} class="shrink-0" />
            <div class="flex-1 min-w-0 flex flex-col gap-0.5">
              <Show when={!isLoading} fallback={<span>Loading...</span>}>
                <Show
                  when={node.preview}
                  fallback={
                    <span class="text-xs">View Memory {pairID.slice(-8)}</span>
                  }
                >
                  <span class="truncate text-xs">{node.preview}</span>
                </Show>
              </Show>
              <Show when={node.timestamp}>
                <span class="text-xs text-muted-foreground">
                  {node.timestamp}
                </span>
              </Show>
            </div>
          </button>
        </div>
        <Show when={hasChildren && isNodeExpanded}>
          <div class="mt-1">
            <For each={node.children}>
              {(childID: string) => renderMemoryNode(childID, depth + 1)}
            </For>
          </div>
        </Show>
      </div>
    )
  }

  return (
    <Show when={memoryTree().roots.length > 0}>
      <Collapsible open={isExpanded()} onOpenChange={setIsExpanded}>
        <div class="bg-purple-50 dark:bg-purple-950/20 rounded-md border border-purple-200 dark:border-purple-800 mb-2">
          <CollapsibleTrigger asChild>
            <div class="flex items-center gap-2 p-3 cursor-pointer hover:bg-purple-100 dark:hover:bg-purple-950/30 transition-colors">
              <Eye size={16} class="text-purple-600 dark:text-purple-400" />
              <div class="flex-1">
                <span class="text-sm font-medium text-purple-700 dark:text-purple-300">
                  Seed Memories ({props.memories.length})
                </span>
              </div>
              <Show
                when={isExpanded()}
                fallback={
                  <ChevronRight
                    size={16}
                    class="text-purple-600 dark:text-purple-400"
                  />
                }
              >
                <ChevronDown
                  size={16}
                  class="text-purple-600 dark:text-purple-400"
                />
              </Show>
            </div>
          </CollapsibleTrigger>
          <CollapsibleContent class="px-3 pb-3">
            <div class="space-y-1">
              <For each={memoryTree().roots}>
                {(root) => renderMemoryNode(root.pairID)}
              </For>
            </div>
          </CollapsibleContent>
        </div>
      </Collapsible>
    </Show>
  )
}

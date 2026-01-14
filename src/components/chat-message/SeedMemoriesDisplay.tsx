import { ChevronDown, ChevronRight, Eye } from "lucide-solid"
import {
  Accessor,
  Component,
  createMemo,
  createSignal,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
import { toast } from "sonner-solid"
import { fetchSingleMemory } from "@/api/getSingleMemory"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { useAuth } from "@/hooks/useAuth"
import { setPendingMemory } from "@/hooks/useMemoryNodeViewer"

interface SeedMemoriesDisplayProps {
  memories: Array<{
    pairID: string
    parent?: string
    preview?: string
    timestamp?: string
  }>
}

interface MemoryNodeData {
  pairID: string
  parent?: string
  preview?: string
  timestamp?: string
  children: string[]
}

interface MemoryNodeProps {
  pairID: string
  depth: number
  memoryMap: Accessor<Map<string, MemoryNodeData>>
  expandedNodes: Accessor<Set<string>>
  loadingIds: Accessor<Set<string>>
  onToggleExpansion: (pairID: string) => void
  onViewMemory: (pairID: string) => void
}

// Separate component for each memory node to maintain proper SolidJS reactivity
const MemoryNode: Component<MemoryNodeProps> = (props) => {
  const node = () => props.memoryMap().get(props.pairID)
  const hasChildren = () => (node()?.children.length ?? 0) > 0
  // Read signals inside reactive expressions, not outside
  const isNodeExpanded = () => props.expandedNodes().has(props.pairID)
  const isLoading = () => props.loadingIds().has(props.pairID)

  return (
    <Show when={node()}>
      {(nodeData) => (
        <div class={props.depth > 0 ? "ml-4 mt-2" : ""}>
          <div class="flex items-center gap-2 p-2 bg-background/50 rounded border border-green-300/30 hover:bg-background/70 transition-colors">
            <Show when={hasChildren()}>
              <button
                onClick={() => props.onToggleExpansion(props.pairID)}
                class="text-muted-foreground hover:text-foreground"
                aria-label={
                  isNodeExpanded() ? "Collapse children" : "Expand children"
                }
                aria-expanded={isNodeExpanded()}
              >
                <Show
                  when={isNodeExpanded()}
                  fallback={<ChevronRight size={14} />}
                >
                  <ChevronDown size={14} />
                </Show>
              </button>
            </Show>
            <button
              onClick={() => props.onViewMemory(props.pairID)}
              disabled={isLoading()}
              class="text-sm text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1 disabled:opacity-50 flex-1 text-left min-w-0"
              aria-label="View memory details"
            >
              <Eye size={14} class="shrink-0" />
              <div class="flex-1 min-w-0 flex flex-col gap-0.5">
                <Switch>
                  <Match when={isLoading()}>
                    <span>Loading...</span>
                  </Match>
                  <Match when={nodeData().preview}>
                    <span class="truncate text-xs">{nodeData().preview}</span>
                  </Match>
                  <Match when={true}>
                    <span class="text-xs">
                      View Memory {props.pairID.slice(-8)}
                    </span>
                  </Match>
                </Switch>
                <Show when={nodeData().timestamp}>
                  <span class="text-xs text-muted-foreground">
                    {nodeData().timestamp}
                  </span>
                </Show>
              </div>
            </button>
          </div>
          <Show when={hasChildren() && isNodeExpanded()}>
            <div class="mt-1">
              <For each={nodeData().children}>
                {(childID) => (
                  <MemoryNode
                    pairID={childID}
                    depth={props.depth + 1}
                    memoryMap={props.memoryMap}
                    expandedNodes={props.expandedNodes}
                    loadingIds={props.loadingIds}
                    onToggleExpansion={props.onToggleExpansion}
                    onViewMemory={props.onViewMemory}
                  />
                )}
              </For>
            </div>
          </Show>
        </div>
      )}
    </Show>
  )
}

export function SeedMemoriesDisplay(props: SeedMemoriesDisplayProps) {
  const { user } = useAuth()
  const [isExpanded, setIsExpanded] = createSignal(false) // Default to collapsed
  const [expandedNodes, setExpandedNodes] = createSignal<Set<string>>(new Set())
  const [loadingIds, setLoadingIds] = createSignal<Set<string>>(new Set())

  // Build parent/child tree structure
  const memoryTree = createMemo(() => {
    const memoryMap = new Map<string, MemoryNodeData>()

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
        setPendingMemory(memoryResult.ok)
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

  // Create accessor for memoryMap to pass to child components
  const memoryMapAccessor = () => memoryTree().memoryMap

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
                {(root) => (
                  <MemoryNode
                    pairID={root.pairID}
                    depth={0}
                    memoryMap={memoryMapAccessor}
                    expandedNodes={expandedNodes}
                    loadingIds={loadingIds}
                    onToggleExpansion={toggleNodeExpansion}
                    onViewMemory={handleViewMemory}
                  />
                )}
              </For>
            </div>
          </CollapsibleContent>
        </div>
      </Collapsible>
    </Show>
  )
}

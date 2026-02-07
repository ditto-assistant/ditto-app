import {
  BrainCircuit,
  ChevronDown,
  ChevronRight,
  Clock,
  Eye,
  Lightbulb,
  Repeat,
  Sparkles,
} from "lucide-solid"
import type { LucideIcon } from "lucide-solid/dist/types/types"
import {
  Component,
  createMemo,
  createSignal,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
import { createStore } from "solid-js/store"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { useMemoryViewer } from "@/hooks/useMemoryViewer"

interface SeedMemory {
  pairID: string
  parent?: string
  preview?: string
  timestamp?: string
  cosineSim?: number
  recencyScore?: number
  frequencyScore?: number
  compositeScore?: number
}

interface RetrievalInfo {
  w1Similarity: number
  w2Recency: number
  w3Frequency: number
  predictedIntent: string
}

interface SeedMemoriesDisplayProps {
  memories: SeedMemory[]
  retrieval?: RetrievalInfo
}

interface MemoryNodeData {
  pairID: string
  parent?: string
  preview?: string
  timestamp?: string
  cosineSim?: number
  recencyScore?: number
  frequencyScore?: number
  compositeScore?: number
  children: string[]
}

interface MemoryNodeProps {
  pairID: string
  depth: number
  memoryMap: () => Map<string, MemoryNodeData>
  expandedNodes: Record<string, boolean>
  isLoading: (pairID: string) => boolean
  onToggleExpansion: (pairID: string) => void
  onViewMemory: (pairID: string) => void
  showScores: boolean
}

/** Format a 0-1 score as a percentage string */
function pct(v: number | undefined): string {
  if (v == null || v === 0) return "--"
  return `${(v * 100).toFixed(0)}%`
}

/** Small colored bar representing a 0-1 value */
function ScoreBar(props: { value: number; color: string; label: string }) {
  return (
    <div class="flex items-center gap-1.5 text-[10px] text-muted-foreground">
      <span class="w-14 text-right">{props.label}</span>
      <div class="w-12 h-1.5 bg-muted rounded-full overflow-hidden">
        <div
          class={`h-full rounded-full ${props.color}`}
          style={{ width: `${Math.min(props.value * 100, 100)}%` }}
        />
      </div>
      <span class="w-7 tabular-nums">{pct(props.value)}</span>
    </div>
  )
}

// Separate component for each memory node to maintain proper SolidJS reactivity
const MemoryNode: Component<MemoryNodeProps> = (props) => {
  const node = () => props.memoryMap().get(props.pairID)
  const hasChildren = () => (node()?.children.length ?? 0) > 0
  const isNodeExpanded = () => props.expandedNodes[props.pairID] === true
  const isNodeLoading = () => props.isLoading(props.pairID)
  const hasScores = () => props.showScores && (node()?.compositeScore ?? 0) > 0

  return (
    <Show when={node()}>
      {(nodeData) => (
        <div class={props.depth > 0 ? "ml-4 mt-2" : ""}>
          <div class="flex items-start gap-2 p-2 bg-background/50 rounded border border-green-300/30 hover:bg-background/70 transition-colors overflow-hidden">
            <Show when={hasChildren()}>
              <button
                onClick={() => props.onToggleExpansion(props.pairID)}
                class="text-muted-foreground hover:text-foreground mt-0.5"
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
            <div class="flex-1 min-w-0">
              <button
                onClick={() => props.onViewMemory(props.pairID)}
                disabled={isNodeLoading()}
                class="text-sm text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1 disabled:opacity-50 w-full text-left min-w-0"
                aria-label="View memory details"
              >
                <Eye size={14} class="shrink-0" />
                <div class="flex-1 min-w-0 flex flex-col gap-0.5">
                  <div class="flex items-center gap-2">
                    <Switch>
                      <Match when={isNodeLoading()}>
                        <span>Loading...</span>
                      </Match>
                      <Match when={nodeData().preview}>
                        <span class="truncate text-xs">
                          {nodeData().preview}
                        </span>
                      </Match>
                      <Match when={true}>
                        <span class="text-xs">
                          View Memory {props.pairID.slice(-8)}
                        </span>
                      </Match>
                    </Switch>
                    <Show when={hasScores()}>
                      <span class="shrink-0 text-[10px] font-mono px-1.5 py-0.5 rounded bg-purple-100 dark:bg-purple-900/30 text-purple-700 dark:text-purple-300">
                        {pct(nodeData().compositeScore)}
                      </span>
                    </Show>
                  </div>
                  <Show when={nodeData().timestamp}>
                    <span class="text-xs text-muted-foreground">
                      {nodeData().timestamp}
                    </span>
                  </Show>
                </div>
              </button>
              {/* Score breakdown */}
              <Show when={hasScores()}>
                <div class="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 pl-5">
                  <ScoreBar
                    value={nodeData().cosineSim ?? 0}
                    color="bg-blue-500"
                    label="relevance"
                  />
                  <ScoreBar
                    value={nodeData().recencyScore ?? 0}
                    color="bg-amber-500"
                    label="recent"
                  />
                  <ScoreBar
                    value={nodeData().frequencyScore ?? 0}
                    color="bg-emerald-500"
                    label="often"
                  />
                </div>
              </Show>
            </div>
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
                    isLoading={props.isLoading}
                    onToggleExpansion={props.onToggleExpansion}
                    onViewMemory={props.onViewMemory}
                    showScores={props.showScores}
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

const intentMeta: Record<string, { label: string; icon: LucideIcon }> = {
  semantic: { label: "By meaning", icon: Sparkles },
  temporal: { label: "By recency", icon: Clock },
  frequency: { label: "By frequency", icon: Repeat },
}

export function SeedMemoriesDisplay(props: SeedMemoriesDisplayProps) {
  const { viewMemory, isLoading } = useMemoryViewer()
  const [isExpanded, setIsExpanded] = createSignal(false) // Default to collapsed
  const [expandedNodes, setExpandedNodes] = createStore<
    Record<string, boolean>
  >({})

  const hasScores = createMemo(() =>
    props.memories.some((m) => (m.compositeScore ?? 0) > 0)
  )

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
        cosineSim: mem.cosineSim,
        recencyScore: mem.recencyScore,
        frequencyScore: mem.frequencyScore,
        compositeScore: mem.compositeScore,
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

  const toggleNodeExpansion = (pairID: string) => {
    setExpandedNodes(pairID, (prev) => !prev)
  }

  // Create accessor for memoryMap to pass to child components
  const memoryMapAccessor = () => memoryTree().memoryMap

  return (
    <Show when={memoryTree().roots.length > 0}>
      <Collapsible open={isExpanded()} onOpenChange={setIsExpanded}>
        <div class="bg-purple-50 dark:bg-purple-950/20 rounded-md border border-purple-200 dark:border-purple-800 mb-2 overflow-hidden">
          <CollapsibleTrigger asChild>
            <div class="flex items-center gap-2 p-3 cursor-pointer hover:bg-purple-100 dark:hover:bg-purple-950/30 transition-colors">
              <BrainCircuit
                size={16}
                class="text-purple-600 dark:text-purple-400"
              />
              <div class="flex-1 flex items-center gap-2">
                <span class="text-sm font-medium text-purple-700 dark:text-purple-300">
                  Recalled Memories ({props.memories.length})
                </span>
                <Show when={props.retrieval}>
                  {(r) => {
                    const meta = () => intentMeta[r().predictedIntent]
                    return (
                      <span class="text-[10px] font-mono px-1.5 py-0.5 rounded bg-purple-200/60 dark:bg-purple-800/40 text-purple-600 dark:text-purple-300 inline-flex items-center gap-1">
                        <Show when={meta()?.icon}>
                          {(icon) => {
                            const Icon = icon()
                            return <Icon size={10} />
                          }}
                        </Show>
                        {meta()?.label ?? r().predictedIntent}
                      </span>
                    )
                  }}
                </Show>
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
            {/* Retrieval metadata */}
            <Show when={props.retrieval}>
              {(r) => (
                <div class="mb-2 px-2 py-1.5 rounded bg-purple-100/50 dark:bg-purple-900/20 border border-purple-200/50 dark:border-purple-800/50">
                  <div class="flex items-center gap-1.5 mb-1">
                    <Lightbulb
                      size={12}
                      class="text-purple-500 dark:text-purple-400"
                    />
                    <span class="text-[11px] font-medium text-purple-700 dark:text-purple-300">
                      How these were ranked
                    </span>
                  </div>
                  <div class="flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] font-mono text-muted-foreground">
                    <span>
                      <span class="text-blue-600 dark:text-blue-400">
                        relevance
                      </span>{" "}
                      {(r().w1Similarity * 100).toFixed(0)}%
                    </span>
                    <span>
                      <span class="text-amber-600 dark:text-amber-400">
                        recent
                      </span>{" "}
                      {(r().w2Recency * 100).toFixed(0)}%
                    </span>
                    <span>
                      <span class="text-emerald-600 dark:text-emerald-400">
                        often
                      </span>{" "}
                      {(r().w3Frequency * 100).toFixed(0)}%
                    </span>
                  </div>
                </div>
              )}
            </Show>
            <div class="space-y-1">
              <For each={memoryTree().roots}>
                {(root) => (
                  <MemoryNode
                    pairID={root.pairID}
                    depth={0}
                    memoryMap={memoryMapAccessor}
                    expandedNodes={expandedNodes}
                    isLoading={isLoading}
                    onToggleExpansion={toggleNodeExpansion}
                    onViewMemory={viewMemory}
                    showScores={hasScores()}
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

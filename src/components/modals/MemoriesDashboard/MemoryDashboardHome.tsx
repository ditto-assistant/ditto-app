import {
  ArrowDownUp,
  Brain,
  Clock,
  Hash,
  List,
  Network,
  Sparkles,
  Target,
} from "lucide-solid"
import { Component, createMemo, createSignal, For, Show } from "solid-js"
import { ComprehensivePairDetails } from "@/api/kg"
import { ExternalMemory, Memory } from "@/api/memories"
import { Button } from "@/components/ui/button"
import { useMemoryCount } from "@/hooks/useMemoryCount"
import { Subject } from "@/types/common"
import ExternalMemoryListItem from "./ExternalMemoryListItem"
import MemoryListItem from "./MemoryListItem"
import SubjectChip from "./SubjectChip"

type SortMode = "recency" | "relevance"

interface MemoryDashboardHomeProps {
  subjects: Subject[]
  memories: Memory[]
  externalMemories: ExternalMemory[]
  pairDetails: Record<string, ComprehensivePairDetails>
  onSubjectClick: (subject: Subject) => void
  onMemoryClick: (memory: Memory) => void
  onSubjectTextClick?: (subjectText: string) => void
  /** Opens the top subjects graph (only shown on narrow screens) */
  onViewGraph?: () => void
  /** Opens the subjects browser/management view */
  onViewSubjects?: () => void
}

/**
 * The default at-a-glance dashboard view.
 * Shows stats, top subjects as chips, and recent memories as a vertical scroll list.
 */
const MemoryDashboardHome: Component<MemoryDashboardHomeProps> = (props) => {
  const { count: totalMemoryCount } = useMemoryCount()
  const [sortMode, setSortMode] = createSignal<SortMode>("recency")

  const formatCount = (count: number): string => {
    if (count >= 1000000) return `${(count / 1000000).toFixed(1)}M`
    if (count >= 1000) return `${(count / 1000).toFixed(1)}K`
    return count.toString()
  }

  const sortedMemories = createMemo(() => {
    const sorted = [...props.memories]
    if (sortMode() === "recency") {
      sorted.sort(
        (a, b) =>
          new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
      )
    } else {
      sorted.sort((a, b) => (b.similarity ?? 0) - (a.similarity ?? 0))
    }
    return sorted
  })

  return (
    <div class="flex flex-col h-full overflow-hidden">
      {/* Stats Bar */}
      <div class="px-4 py-3 bg-muted/30 border-b border-border flex-shrink-0">
        <div class="flex items-center justify-between text-sm text-muted-foreground">
          <div class="flex items-center gap-4">
            <span class="inline-flex items-center gap-1.5">
              <Hash class="h-3.5 w-3.5" />
              {formatCount(totalMemoryCount)} memories
            </span>
            <Show when={props.subjects.length > 0}>
              <span class="inline-flex items-center gap-1.5">
                <Sparkles class="h-3.5 w-3.5" />
                {props.subjects.length} top subjects
              </span>
            </Show>
          </div>
          <div class="flex items-center gap-1">
            <Show when={props.onViewSubjects}>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => props.onViewSubjects?.()}
                class="h-6 px-2 text-[10px] gap-1 text-muted-foreground hover:text-foreground"
                aria-label="Browse all subjects"
              >
                <List class="h-3 w-3" />
                Subjects
              </Button>
            </Show>
            <Show when={props.onViewGraph}>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => props.onViewGraph?.()}
                class="h-6 px-2 text-[10px] gap-1 text-muted-foreground hover:text-foreground"
                aria-label="View memory network graph"
              >
                <Network class="h-3 w-3" />
                Graph
              </Button>
            </Show>
          </div>
        </div>
      </div>

      {/* Scrollable content */}
      <div class="flex-1 overflow-y-auto">
        {/* Top Subjects */}
        <Show when={props.subjects.length > 0}>
          <div class="px-4 pt-4 pb-2">
            <h3 class="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">
              Top Subjects
            </h3>
            <div class="flex flex-wrap gap-1.5">
              <For each={props.subjects}>
                {(subject) => (
                  <SubjectChip
                    name={subject.subjectText}
                    count={subject.pairCount}
                    onClick={() => props.onSubjectClick(subject)}
                  />
                )}
              </For>
            </div>
          </div>
        </Show>

        {/* Memories */}
        <div class="px-4 pt-3 pb-4">
          <div class="flex items-center justify-between mb-2">
            <h3 class="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              {sortMode() === "recency" ? "Recent" : "Top"} Memories
            </h3>
            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                setSortMode((m) => (m === "recency" ? "relevance" : "recency"))
              }
              class="h-6 px-2 text-[10px] gap-1 text-muted-foreground hover:text-foreground"
              aria-label={`Sort by ${sortMode() === "recency" ? "relevance" : "recency"}`}
            >
              <Show
                when={sortMode() === "recency"}
                fallback={<Clock class="h-3 w-3" />}
              >
                <Target class="h-3 w-3" />
              </Show>
              {sortMode() === "recency" ? "Relevance" : "Recent"}
            </Button>
          </div>
          <Show
            when={
              sortedMemories().length > 0 || props.externalMemories.length > 0
            }
            fallback={
              <div class="flex flex-col items-center justify-center py-8 text-center">
                <Brain class="h-10 w-10 text-muted-foreground mb-3 opacity-40" />
                <p class="text-sm text-muted-foreground">
                  No memories yet. Start a conversation to build your memory
                  network.
                </p>
              </div>
            }
          >
            <div class="space-y-2">
              <For each={sortedMemories()}>
                {(memory) => (
                  <MemoryListItem
                    memory={memory}
                    details={props.pairDetails[memory.id]}
                    onClick={props.onMemoryClick}
                    onSubjectClick={props.onSubjectTextClick}
                  />
                )}
              </For>
              <For each={props.externalMemories}>
                {(em) => <ExternalMemoryListItem externalMemory={em} />}
              </For>
            </div>
          </Show>
        </div>
      </div>
    </div>
  )
}

export default MemoryDashboardHome

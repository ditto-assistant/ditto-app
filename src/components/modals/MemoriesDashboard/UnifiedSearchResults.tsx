import { Brain, Clock, Loader2, Search, Target } from "lucide-solid"
import { Component, createMemo, createSignal, For, Show } from "solid-js"
import { ComprehensivePairDetails } from "@/api/kg"
import { ExternalMemory, Memory } from "@/api/memories"
import { Button } from "@/components/ui/button"
import { Subject } from "@/types/common"
import ExternalMemoryListItem from "./ExternalMemoryListItem"
import MemoryListItem from "./MemoryListItem"
import SubjectChip from "./SubjectChip"

type SortMode = "relevance" | "recency"

interface UnifiedSearchResultsProps {
  searchTerm: string
  isSearching: boolean
  subjects: Subject[]
  memories: Memory[]
  externalMemories: ExternalMemory[]
  pairDetails: Record<string, ComprehensivePairDetails>
  error: string | null
  onSubjectClick: (subject: Subject) => void
  onMemoryClick: (memory: Memory) => void
  onSubjectTextClick?: (subjectText: string) => void
}

/**
 * Displays combined subject + memory search results in a vertical scroll layout.
 */
const UnifiedSearchResults: Component<UnifiedSearchResultsProps> = (props) => {
  const [sortMode, setSortMode] = createSignal<SortMode>("relevance")

  const totalResults = () =>
    props.subjects.length +
    props.memories.length +
    props.externalMemories.length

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
      {/* Loading state */}
      <Show when={props.isSearching}>
        <div class="flex-1 flex flex-col items-center justify-center gap-3 p-8">
          <Loader2 class="h-8 w-8 animate-spin text-primary" />
          <p class="text-sm text-muted-foreground">
            Searching memories and subjects...
          </p>
        </div>
      </Show>

      {/* Error state */}
      <Show when={!props.isSearching && props.error}>
        <div class="flex-1 flex flex-col items-center justify-center gap-3 p-8 text-center">
          <Brain class="h-10 w-10 text-destructive opacity-60" />
          <p class="text-sm text-destructive">{props.error}</p>
        </div>
      </Show>

      {/* Empty state */}
      <Show when={!props.isSearching && !props.error && totalResults() === 0}>
        <div class="flex-1 flex flex-col items-center justify-center gap-3 p-8 text-center">
          <Search class="h-10 w-10 text-muted-foreground opacity-40" />
          <p class="text-sm text-muted-foreground">
            No results found for "{props.searchTerm}"
          </p>
          <p class="text-xs text-muted-foreground/70">
            Try a different search term
          </p>
        </div>
      </Show>

      {/* Results */}
      <Show when={!props.isSearching && !props.error && totalResults() > 0}>
        <div class="flex-1 overflow-y-auto">
          {/* Results count */}
          <div class="px-4 py-2 bg-muted/30 border-b border-border">
            <p class="text-xs text-muted-foreground">
              {totalResults()} results for "{props.searchTerm}"
            </p>
          </div>

          {/* Subjects section */}
          <Show when={props.subjects.length > 0}>
            <div class="px-4 pt-3 pb-2">
              <h3 class="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">
                Subjects ({props.subjects.length})
              </h3>
              <div class="flex flex-wrap gap-1.5">
                <For each={props.subjects}>
                  {(subject) => (
                    <SubjectChip
                      name={subject.subjectText}
                      count={subject.pairCount}
                      similarity={subject.similarity}
                      onClick={() => props.onSubjectClick(subject)}
                    />
                  )}
                </For>
              </div>
            </div>
          </Show>

          {/* Memories section */}
          <Show when={props.memories.length > 0}>
            <div class="px-4 pt-3 pb-2">
              <div class="flex items-center justify-between mb-2">
                <h3 class="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                  Memories ({props.memories.length})
                </h3>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    setSortMode((m) =>
                      m === "relevance" ? "recency" : "relevance"
                    )
                  }
                  class="h-6 px-2 text-[10px] gap-1 text-muted-foreground hover:text-foreground"
                  aria-label={`Sort by ${sortMode() === "relevance" ? "recency" : "relevance"}`}
                >
                  <Show
                    when={sortMode() === "relevance"}
                    fallback={<Target class="h-3 w-3" />}
                  >
                    <Clock class="h-3 w-3" />
                  </Show>
                  {sortMode() === "relevance" ? "Recent" : "Relevant"}
                </Button>
              </div>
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
              </div>
            </div>
          </Show>

          {/* External memories section */}
          <Show when={props.externalMemories.length > 0}>
            <div class="px-4 pt-3 pb-4">
              <h3 class="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">
                External Memories ({props.externalMemories.length})
              </h3>
              <div class="space-y-2">
                <For each={props.externalMemories}>
                  {(em) => <ExternalMemoryListItem externalMemory={em} />}
                </For>
              </div>
            </div>
          </Show>
        </div>
      </Show>
    </div>
  )
}

export default UnifiedSearchResults

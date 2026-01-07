import { Info } from "lucide-solid"
import { Show } from "solid-js"
import { Memory } from "@/api/getMemories"
import { Button } from "@/components/ui/button"
import type { Pair, Subject } from "@/types/common"
import MemoriesListView from "./MemoriesListView"

interface PairSearchSectionProps {
  selectedSubject: Subject
  pairs: Pair[]
  pairsLoading: boolean
  pairsError: string | null
  hasMorePairs: boolean
  isLoadingMorePairs: boolean
  onPairSearch: (query: string) => void
  onLoadMorePairs: () => void
  onShowMemories: (memory: Memory) => void
}

export default function PairSearchSection(props: PairSearchSectionProps) {
  return (
    <div class="flex flex-col flex-1 gap-4">
      <div class="flex flex-col gap-4 pb-4 border-b border-border">
        <form
          class="flex gap-3 w-full"
          onSubmit={(e) => {
            e.preventDefault()
            const input = e.currentTarget.elements.namedItem(
              "pairSearch"
            ) as HTMLInputElement
            props.onPairSearch(input.value)
          }}
          autocomplete="off"
        >
          <input
            name="pairSearch"
            type="text"
            placeholder={`Search memories in '${props.selectedSubject.subject_text}'...`}
            class="flex-1 px-3 py-2 rounded border border-input bg-muted text-foreground text-sm focus:outline-none focus:border-primary"
            disabled={props.pairsLoading}
          />
          <Button
            type="submit"
            disabled={props.pairsLoading}
            class="h-10 px-4 rounded-md text-base font-medium bg-primary text-primary-foreground hover:bg-primary/90 disabled:bg-primary/70 disabled:cursor-not-allowed"
          >
            {props.pairsLoading ? "Searching..." : "Search"}
          </Button>
        </form>
        <Show when={props.pairsError}>
          <div class="text-destructive text-sm mt-1">{props.pairsError}</div>
        </Show>
      </div>
      <div class="flex-1 flex flex-col overflow-hidden">
        <Show when={!props.pairsLoading && props.pairs.length > 0}>
          <div class="flex-1 flex flex-col overflow-hidden">
            <MemoriesListView
              memories={props.pairs.slice().sort((a, b) => {
                // Always maintain chronological order (newest first) for pairs in a subject
                // Backend already returns them in chronological order, but ensure consistency
                const aTime = a.timestamp ? new Date(a.timestamp).getTime() : 0
                const bTime = b.timestamp ? new Date(b.timestamp).getTime() : 0
                return bTime - aTime
              })}
              onShowMemories={props.onShowMemories}
            />
            {/* Load more pairs button */}
            <Show when={props.hasMorePairs}>
              <div class="flex justify-center p-4 border-t border-border">
                <button
                  type="button"
                  onClick={props.onLoadMorePairs}
                  disabled={props.isLoadingMorePairs}
                  class="px-6 py-2 rounded-md text-sm font-medium text-primary border border-primary/30 hover:bg-primary/10 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                >
                  <Show
                    when={props.isLoadingMorePairs}
                    fallback="Load More"
                  >
                    <span class="flex items-center gap-2">
                      <div class="w-4 h-4 border-2 border-primary/30 border-t-primary rounded-full animate-spin" />
                      Loading older memories...
                    </span>
                  </Show>
                </button>
              </div>
            </Show>

            {/* Show when no more pairs available */}
            <Show when={!props.hasMorePairs && props.pairs.length > 0}>
              <div class="flex justify-center p-4 border-t border-border">
                <span class="text-xs text-muted-foreground">
                  No more memories to load
                </span>
              </div>
            </Show>
          </div>
        </Show>
        <Show when={!props.pairsLoading && props.pairs.length === 0 && !props.pairsError}>
          <div class="flex flex-col items-center justify-center flex-1 text-muted-foreground gap-3">
            <div class="w-12 h-12 rounded-full bg-muted flex items-center justify-center">
              <Info size={24} />
            </div>
            <p class="text-center">
              No memory pairs found for this subject.
            </p>
          </div>
        </Show>
        <Show when={props.pairsLoading}>
          <div class="flex flex-col items-center justify-center flex-1 text-muted-foreground gap-3">
            <div class="w-8 h-8 border-2 border-primary/30 border-t-primary rounded-full animate-spin" />
            <p class="text-lg">Loading recent memories...</p>
            <p class="text-sm text-muted-foreground/70">
              Fetching memories chronologically (newest first)
            </p>
          </div>
        </Show>
      </div>
    </div>
  )
}

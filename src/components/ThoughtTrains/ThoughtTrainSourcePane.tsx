import {
  type Component,
  createMemo,
  createSignal,
  For,
  onCleanup,
  Show,
} from "solid-js"
import { Loader2, Search } from "lucide-solid"
import type { Subject } from "@/types/common"
import type { Memory } from "@/types/memory"
import type { ThoughtTrain } from "@/api/thoughtTrains"
import { useUnifiedMemorySearch } from "@/hooks/useUnifiedMemorySearch"
import ThoughtTrainItemCard from "./ThoughtTrainItemCard"

interface ThoughtTrainSourcePaneProps {
  selectedTrain: ThoughtTrain | null
  subjects: Subject[]
  memories: Memory[]
  pairDetails: Record<string, { title: string; description: string }>
  onAddItem: (item: {
    item_type: "subject" | "memory"
    reference_id: string
    label: string
  }) => void
}

const ThoughtTrainSourcePane: Component<ThoughtTrainSourcePaneProps> = (
  props
) => {
  const [searchTerm, setSearchTerm] = createSignal("")
  const unifiedSearch = useUnifiedMemorySearch()

  // Debounce semantic search by 300ms
  let debounceTimer: ReturnType<typeof setTimeout> | undefined
  onCleanup(() => clearTimeout(debounceTimer))

  const handleSearchInput = (value: string) => {
    setSearchTerm(value)
    clearTimeout(debounceTimer)
    if (!value.trim()) {
      unifiedSearch.clear()
      return
    }
    debounceTimer = setTimeout(() => {
      unifiedSearch.search(value.trim())
    }, 300)
  }

  const isSearchActive = () => searchTerm().trim().length > 0

  // When searching: use semantic search results. Otherwise: use prop data.
  const displaySubjects = createMemo(() => {
    if (!isSearchActive()) return props.subjects
    return unifiedSearch.subjects
  })

  const displayMemories = createMemo(() => {
    if (!isSearchActive()) return props.memories
    return unifiedSearch.memories
  })

  // Merge prop pairDetails with search pairDetails for labels
  const displayPairDetails = createMemo(
    (): Record<string, { title: string; description: string }> => {
      if (!isSearchActive()) return props.pairDetails
      return unifiedSearch.pairDetails as Record<
        string,
        { title: string; description: string }
      >
    }
  )

  // Track which items are already in the selected train
  const addedReferenceIds = createMemo(() => {
    const train = props.selectedTrain
    if (!train) return new Set<string>()
    return new Set(train.items.map((i) => i.reference_id))
  })

  const handleDragStart = (
    e: DragEvent,
    item: {
      item_type: "subject" | "memory"
      reference_id: string
      label: string
    }
  ) => {
    e.dataTransfer!.setData(
      "application/x-thought-train-item",
      JSON.stringify(item)
    )
    e.dataTransfer!.effectAllowed = "copy"
  }

  return (
    <div class="flex flex-col h-full border-r border-border min-w-0">
      {/* Search */}
      <div class="p-2 border-b border-border">
        <div class="relative">
          <Search class="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <input
            type="text"
            placeholder="Search subjects & memories..."
            value={searchTerm()}
            onInput={(e) => handleSearchInput(e.currentTarget.value)}
            class="w-full pl-8 pr-3 py-1.5 text-xs rounded-md border border-border bg-background text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
          />
        </div>
      </div>

      {/* Scrollable content */}
      <div class="flex-1 overflow-y-auto p-2 space-y-3">
        <Show when={unifiedSearch.isSearching}>
          <div class="flex items-center gap-2 px-1 py-2 text-xs text-muted-foreground">
            <Loader2 class="h-3.5 w-3.5 animate-spin" />
            Searching...
          </div>
        </Show>

        <Show when={unifiedSearch.error}>
          <p class="text-xs text-destructive px-1 py-2">
            {unifiedSearch.error}
          </p>
        </Show>

        {/* Subjects section */}
        <div>
          <h4 class="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold mb-1.5 px-1">
            Subjects ({displaySubjects().length})
          </h4>
          <div class="space-y-1">
            <For each={displaySubjects()}>
              {(subject) => (
                <ThoughtTrainItemCard
                  itemType="subject"
                  label={subject.subjectText}
                  mode="source"
                  alreadyAdded={addedReferenceIds().has(subject.id)}
                  draggable={!addedReferenceIds().has(subject.id)}
                  onDragStart={(e) =>
                    handleDragStart(e, {
                      item_type: "subject",
                      reference_id: subject.id,
                      label: subject.subjectText,
                    })
                  }
                  onAdd={() =>
                    props.onAddItem({
                      item_type: "subject",
                      reference_id: subject.id,
                      label: subject.subjectText,
                    })
                  }
                />
              )}
            </For>
            <Show
              when={
                !unifiedSearch.isSearching && displaySubjects().length === 0
              }
            >
              <p class="text-xs text-muted-foreground px-1 py-2">
                No subjects found
              </p>
            </Show>
          </div>
        </div>

        {/* Memories section */}
        <div>
          <h4 class="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold mb-1.5 px-1">
            Memories ({displayMemories().length})
          </h4>
          <div class="space-y-1">
            <For each={displayMemories()}>
              {(memory) => {
                const detail = () => displayPairDetails()[memory.id]
                const label = () =>
                  detail()?.title ?? `Memory ${memory.id.slice(0, 8)}`
                return (
                  <ThoughtTrainItemCard
                    itemType="memory"
                    label={label()}
                    mode="source"
                    alreadyAdded={addedReferenceIds().has(memory.id)}
                    draggable={!addedReferenceIds().has(memory.id)}
                    onDragStart={(e) =>
                      handleDragStart(e, {
                        item_type: "memory",
                        reference_id: memory.id,
                        label: label(),
                      })
                    }
                    onAdd={() =>
                      props.onAddItem({
                        item_type: "memory",
                        reference_id: memory.id,
                        label: label(),
                      })
                    }
                  />
                )
              }}
            </For>
            <Show
              when={
                !unifiedSearch.isSearching && displayMemories().length === 0
              }
            >
              <p class="text-xs text-muted-foreground px-1 py-2">
                No memories found
              </p>
            </Show>
          </div>
        </div>
      </div>
    </div>
  )
}

export default ThoughtTrainSourcePane

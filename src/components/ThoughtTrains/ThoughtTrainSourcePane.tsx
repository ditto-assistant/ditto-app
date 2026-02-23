import { type Component, createMemo, createSignal, For, Show } from "solid-js"
import { Search } from "lucide-solid"
import { useTopSubjects } from "@/hooks/useTopSubjects"
import { useSubjectGraph } from "@/hooks/useSubjectGraph"
import type { ThoughtTrain } from "@/api/thoughtTrains"
import ThoughtTrainItemCard from "./ThoughtTrainItemCard"

interface ThoughtTrainSourcePaneProps {
  selectedTrain: ThoughtTrain | null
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
  const topSubjectsQuery = useTopSubjects()
  const subjectGraph = useSubjectGraph(7)

  const subjects = createMemo(() => {
    if (topSubjectsQuery.isLoading() || topSubjectsQuery.isPending()) return []
    return topSubjectsQuery.subjects()
  })

  const memories = createMemo(() => {
    if (subjectGraph.isLoading) return []
    const data = subjectGraph.data
    if (!data) return []
    return data.memories ?? []
  })

  const pairDetails = createMemo(() => {
    if (subjectGraph.isLoading)
      return {} as Record<string, { title: string; description: string }>
    return subjectGraph.data?.details ?? {}
  })

  // Filter subjects/memories by search term
  const filteredSubjects = createMemo(() => {
    const term = searchTerm().toLowerCase()
    if (!term) return subjects()
    return subjects().filter(
      (s) =>
        s.subjectText.toLowerCase().includes(term) ||
        (s.description && s.description.toLowerCase().includes(term))
    )
  })

  const filteredMemories = createMemo(() => {
    const term = searchTerm().toLowerCase()
    const details = pairDetails()
    const mems = memories()
    if (!term) return mems
    return mems.filter((m) => {
      const detail = details[m.id]
      if (!detail) return false
      return (
        detail.title.toLowerCase().includes(term) ||
        detail.description.toLowerCase().includes(term)
      )
    })
  })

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
            onInput={(e) => setSearchTerm(e.currentTarget.value)}
            class="w-full pl-8 pr-3 py-1.5 text-xs rounded-md border border-border bg-background text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
          />
        </div>
      </div>

      {/* Scrollable content */}
      <div class="flex-1 overflow-y-auto p-2 space-y-3">
        {/* Subjects section */}
        <div>
          <h4 class="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold mb-1.5 px-1">
            Subjects ({filteredSubjects().length})
          </h4>
          <div class="space-y-1">
            <For each={filteredSubjects()}>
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
            <Show when={filteredSubjects().length === 0}>
              <p class="text-xs text-muted-foreground px-1 py-2">
                No subjects found
              </p>
            </Show>
          </div>
        </div>

        {/* Memories section */}
        <div>
          <h4 class="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold mb-1.5 px-1">
            Memories ({filteredMemories().length})
          </h4>
          <div class="space-y-1">
            <For each={filteredMemories()}>
              {(memory) => {
                const detail = () => pairDetails()[memory.id]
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
            <Show when={filteredMemories().length === 0}>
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

import { type Component, createEffect, createMemo, createSignal, Show } from "solid-js"
import { Workflow } from "lucide-solid"
import {
  useAddThoughtTrainItem,
  useCreateThoughtTrain,
  useDeleteThoughtTrain,
  useRemoveThoughtTrainItem,
  useReorderThoughtTrainItems,
  useSetActiveThoughtTrain,
  useThoughtTrains,
  useUpdateThoughtTrain,
} from "@/hooks/useThoughtTrains"
import type { ThoughtTrain } from "@/api/thoughtTrains"
import ThoughtTrainHeader from "./ThoughtTrainHeader"
import ThoughtTrainSourcePane from "./ThoughtTrainSourcePane"
import ThoughtTrainCanvas from "./ThoughtTrainCanvas"

const ThoughtTrainWorkspace: Component = () => {
  const trainsQuery = useThoughtTrains()
  const createTrain = useCreateThoughtTrain()
  const deleteTrain = useDeleteThoughtTrain()
  const updateTrain = useUpdateThoughtTrain()
  const addItem = useAddThoughtTrainItem()
  const removeItem = useRemoveThoughtTrainItem()
  const reorderItems = useReorderThoughtTrainItems()
  const setActive = useSetActiveThoughtTrain()

  const [selectedTrainId, setSelectedTrainId] = createSignal<number | null>(
    null
  )

  const trains = createMemo((): ThoughtTrain[] => {
    if (trainsQuery.isLoading) return []
    return (trainsQuery.data ?? []) as ThoughtTrain[]
  })

  // Auto-select the active train on first load, or the first train
  createEffect(() => {
    const t = trains()
    if (t.length > 0 && selectedTrainId() === null) {
      const active = t.find((tr) => tr.is_active)
      setSelectedTrainId(active ? active.id : t[0].id)
    }
  })

  // Keep selectedTrainId in sync if the selected train gets deleted
  createEffect(() => {
    const t = trains()
    const current = selectedTrainId()
    if (current !== null && !t.find((tr) => tr.id === current)) {
      setSelectedTrainId(t.length > 0 ? t[0].id : null)
    }
  })

  const selectedTrain = createMemo(() => {
    const id = selectedTrainId()
    if (id === null) return null
    return trains().find((t) => t.id === id) ?? null
  })

  const handleCreateTrain = (name: string) => {
    createTrain.mutate(name, {
      onSuccess: (newTrain: ThoughtTrain) => {
        setSelectedTrainId(newTrain.id)
      },
    })
  }

  const handleDeleteTrain = (trainId: number) => {
    deleteTrain.mutate(trainId)
  }

  const handleRenameTrain = (trainId: number, name: string) => {
    updateTrain.mutate({ trainId, updates: { name } })
  }

  const handleToggleActive = (trainId: number, active: boolean) => {
    setActive.mutate(active ? trainId : null)
  }

  const handleAddItem = (item: {
    item_type: "subject" | "memory"
    reference_id: string
    label: string
  }) => {
    const id = selectedTrainId()
    if (id === null) return
    addItem.mutate({ trainId: id, item })
  }

  const handleRemoveItem = (itemId: number) => {
    const id = selectedTrainId()
    if (id === null) return
    removeItem.mutate({ trainId: id, itemId })
  }

  const handleReorder = (itemIds: number[]) => {
    const id = selectedTrainId()
    if (id === null) return
    reorderItems.mutate({ trainId: id, itemIds })
  }

  return (
    <div class="flex flex-col h-full overflow-hidden bg-background">
      <ThoughtTrainHeader
        trains={trains()}
        selectedTrainId={selectedTrainId()}
        isLoading={trainsQuery.isLoading}
        onSelect={setSelectedTrainId}
        onCreateTrain={handleCreateTrain}
        onDeleteTrain={handleDeleteTrain}
        onRenameTrain={handleRenameTrain}
        onToggleActive={handleToggleActive}
      />

      <Show
        when={selectedTrain()}
        fallback={
          <div class="flex-1 flex flex-col items-center justify-center p-6 text-center">
            <Workflow class="h-10 w-10 text-muted-foreground mb-3" />
            <p class="text-sm text-muted-foreground">
              {trains().length === 0
                ? "Create your first thought train to curate context for Ditto"
                : "Select a thought train to get started"}
            </p>
          </div>
        }
      >
        <div class="flex flex-1 min-h-0">
          <div class="w-[45%] min-w-0">
            <ThoughtTrainSourcePane
              selectedTrain={selectedTrain()}
              onAddItem={handleAddItem}
            />
          </div>
          <ThoughtTrainCanvas
            train={selectedTrain()!}
            onRemoveItem={handleRemoveItem}
            onReorder={handleReorder}
            onDropNewItem={handleAddItem}
          />
        </div>
      </Show>
    </div>
  )
}

export default ThoughtTrainWorkspace

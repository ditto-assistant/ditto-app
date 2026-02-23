import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  Show,
} from "solid-js"
import { Maximize2, Workflow } from "lucide-solid"
import { SolidFlowProvider } from "@dschz/solid-flow"
import {
  useAddThoughtTrainItem,
  useCreateEdge,
  useCreateThoughtTrain,
  useDeleteEdge,
  useDeleteThoughtTrain,
  useRemoveThoughtTrainItem,
  useSetActiveThoughtTrain,
  useThoughtTrains,
  useUpdateItemPosition,
  useUpdateThoughtTrain,
} from "@/hooks/useThoughtTrains"
import { ModalId, useModal } from "@/hooks/useModal"
import type { ThoughtTrain } from "@/api/thoughtTrains"
import { Button } from "@/components/ui/button"
import ThoughtTrainHeader from "./ThoughtTrainHeader"
import ThoughtTrainSourcePane from "./ThoughtTrainSourcePane"
import ThoughtTrainCanvas from "./ThoughtTrainCanvas"

interface ThoughtTrainWorkspaceProps {
  context?: "sidebar" | "modal"
}

const ThoughtTrainWorkspace: Component<ThoughtTrainWorkspaceProps> = (
  props
) => {
  const trainsQuery = useThoughtTrains()
  const createTrain = useCreateThoughtTrain()
  const deleteTrain = useDeleteThoughtTrain()
  const updateTrain = useUpdateThoughtTrain()
  const addItem = useAddThoughtTrainItem()
  const removeItem = useRemoveThoughtTrainItem()
  const setActive = useSetActiveThoughtTrain()
  const updatePosition = useUpdateItemPosition()
  const createEdge = useCreateEdge()
  const deleteEdge = useDeleteEdge()
  const modal = useModal()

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
    x?: number
    y?: number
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

  const handleUpdatePosition = (itemId: number, x: number, y: number) => {
    const id = selectedTrainId()
    if (id === null) return
    updatePosition.mutate({ trainId: id, itemId, x, y })
  }

  const handleConnect = (sourceItemId: number, targetItemId: number) => {
    const id = selectedTrainId()
    if (id === null) return
    createEdge.mutate({ trainId: id, sourceItemId, targetItemId })
  }

  const handleDeleteEdge = (edgeId: number) => {
    const id = selectedTrainId()
    if (id === null) return
    deleteEdge.mutate({ trainId: id, edgeId })
  }

  const isModal = () => props.context === "modal"

  return (
    <div class="flex flex-col h-full overflow-hidden bg-background">
      <div class="flex items-center">
        <div class="flex-1 min-w-0">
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
        </div>
        <Show when={!isModal()}>
          <Button
            variant="ghost"
            size="sm"
            class="h-7 w-7 p-0 shrink-0 mr-2"
            onClick={modal.createOpenHandler(ModalId.thoughtTrains)}
            aria-label="Open full screen designer"
          >
            <Maximize2 class="h-3.5 w-3.5" />
          </Button>
        </Show>
      </div>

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
          <div class={isModal() ? "w-[250px] shrink-0" : "w-[45%] min-w-0"}>
            <ThoughtTrainSourcePane
              selectedTrain={selectedTrain()}
              onAddItem={handleAddItem}
            />
          </div>
          <SolidFlowProvider>
            <ThoughtTrainCanvas
              train={selectedTrain()!}
              onRemoveItem={handleRemoveItem}
              onUpdatePosition={handleUpdatePosition}
              onConnect={handleConnect}
              onDeleteEdge={handleDeleteEdge}
              onDropNewItem={handleAddItem}
            />
          </SolidFlowProvider>
        </div>
      </Show>
    </div>
  )
}

export default ThoughtTrainWorkspace

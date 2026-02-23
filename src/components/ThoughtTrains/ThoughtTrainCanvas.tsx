import { type Component, createSignal, For, Show } from "solid-js"
import { Workflow } from "lucide-solid"
import type { ThoughtTrain } from "@/api/thoughtTrains"
import ThoughtTrainItemCard from "./ThoughtTrainItemCard"

interface ThoughtTrainCanvasProps {
  train: ThoughtTrain
  onRemoveItem: (itemId: number) => void
  onReorder: (itemIds: number[]) => void
  onDropNewItem: (item: {
    item_type: "subject" | "memory"
    reference_id: string
    label: string
  }) => void
}

const ThoughtTrainCanvas: Component<ThoughtTrainCanvasProps> = (props) => {
  const [isDragOver, setIsDragOver] = createSignal(false)
  const [dragOverIndex, setDragOverIndex] = createSignal<number | null>(null)

  const sortedItems = () =>
    [...props.train.items].sort((a, b) => a.position - b.position)

  const handleDragOver = (e: DragEvent) => {
    e.preventDefault()
    e.dataTransfer!.dropEffect = "copy"
    setIsDragOver(true)
  }

  const handleDragLeave = (e: DragEvent) => {
    // Only set false if we're leaving the canvas itself
    const relatedTarget = e.relatedTarget as HTMLElement | null
    if (relatedTarget && (e.currentTarget as HTMLElement).contains(relatedTarget)) {
      return
    }
    setIsDragOver(false)
    setDragOverIndex(null)
  }

  const handleDrop = (e: DragEvent) => {
    e.preventDefault()
    setIsDragOver(false)
    setDragOverIndex(null)

    const raw = e.dataTransfer?.getData("application/x-thought-train-item")
    if (!raw) return

    try {
      const item = JSON.parse(raw)
      // Check if it's a new item (from source pane) or existing (reorder)
      if (item.item_type && item.reference_id && item.label) {
        // Check if already exists
        const exists = props.train.items.some(
          (i) => i.reference_id === item.reference_id
        )
        if (!exists) {
          props.onDropNewItem(item)
        }
      }
    } catch {
      // Invalid drag data
    }
  }

  // Intra-canvas reorder via drag
  const handleItemDragStart = (e: DragEvent, itemId: number) => {
    e.dataTransfer!.setData("application/x-thought-train-reorder", String(itemId))
    e.dataTransfer!.effectAllowed = "move"
  }

  const handleItemDragOver = (e: DragEvent, index: number) => {
    e.preventDefault()
    e.dataTransfer!.dropEffect = "move"
    setDragOverIndex(index)
  }

  const handleItemDrop = (e: DragEvent, targetIndex: number) => {
    e.preventDefault()
    e.stopPropagation()
    setDragOverIndex(null)

    const draggedIdStr = e.dataTransfer?.getData("application/x-thought-train-reorder")
    if (!draggedIdStr) return

    const draggedId = Number(draggedIdStr)
    const items = sortedItems()
    const draggedIndex = items.findIndex((i) => i.id === draggedId)
    if (draggedIndex === -1 || draggedIndex === targetIndex) return

    // Build new order
    const newOrder = items.map((i) => i.id)
    const [removed] = newOrder.splice(draggedIndex, 1)
    newOrder.splice(targetIndex, 0, removed)
    props.onReorder(newOrder)
  }

  return (
    <div
      class="flex flex-col h-full min-w-0 flex-1"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <Show
        when={sortedItems().length > 0}
        fallback={
          <div class="flex-1 flex flex-col items-center justify-center p-4 text-center">
            <div
              class={`p-4 rounded-xl border-2 border-dashed transition-colors ${
                isDragOver()
                  ? "border-primary bg-primary/5"
                  : "border-border"
              }`}
            >
              <Workflow class="h-8 w-8 text-muted-foreground mx-auto mb-2" />
              <p class="text-sm text-muted-foreground">
                Drag subjects & memories here
              </p>
              <p class="text-xs text-muted-foreground mt-1">
                or use the + button in the left pane
              </p>
            </div>
          </div>
        }
      >
        <div
          class={`flex-1 overflow-y-auto p-2 space-y-1 ${
            isDragOver() ? "bg-primary/5" : ""
          }`}
        >
          <For each={sortedItems()}>
            {(item, index) => (
              <div
                class={`transition-all ${
                  dragOverIndex() === index()
                    ? "border-t-2 border-primary pt-1"
                    : ""
                }`}
                onDragOver={(e) => handleItemDragOver(e, index())}
                onDrop={(e) => handleItemDrop(e, index())}
              >
                <ThoughtTrainItemCard
                  itemType={item.item_type}
                  label={item.label}
                  mode="canvas"
                  draggable
                  onDragStart={(e) => handleItemDragStart(e, item.id)}
                  onRemove={() => props.onRemoveItem(item.id)}
                />
              </div>
            )}
          </For>
        </div>
      </Show>
    </div>
  )
}

export default ThoughtTrainCanvas

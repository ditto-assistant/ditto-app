import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  Show,
} from "solid-js"
import {
  Brain,
  ChevronLeft,
  ChevronRight,
  MessageCircle,
  StickyNote,
  Workflow,
  X,
} from "lucide-solid"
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
  useUpdateNoteContent,
  useUpdateThoughtTrain,
} from "@/hooks/useThoughtTrains"
import { useTopSubjects } from "@/hooks/useTopSubjects"
import { useSubjectGraph } from "@/hooks/useSubjectGraph"
import { ModalId, useModal } from "@/hooks/useModal"
import type { ThoughtTrain } from "@/api/thoughtTrains"
import type { Subject } from "@/types/common"
import type { Memory } from "@/types/memory"
import { getMemoryText } from "@/lib/memory-utils"
import { track } from "@/lib/analytics"
import { Button } from "@/components/ui/button"
import ThoughtTrainHeader from "./ThoughtTrainHeader"
import ThoughtTrainSourcePane from "./ThoughtTrainSourcePane"
import ThoughtTrainCanvas from "./ThoughtTrainCanvas"

type DetailState =
  | { type: "none" }
  | { type: "subject"; subject: Subject }
  | {
      type: "memory"
      memory: Memory
      detail: { title: string; description: string }
    }
  | { type: "note"; itemId: number; label: string; content: string }
  | { type: "new-note" }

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
  const updateNoteContent = useUpdateNoteContent()
  const modal = useModal()

  // Lifted data hooks (shared between source pane and detail panel)
  const topSubjectsQuery = useTopSubjects()
  const subjectGraph = useSubjectGraph(7)

  const [selectedTrainId, setSelectedTrainId] = createSignal<number | null>(
    null
  )
  const [sourcePaneOpen, setSourcePaneOpen] = createSignal(true)
  const [detailState, setDetailState] = createSignal<DetailState>({
    type: "none",
  })

  const trains = createMemo((): ThoughtTrain[] => {
    if (trainsQuery.isLoading) return []
    return (trainsQuery.data ?? []) as ThoughtTrain[]
  })

  const subjects = createMemo((): Subject[] => {
    if (topSubjectsQuery.isLoading() || topSubjectsQuery.isPending()) return []
    return topSubjectsQuery.subjects()
  })

  const memories = createMemo((): Memory[] => {
    if (subjectGraph.isLoading) return []
    const data = subjectGraph.data
    if (!data) return []
    return data.memories ?? []
  })

  const pairDetails = createMemo(
    (): Record<string, { title: string; description: string }> => {
      if (subjectGraph.isLoading) return {}
      return subjectGraph.data?.details ?? {}
    }
  )

  // Auto-create a "Default" train if none exist, then auto-select
  let hasAutoCreated = false
  createEffect(() => {
    const t = trains()
    if (!trainsQuery.isLoading && t.length === 0 && !hasAutoCreated) {
      hasAutoCreated = true
      createTrain.mutate("Default", {
        onSuccess: (newTrain: ThoughtTrain) => {
          setSelectedTrainId(newTrain.id)
        },
      })
      return
    }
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
    track("thought_trains", { action: "create" })
    createTrain.mutate(name, {
      onSuccess: (newTrain: ThoughtTrain) => {
        setSelectedTrainId(newTrain.id)
      },
    })
  }

  const handleDeleteTrain = (trainId: number) => {
    track("thought_trains", { action: "delete" })
    deleteTrain.mutate(trainId)
  }

  const handleRenameTrain = (trainId: number, name: string) => {
    track("thought_trains", { action: "rename" })
    updateTrain.mutate({ trainId, updates: { name } })
  }

  const handleToggleActive = (trainId: number, active: boolean) => {
    track("thought_trains", {
      action: active ? "activate" : "deactivate",
    })
    setActive.mutate(active ? trainId : null)
  }

  const handleAddItem = (item: {
    item_type: "subject" | "memory" | "note"
    reference_id: string
    label: string
    x?: number
    y?: number
    content?: string
  }) => {
    const id = selectedTrainId()
    if (id === null) return
    track("thought_trains", { action: "add_item", context: item.item_type })
    addItem.mutate({ trainId: id, item })
  }

  const handleRemoveItem = (itemId: number) => {
    const id = selectedTrainId()
    if (id === null) return
    track("thought_trains", { action: "remove_item" })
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
    track("thought_trains", { action: "connect_nodes" })
    createEdge.mutate({ trainId: id, sourceItemId, targetItemId })
  }

  const handleDeleteEdge = (edgeId: number) => {
    const id = selectedTrainId()
    if (id === null) return
    track("thought_trains", { action: "disconnect_nodes" })
    deleteEdge.mutate({ trainId: id, edgeId })
  }

  const handleNodeClick = (itemId: number) => {
    const train = selectedTrain()
    if (!train) return
    const item = train.items.find((i) => i.id === itemId)
    if (!item) return

    if (item.item_type === "subject") {
      const subject = subjects().find((s) => s.id === item.reference_id)
      if (subject) {
        setDetailState({ type: "subject", subject })
      }
    } else if (item.item_type === "memory") {
      const memory = memories().find((m) => m.id === item.reference_id)
      const detail = pairDetails()[item.reference_id]
      if (memory && detail) {
        setDetailState({ type: "memory", memory, detail })
      }
    } else if (item.item_type === "note") {
      setDetailState({
        type: "note",
        itemId: item.id,
        label: item.label,
        content: item.content ?? "",
      })
    }
  }

  const isModal = () => props.context === "modal"

  return (
    <div class="flex flex-col h-full overflow-hidden bg-background relative">
      <ThoughtTrainHeader
        trains={trains()}
        selectedTrainId={selectedTrainId()}
        isLoading={trainsQuery.isLoading}
        isModal={isModal()}
        onSelect={setSelectedTrainId}
        onCreateTrain={handleCreateTrain}
        onDeleteTrain={handleDeleteTrain}
        onRenameTrain={handleRenameTrain}
        onToggleActive={handleToggleActive}
        onAddNote={() => setDetailState({ type: "new-note" })}
        onOpenFullScreen={modal.createOpenHandler(ModalId.thoughtTrains)}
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
          <Show when={sourcePaneOpen()}>
            <div class={isModal() ? "w-[250px] shrink-0" : "w-[45%] min-w-0"}>
              <ThoughtTrainSourcePane
                selectedTrain={selectedTrain()}
                subjects={subjects()}
                memories={memories()}
                pairDetails={pairDetails()}
                onAddItem={handleAddItem}
              />
            </div>
          </Show>
          <button
            onClick={() => setSourcePaneOpen(!sourcePaneOpen())}
            class="flex items-center justify-center w-5 shrink-0 border-r border-border hover:bg-muted/50 transition-colors"
            aria-label={
              sourcePaneOpen() ? "Collapse source pane" : "Expand source pane"
            }
          >
            {sourcePaneOpen() ? (
              <ChevronLeft class="h-3.5 w-3.5 text-muted-foreground" />
            ) : (
              <ChevronRight class="h-3.5 w-3.5 text-muted-foreground" />
            )}
          </button>
          <SolidFlowProvider>
            <ThoughtTrainCanvas
              train={selectedTrain()!}
              onRemoveItem={handleRemoveItem}
              onUpdatePosition={handleUpdatePosition}
              onConnect={handleConnect}
              onDeleteEdge={handleDeleteEdge}
              onDropNewItem={handleAddItem}
              onNodeClick={handleNodeClick}
            />
          </SolidFlowProvider>
        </div>
      </Show>

      {/* Node detail panel overlay */}
      <Show when={detailState().type !== "none"}>
        <div
          class="absolute inset-0 z-50 flex items-center justify-center bg-black/30"
          onClick={() => setDetailState({ type: "none" })}
        >
          <div
            class="bg-background border border-border rounded-lg shadow-lg max-w-sm w-full mx-4 max-h-[80%] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <Show when={detailState().type === "subject"}>
              {(() => {
                const state = detailState() as {
                  type: "subject"
                  subject: Subject
                }
                return (
                  <>
                    <div class="flex items-center gap-2 p-3 border-b border-border">
                      <Brain class="h-4 w-4 text-emerald-500 shrink-0" />
                      <h3 class="text-sm font-medium text-foreground flex-1 truncate">
                        {state.subject.subjectText}
                      </h3>
                      <button
                        onClick={() => setDetailState({ type: "none" })}
                        class="p-1 hover:bg-muted rounded"
                        aria-label="Close detail panel"
                      >
                        <X class="h-3.5 w-3.5 text-muted-foreground" />
                      </button>
                    </div>
                    <div class="p-3">
                      <Show
                        when={state.subject.description}
                        fallback={
                          <p class="text-xs text-muted-foreground italic">
                            No description available
                          </p>
                        }
                      >
                        <p class="text-xs text-foreground leading-relaxed">
                          {state.subject.description}
                        </p>
                      </Show>
                      <Show when={state.subject.pairCount}>
                        <p class="text-[10px] text-muted-foreground mt-2">
                          {state.subject.pairCount} related memories
                        </p>
                      </Show>
                    </div>
                  </>
                )
              })()}
            </Show>

            <Show when={detailState().type === "memory"}>
              {(() => {
                const state = detailState() as {
                  type: "memory"
                  memory: Memory
                  detail: { title: string; description: string }
                }
                const text = getMemoryText(state.memory)
                const truncatedPrompt =
                  text.prompt.length > 200
                    ? text.prompt.slice(0, 200) + "..."
                    : text.prompt
                const truncatedResponse =
                  text.response.length > 200
                    ? text.response.slice(0, 200) + "..."
                    : text.response
                return (
                  <>
                    <div class="flex items-center gap-2 p-3 border-b border-border">
                      <MessageCircle class="h-4 w-4 text-blue-500 shrink-0" />
                      <h3 class="text-sm font-medium text-foreground flex-1 truncate">
                        {state.detail.title}
                      </h3>
                      <button
                        onClick={() => setDetailState({ type: "none" })}
                        class="p-1 hover:bg-muted rounded"
                        aria-label="Close detail panel"
                      >
                        <X class="h-3.5 w-3.5 text-muted-foreground" />
                      </button>
                    </div>
                    <div class="p-3 space-y-3">
                      <Show when={state.detail.description}>
                        <p class="text-xs text-muted-foreground">
                          {state.detail.description}
                        </p>
                      </Show>
                      <Show when={truncatedPrompt}>
                        <div>
                          <p class="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold mb-1">
                            User
                          </p>
                          <div class="text-xs text-foreground bg-muted/50 p-2 rounded border border-border">
                            {truncatedPrompt}
                          </div>
                        </div>
                      </Show>
                      <Show when={truncatedResponse}>
                        <div>
                          <p class="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold mb-1">
                            Response
                          </p>
                          <div class="text-xs text-foreground bg-muted/50 p-2 rounded border border-border">
                            {truncatedResponse}
                          </div>
                        </div>
                      </Show>
                    </div>
                  </>
                )
              })()}
            </Show>

            <Show when={detailState().type === "note"}>
              {(() => {
                const state = detailState() as {
                  type: "note"
                  itemId: number
                  label: string
                  content: string
                }
                const [editLabel, setEditLabel] = createSignal(state.label)
                const [editContent, setEditContent] = createSignal(
                  state.content
                )
                return (
                  <>
                    <div class="flex items-center gap-2 p-3 border-b border-border">
                      <StickyNote class="h-4 w-4 text-amber-500 shrink-0" />
                      <h3 class="text-sm font-medium text-foreground flex-1 truncate">
                        Edit Note
                      </h3>
                      <button
                        onClick={() => setDetailState({ type: "none" })}
                        class="p-1 hover:bg-muted rounded"
                        aria-label="Close detail panel"
                      >
                        <X class="h-3.5 w-3.5 text-muted-foreground" />
                      </button>
                    </div>
                    <div class="p-3 space-y-3">
                      <div>
                        <label class="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold mb-1 block">
                          Title
                        </label>
                        <input
                          type="text"
                          value={editLabel()}
                          onInput={(e) => setEditLabel(e.currentTarget.value)}
                          class="w-full text-xs bg-background border border-border rounded-md px-2 py-1.5 text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                        />
                      </div>
                      <div>
                        <label class="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold mb-1 block">
                          Content
                        </label>
                        <textarea
                          value={editContent()}
                          onInput={(e) => setEditContent(e.currentTarget.value)}
                          rows={6}
                          class="w-full text-xs bg-background border border-border rounded-md px-2 py-1.5 text-foreground focus:outline-none focus:ring-1 focus:ring-primary resize-y"
                          placeholder="Write your thoughts..."
                        />
                      </div>
                      <div class="flex justify-end gap-2">
                        <Button
                          variant="ghost"
                          size="sm"
                          class="text-xs"
                          onClick={() => setDetailState({ type: "none" })}
                        >
                          Cancel
                        </Button>
                        <Button
                          size="sm"
                          class="text-xs"
                          onClick={() => {
                            const id = selectedTrainId()
                            if (id === null) return
                            track("thought_trains", {
                              action: "update_note",
                            })
                            updateNoteContent.mutate({
                              trainId: id,
                              itemId: state.itemId,
                              content: editContent(),
                              label: editLabel(),
                            })
                            setDetailState({ type: "none" })
                          }}
                        >
                          Save
                        </Button>
                      </div>
                    </div>
                  </>
                )
              })()}
            </Show>

            <Show when={detailState().type === "new-note"}>
              {(() => {
                const [noteLabel, setNoteLabel] = createSignal("")
                const [noteContent, setNoteContent] = createSignal("")
                return (
                  <>
                    <div class="flex items-center gap-2 p-3 border-b border-border">
                      <StickyNote class="h-4 w-4 text-amber-500 shrink-0" />
                      <h3 class="text-sm font-medium text-foreground flex-1 truncate">
                        New Note
                      </h3>
                      <button
                        onClick={() => setDetailState({ type: "none" })}
                        class="p-1 hover:bg-muted rounded"
                        aria-label="Close detail panel"
                      >
                        <X class="h-3.5 w-3.5 text-muted-foreground" />
                      </button>
                    </div>
                    <div class="p-3 space-y-3">
                      <div>
                        <label class="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold mb-1 block">
                          Title
                        </label>
                        <input
                          type="text"
                          value={noteLabel()}
                          onInput={(e) => setNoteLabel(e.currentTarget.value)}
                          class="w-full text-xs bg-background border border-border rounded-md px-2 py-1.5 text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                          placeholder="Note title..."
                          autofocus
                        />
                      </div>
                      <div>
                        <label class="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold mb-1 block">
                          Content
                        </label>
                        <textarea
                          value={noteContent()}
                          onInput={(e) => setNoteContent(e.currentTarget.value)}
                          rows={6}
                          class="w-full text-xs bg-background border border-border rounded-md px-2 py-1.5 text-foreground focus:outline-none focus:ring-1 focus:ring-primary resize-y"
                          placeholder="Write your thoughts..."
                        />
                      </div>
                      <div class="flex justify-end gap-2">
                        <Button
                          variant="ghost"
                          size="sm"
                          class="text-xs"
                          onClick={() => setDetailState({ type: "none" })}
                        >
                          Cancel
                        </Button>
                        <Button
                          size="sm"
                          class="text-xs"
                          disabled={!noteLabel().trim()}
                          onClick={() => {
                            handleAddItem({
                              item_type: "note",
                              reference_id: "",
                              label: noteLabel().trim(),
                              content: noteContent(),
                            })
                            setDetailState({ type: "none" })
                          }}
                        >
                          Add Note
                        </Button>
                      </div>
                    </div>
                  </>
                )
              })()}
            </Show>
          </div>
        </div>
      </Show>
    </div>
  )
}

export default ThoughtTrainWorkspace

import { type Component, createSignal, For, Show } from "solid-js"
import { Check, Pen, Plus, Trash2, X } from "lucide-solid"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import type { ThoughtTrain } from "@/api/thoughtTrains"
import { MAX_THOUGHT_TRAINS } from "@/api/thoughtTrains"

interface ThoughtTrainHeaderProps {
  trains: ThoughtTrain[]
  selectedTrainId: number | null
  isLoading: boolean
  onSelect: (trainId: number | null) => void
  onCreateTrain: (name: string) => void
  onDeleteTrain: (trainId: number) => void
  onRenameTrain: (trainId: number, name: string) => void
  onToggleActive: (trainId: number, active: boolean) => void
}

const ThoughtTrainHeader: Component<ThoughtTrainHeaderProps> = (props) => {
  const [isCreating, setIsCreating] = createSignal(false)
  const [newName, setNewName] = createSignal("")
  const [isRenaming, setIsRenaming] = createSignal(false)
  const [renameName, setRenameName] = createSignal("")

  const selectedTrain = () =>
    props.trains.find((t) => t.id === props.selectedTrainId) ?? null

  const handleCreate = () => {
    const name = newName().trim()
    if (!name) return
    props.onCreateTrain(name)
    setNewName("")
    setIsCreating(false)
  }

  const handleRename = () => {
    const name = renameName().trim()
    if (!name || !props.selectedTrainId) return
    props.onRenameTrain(props.selectedTrainId, name)
    setIsRenaming(false)
  }

  const startRename = () => {
    const train = selectedTrain()
    if (!train) return
    setRenameName(train.name)
    setIsRenaming(true)
  }

  return (
    <div class="border-b border-border p-2 space-y-2">
      {/* Train selector row */}
      <div class="flex items-center gap-1.5">
        <select
          value={props.selectedTrainId ?? ""}
          onChange={(e) => {
            const val = e.currentTarget.value
            props.onSelect(val ? Number(val) : null)
          }}
          class="flex-1 text-xs bg-background border border-border rounded-md px-2 py-1.5 text-foreground focus:outline-none focus:ring-1 focus:ring-primary min-w-0"
        >
          <option value="">Select a thought train...</option>
          <For each={props.trains}>
            {(train) => (
              <option value={train.id}>
                {train.name}
                {train.is_active ? " (active)" : ""}
              </option>
            )}
          </For>
        </select>

        {/* Create button */}
        <Button
          variant="ghost"
          size="sm"
          class="h-7 w-7 p-0 shrink-0"
          disabled={props.trains.length >= MAX_THOUGHT_TRAINS}
          onClick={() => setIsCreating(!isCreating())}
          aria-label="Create thought train"
        >
          <Plus class="h-3.5 w-3.5" />
        </Button>
      </div>

      {/* Create new train input */}
      <Show when={isCreating()}>
        <div class="flex items-center gap-1.5">
          <input
            type="text"
            placeholder="Thought train name..."
            value={newName()}
            onInput={(e) => setNewName(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleCreate()
              if (e.key === "Escape") setIsCreating(false)
            }}
            class="flex-1 text-xs bg-background border border-border rounded-md px-2 py-1.5 text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
            autofocus
          />
          <Button
            variant="ghost"
            size="sm"
            class="h-7 w-7 p-0 shrink-0"
            onClick={handleCreate}
            disabled={!newName().trim()}
          >
            <Check class="h-3.5 w-3.5 text-emerald-500" />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            class="h-7 w-7 p-0 shrink-0"
            onClick={() => setIsCreating(false)}
          >
            <X class="h-3.5 w-3.5" />
          </Button>
        </div>
      </Show>

      {/* Selected train controls */}
      <Show when={selectedTrain()}>
        {(train) => (
          <div class="flex items-center gap-1.5">
            {/* Rename */}
            <Show
              when={isRenaming()}
              fallback={
                <span class="text-xs font-medium text-foreground truncate flex-1">
                  {train().name}
                </span>
              }
            >
              <input
                type="text"
                value={renameName()}
                onInput={(e) => setRenameName(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleRename()
                  if (e.key === "Escape") setIsRenaming(false)
                }}
                class="flex-1 text-xs bg-background border border-border rounded-md px-2 py-1 text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                autofocus
              />
            </Show>

            {/* Rename button */}
            <Show
              when={isRenaming()}
              fallback={
                <Button
                  variant="ghost"
                  size="sm"
                  class="h-6 w-6 p-0 shrink-0"
                  onClick={startRename}
                  aria-label="Rename thought train"
                >
                  <Pen class="h-3 w-3 text-muted-foreground" />
                </Button>
              }
            >
              <Button
                variant="ghost"
                size="sm"
                class="h-6 w-6 p-0 shrink-0"
                onClick={handleRename}
              >
                <Check class="h-3 w-3 text-emerald-500" />
              </Button>
            </Show>

            {/* Active toggle */}
            <button
              onClick={() =>
                props.onToggleActive(train().id, !train().is_active)
              }
              class={cn(
                "text-[10px] px-2 py-0.5 rounded-full font-medium transition-colors shrink-0",
                train().is_active
                  ? "bg-emerald-500/15 text-emerald-600 border border-emerald-500/30"
                  : "bg-muted text-muted-foreground border border-border hover:border-emerald-500/30"
              )}
              aria-label={
                train().is_active
                  ? "Deactivate thought train"
                  : "Activate thought train"
              }
            >
              {train().is_active ? "Active" : "Inactive"}
            </button>

            {/* Delete */}
            <Button
              variant="ghost"
              size="sm"
              class="h-6 w-6 p-0 shrink-0"
              onClick={() => props.onDeleteTrain(train().id)}
              aria-label="Delete thought train"
            >
              <Trash2 class="h-3 w-3 text-destructive" />
            </Button>
          </div>
        )}
      </Show>
    </div>
  )
}

export default ThoughtTrainHeader

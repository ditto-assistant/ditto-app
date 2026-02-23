import { type Component, createSignal, For, Show } from "solid-js"
import {
  Check,
  Maximize2,
  Pen,
  Plus,
  StickyNote,
  Trash2,
  X,
} from "lucide-solid"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import type { ThoughtTrain } from "@/api/thoughtTrains"
import { MAX_THOUGHT_TRAINS } from "@/api/thoughtTrains"

interface ThoughtTrainHeaderProps {
  trains: ThoughtTrain[]
  selectedTrainId: number | null
  isLoading: boolean
  isModal?: boolean
  onSelect: (trainId: number | null) => void
  onCreateTrain: (name: string) => void
  onDeleteTrain: (trainId: number) => void
  onRenameTrain: (trainId: number, name: string) => void
  onToggleActive: (trainId: number, active: boolean) => void
  onAddNote?: () => void
  onOpenFullScreen?: () => void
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
    <div class="border-b border-border px-2 py-1.5 space-y-1.5">
      {/* Main row */}
      <div class="flex items-center gap-1">
        {/* Left: dropdown or rename input + create button */}
        <Show
          when={!isRenaming()}
          fallback={
            <div class="flex items-center gap-1 flex-1 min-w-0">
              <input
                type="text"
                value={renameName()}
                onInput={(e) => setRenameName(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleRename()
                  if (e.key === "Escape") setIsRenaming(false)
                }}
                class="flex-1 text-xs bg-background border border-border rounded-md px-2 py-1 text-foreground focus:outline-none focus:ring-1 focus:ring-primary min-w-0"
                autofocus
              />
              <Button
                variant="ghost"
                size="sm"
                class="h-7 w-7 p-0 shrink-0"
                onClick={handleRename}
                disabled={!renameName().trim()}
                aria-label="Confirm rename"
              >
                <Check class="h-3.5 w-3.5 text-emerald-500" />
              </Button>
              <Button
                variant="ghost"
                size="sm"
                class="h-7 w-7 p-0 shrink-0"
                onClick={() => setIsRenaming(false)}
                aria-label="Cancel rename"
              >
                <X class="h-3.5 w-3.5" />
              </Button>
            </div>
          }
        >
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
        </Show>

        {/* Middle: Active toggle */}
        <Show when={selectedTrain()}>
          {(train) => (
            <div class="flex items-center gap-1 shrink-0">
              <Switch
                checked={train().is_active}
                onChange={(checked) =>
                  props.onToggleActive(train().id, checked)
                }
                size="sm"
                aria-label={
                  train().is_active
                    ? "Deactivate thought train"
                    : "Activate thought train"
                }
              />
              <span
                class={cn(
                  "text-[10px] font-medium",
                  train().is_active
                    ? "text-emerald-600"
                    : "text-muted-foreground"
                )}
              >
                {train().is_active ? "Active" : "Inactive"}
              </span>
            </div>
          )}
        </Show>

        {/* Right: action buttons */}
        <Show when={selectedTrain()}>
          <div class="flex items-center gap-0.5 shrink-0">
            <Show when={!isRenaming()}>
              <Button
                variant="ghost"
                size="sm"
                class="h-7 w-7 p-0"
                onClick={startRename}
                aria-label="Rename thought train"
              >
                <Pen class="h-3 w-3 text-muted-foreground" />
              </Button>
            </Show>
            <Button
              variant="ghost"
              size="sm"
              class="h-7 w-7 p-0"
              onClick={() => props.onAddNote?.()}
              aria-label="Add a note"
            >
              <StickyNote class="h-3 w-3 text-amber-500" />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              class="h-7 w-7 p-0"
              onClick={() => props.onDeleteTrain(selectedTrain()!.id)}
              aria-label="Delete thought train"
            >
              <Trash2 class="h-3 w-3 text-destructive" />
            </Button>
          </div>
        </Show>

        {/* Far right: expand (sidebar only) */}
        <Show when={!props.isModal}>
          <Button
            variant="ghost"
            size="sm"
            class="h-7 w-7 p-0 shrink-0"
            onClick={() => props.onOpenFullScreen?.()}
            aria-label="Open full screen designer"
          >
            <Maximize2 class="h-3.5 w-3.5" />
          </Button>
        </Show>
      </div>

      {/* Create new train input (secondary row, shown on demand) */}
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
    </div>
  )
}

export default ThoughtTrainHeader

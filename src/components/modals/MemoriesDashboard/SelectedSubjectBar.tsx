import { Edit2 } from "lucide-solid"
import { Show } from "solid-js"
import type { Subject } from "@/types/common"

interface SelectedSubjectBarProps {
  selectedSubject: Subject
  editingSelectedSubject: boolean
  editingText: string
  savingEdit: boolean
  onEditingTextChange: (text: string) => void
  onKeyPress: (e: KeyboardEvent) => void
  onStartEditing: () => void
  onSaveEdit: () => void
  onCancelEdit: () => void
  onClearSubject: () => void
}

export default function SelectedSubjectBar(props: SelectedSubjectBarProps) {
  return (
    <div class="flex items-center justify-between p-3 rounded-lg bg-primary/10 border border-primary/30">
      <div class="flex items-center gap-2 flex-1">
        <span class="text-sm font-medium text-primary">Selected:</span>
        <Show
          when={props.editingSelectedSubject}
          fallback={
            <>
              <span class="text-sm text-foreground">
                {props.selectedSubject.subject_text}
              </span>
              <Show when={props.selectedSubject.pair_count}>
                <span class="text-xs text-muted-foreground">
                  ({props.selectedSubject.pair_count} pairs)
                </span>
              </Show>
            </>
          }
        >
          <div class="flex items-center gap-2 flex-1">
            <input
              type="text"
              value={props.editingText}
              onInput={(e) => props.onEditingTextChange(e.currentTarget.value)}
              onKeyDown={props.onKeyPress}
              class="text-sm bg-background border border-border rounded px-2 py-1 flex-1 max-w-[200px]"
              autofocus
              disabled={props.savingEdit}
              aria-label="Edit subject name"
            />
            <button
              onClick={props.onSaveEdit}
              disabled={props.savingEdit || !props.editingText.trim()}
              class="text-xs px-2 py-1 rounded bg-green-600 text-white hover:bg-green-700 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {props.savingEdit ? "Saving..." : "Save"}
            </button>
            <button
              onClick={props.onCancelEdit}
              disabled={props.savingEdit}
              class="text-xs px-2 py-1 rounded bg-red-600 text-white hover:bg-red-700 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Cancel
            </button>
          </div>
        </Show>
      </div>
      <Show when={!props.editingSelectedSubject}>
        <div class="flex items-center gap-2">
          <button
            type="button"
            class="text-xs px-2 py-1 rounded bg-background border border-border hover:bg-muted transition-colors flex items-center gap-1"
            onClick={props.onStartEditing}
            title="Edit subject name"
          >
            <Edit2 size={12} />
            Edit
          </button>
          <button
            type="button"
            class="text-xs px-2 py-1 rounded bg-background border border-border hover:bg-muted transition-colors"
            onClick={props.onClearSubject}
            aria-label="Clear selected subject"
          >
            Clear
          </button>
        </div>
      </Show>
    </div>
  )
}

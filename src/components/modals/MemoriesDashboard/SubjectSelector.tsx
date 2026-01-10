import { Check, Edit2, X } from "lucide-solid"
import { Component, createSignal, For, onCleanup, Show } from "solid-js"
import { toast } from "sonner-solid"
import { renameSubject } from "@/api/kg"
import type { Subject } from "@/types/common"

interface SubjectSelectorProps {
  subjects: Subject[]
  loading: boolean
  error?: string | null
  selectedSubjectId?: string | null
  onSelect: (subject: Subject) => void
  onShowMore?: () => void
  hasMore?: boolean
  showMoreLoading?: boolean
  isSearchMode?: boolean
  _onResetSearch?: () => void
  userID?: string
  onSubjectUpdated?: (updatedSubject: Subject) => void
  searchQuery?: string // Add this to show what the subjects are related to
}

const SubjectSelector: Component<SubjectSelectorProps> = (props) => {
  const [editingSubjectId, setEditingSubjectId] = createSignal<string | null>(
    null
  )
  const [editingText, setEditingText] = createSignal("")
  const [saving, setSaving] = createSignal(false)
  const [touchTimer, setTouchTimer] = createSignal<number | null>(null)

  const startEditing = (subject: Subject) => {
    setEditingSubjectId(subject.id)
    setEditingText(subject.subject_text)
  }

  const cancelEditing = () => {
    setEditingSubjectId(null)
    setEditingText("")
  }

  const saveEdit = async () => {
    const currentEditingId = editingSubjectId()
    const currentEditingText = editingText()
    if (!currentEditingId || !currentEditingText.trim() || !props.userID) return

    setSaving(true)
    try {
      const result = await renameSubject({
        userID: props.userID,
        subjectId: currentEditingId,
        newSubjectText: currentEditingText.trim(),
      })

      if (result.err) {
        toast.error(`Failed to rename subject: ${result.err}`)
        return
      }

      if (result.ok) {
        toast.success("Subject renamed successfully!")

        // Update the subject in the parent component
        if (props.onSubjectUpdated) {
          props.onSubjectUpdated(result.ok.subject)
        }

        cancelEditing()
      }
    } catch (error) {
      toast.error("Failed to rename subject")
      console.error("Error renaming subject:", error)
    } finally {
      setSaving(false)
    }
  }

  const handleTouchStart = (subject: Subject) => {
    const timer = setTimeout(() => {
      startEditing(subject)
    }, 1000) as unknown as number // 1000ms long press for better accessibility
    setTouchTimer(timer)
  }

  const handleTouchEnd = () => {
    const timer = touchTimer()
    if (timer) {
      clearTimeout(timer)
      setTouchTimer(null)
    }
  }

  const handleKeyPress = (e: KeyboardEvent) => {
    if (e.key === "Enter") {
      saveEdit()
    } else if (e.key === "Escape") {
      cancelEditing()
    }
  }

  // Clean up touch timer on unmount
  onCleanup(() => {
    const timer = touchTimer()
    if (timer) {
      clearTimeout(timer)
    }
  })

  return (
    <div class="subject-selector flex flex-col gap-2">
      {/* Show context about what subjects are displayed */}
      <Show when={props.searchQuery}>
        <div class="text-sm text-muted-foreground">
          Subjects related to &quot;{props.searchQuery}&quot;
        </div>
      </Show>

      <Show when={props.error}>
        <div class="text-destructive text-sm">{props.error}</div>
      </Show>

      <Show when={props.loading}>
        <div class="flex items-center justify-center py-4 text-muted-foreground">
          Loading subjects...
        </div>
      </Show>

      <Show
        when={
          !props.loading && props.subjects.length === 0 && props.searchQuery
        }
      >
        <div class="text-sm text-muted-foreground text-center py-4">
          No subjects found related to &quot;{props.searchQuery}&quot;
        </div>
      </Show>

      <Show
        when={
          !props.loading && props.subjects.length === 0 && !props.searchQuery
        }
      >
        <div class="text-sm text-muted-foreground text-center py-4">
          No subjects found
        </div>
      </Show>

      <Show when={!props.loading && props.subjects.length > 0}>
        <div class="max-h-48 overflow-y-auto">
          <div class="flex flex-wrap gap-2">
            <For each={props.subjects}>
              {(subject) => (
                <div class="relative">
                  <Show
                    when={editingSubjectId() === subject.id}
                    fallback={
                      // Normal mode
                      <button
                        class={`px-3 py-1 rounded-full border text-sm font-medium transition-colors relative group
                          ${
                            props.selectedSubjectId === subject.id
                              ? "bg-primary text-primary-foreground border-primary"
                              : "bg-background text-muted-foreground border-border hover:bg-muted"
                          }
                        `}
                        onClick={() => props.onSelect(subject)}
                        onTouchStart={() => handleTouchStart(subject)}
                        onTouchEnd={handleTouchEnd}
                        onTouchCancel={handleTouchEnd}
                        type="button"
                        title="Click to select • Long press to rename"
                        aria-label={`Select subject: ${subject.subject_text}${subject.pair_count !== undefined ? `, ${subject.pair_count} pairs` : ""}`}
                      >
                        {subject.subject_text}
                        <Show when={subject.pair_count !== undefined}>
                          <span class="ml-2 text-xs text-muted-foreground">
                            ({subject.pair_count})
                          </span>
                        </Show>

                        {/* Edit icon on hover (desktop) */}
                        <Edit2
                          size={12}
                          class="absolute -top-1 -right-1 opacity-0 group-hover:opacity-100 transition-opacity bg-background border border-border rounded-full p-1 w-5 h-5 text-muted-foreground hidden md:block cursor-pointer"
                          onClick={(e: MouseEvent) => {
                            e.stopPropagation()
                            startEditing(subject)
                          }}
                          aria-label={`Edit subject: ${subject.subject_text}`}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e: KeyboardEvent) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault()
                              e.stopPropagation()
                              startEditing(subject)
                            }
                          }}
                        />
                      </button>
                    }
                  >
                    {/* Editing mode */}
                    <div class="flex items-center gap-1 px-3 py-1 rounded-full border bg-background border-primary">
                      <input
                        type="text"
                        value={editingText()}
                        onInput={(e) => setEditingText(e.currentTarget.value)}
                        onKeyDown={handleKeyPress}
                        class="text-sm font-medium bg-transparent border-none outline-none min-w-[100px] max-w-[200px]"
                        autofocus
                        disabled={saving()}
                        aria-label="Edit subject name"
                      />
                      <button
                        onClick={saveEdit}
                        disabled={saving() || !editingText().trim()}
                        class="p-1 rounded text-green-600 hover:bg-green-100 disabled:opacity-50 disabled:cursor-not-allowed"
                        title="Save"
                        aria-label="Save subject name changes"
                      >
                        <Check size={14} />
                      </button>
                      <button
                        onClick={cancelEditing}
                        disabled={saving()}
                        class="p-1 rounded text-red-600 hover:bg-red-100 disabled:opacity-50 disabled:cursor-not-allowed"
                        title="Cancel"
                        aria-label="Cancel editing subject name"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  </Show>
                </div>
              )}
            </For>
            {/* Show more button as a pill */}
            <Show
              when={!props.isSearchMode && props.hasMore && props.onShowMore}
            >
              <button
                type="button"
                onClick={props.onShowMore}
                disabled={props.showMoreLoading}
                class="px-3 py-1 rounded-full border text-sm font-medium transition-colors bg-background text-primary border-primary/30 hover:bg-primary/10 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {props.showMoreLoading ? "Loading..." : "+ Show More"}
              </button>
            </Show>
          </div>
        </div>
      </Show>
    </div>
  )
}

export default SubjectSelector

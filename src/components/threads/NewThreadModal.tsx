import { FileText, Lightbulb, Plus, X } from "lucide-solid"
import { createSignal, For, Show } from "solid-js"
import { toast } from "sonner-solid"
import { ThoughtTrainSeedItem } from "@/api/sessions"
import Modal from "@/components/modals/Modal"
import { Button } from "@/components/ui/button"
import { useThreads } from "@/hooks/useThreads"
import { ModalId, useModal } from "@/hooks/useModal"

export function NewThreadModal() {
  const modal = useModal()
  const { createThread } = useThreads()

  const [title, setTitle] = createSignal("")
  const [subjects, setSubjects] = createSignal<ThoughtTrainSeedItem[]>([])
  const [notes, setNotes] = createSignal<ThoughtTrainSeedItem[]>([])
  const [isCreating, setIsCreating] = createSignal(false)

  const [subjectSearch, setSubjectSearch] = createSignal("")
  const [noteText, setNoteText] = createSignal("")

  const allItems = () => [...subjects(), ...notes()]

  const handleCreate = async () => {
    setIsCreating(true)
    try {
      await createThread({
        title: title() || undefined,
        thoughtTrainItems: allItems().length > 0 ? allItems() : undefined,
      })
      toast.success("Thread created")
      modal.createCloseHandler(ModalId.newThread)()
      // Reset
      setTitle("")
      setSubjects([])
      setNotes([])
    } catch {
      toast.error("Failed to create thread")
    } finally {
      setIsCreating(false)
    }
  }

  const addSubject = () => {
    const q = subjectSearch().trim()
    if (!q) return
    setSubjects((prev) => [
      ...prev,
      { type: "subject", referenceId: q, label: q },
    ])
    setSubjectSearch("")
  }

  const addNote = () => {
    const text = noteText().trim()
    if (!text) return
    setNotes((prev) => [
      ...prev,
      {
        type: "note",
        referenceId: crypto.randomUUID(),
        label: text.slice(0, 50),
        content: text,
      },
    ])
    setNoteText("")
  }

  return (
    <Modal
      id={ModalId.newThread}
      title="New Thread"
      initialSize={{ width: 500, height: 600 }}
    >
      <div class="flex flex-col gap-4 p-4 h-full overflow-y-auto">
        {/* Title */}
        <div class="space-y-1.5">
          <label class="text-sm font-medium">Title</label>
          <input
            type="text"
            placeholder="e.g. Resume Research, Career Chat..."
            value={title()}
            onInput={(e) => setTitle(e.currentTarget.value)}
            class="w-full px-3 py-2 rounded-md border border-input bg-background text-sm focus:outline-none focus:ring-1 focus:ring-ring"
          />
        </div>

        {/* Seed Context */}
        <div class="space-y-3">
          <div class="text-sm font-medium text-muted-foreground">
            Seed Context (optional)
          </div>

          {/* Subjects */}
          <div class="space-y-2">
            <div class="flex items-center gap-2">
              <Lightbulb class="h-4 w-4 text-amber-500" />
              <span class="text-sm font-medium">Subjects</span>
            </div>
            <div class="flex gap-2">
              <input
                type="text"
                placeholder="Add a subject..."
                value={subjectSearch()}
                onInput={(e) => setSubjectSearch(e.currentTarget.value)}
                onKeyDown={(e) => e.key === "Enter" && addSubject()}
                class="flex-1 px-3 py-1.5 rounded-md border border-input bg-background text-sm focus:outline-none focus:ring-1 focus:ring-ring"
              />
              <Button variant="outline" size="sm" onClick={addSubject}>
                <Plus class="h-4 w-4" />
              </Button>
            </div>
            <Show when={subjects().length > 0}>
              <div class="flex flex-wrap gap-1.5">
                <For each={subjects()}>
                  {(item, i) => (
                    <span class="flex items-center gap-1 px-2 py-0.5 bg-amber-500/10 text-amber-700 dark:text-amber-400 rounded-full text-xs">
                      {item.label}
                      <button
                        onClick={() =>
                          setSubjects((prev) =>
                            prev.filter((_, idx) => idx !== i())
                          )
                        }
                        class="hover:text-destructive"
                        aria-label={`Remove subject ${item.label}`}
                      >
                        <X class="h-3 w-3" />
                      </button>
                    </span>
                  )}
                </For>
              </div>
            </Show>
          </div>

          {/* Notes */}
          <div class="space-y-2">
            <div class="flex items-center gap-2">
              <FileText class="h-4 w-4 text-blue-500" />
              <span class="text-sm font-medium">Notes</span>
            </div>
            <div class="flex gap-2">
              <input
                type="text"
                placeholder="Add a note..."
                value={noteText()}
                onInput={(e) => setNoteText(e.currentTarget.value)}
                onKeyDown={(e) => e.key === "Enter" && addNote()}
                class="flex-1 px-3 py-1.5 rounded-md border border-input bg-background text-sm focus:outline-none focus:ring-1 focus:ring-ring"
              />
              <Button variant="outline" size="sm" onClick={addNote}>
                <Plus class="h-4 w-4" />
              </Button>
            </div>
            <Show when={notes().length > 0}>
              <div class="space-y-1">
                <For each={notes()}>
                  {(item, i) => (
                    <div class="flex items-start gap-2 p-2 bg-muted/50 rounded-md text-xs">
                      <FileText class="h-3 w-3 mt-0.5 flex-shrink-0 text-blue-500" />
                      <span class="flex-1">{item.content || item.label}</span>
                      <button
                        onClick={() =>
                          setNotes((prev) =>
                            prev.filter((_, idx) => idx !== i())
                          )
                        }
                        class="hover:text-destructive flex-shrink-0"
                        aria-label={`Remove note ${item.label}`}
                      >
                        <X class="h-3 w-3" />
                      </button>
                    </div>
                  )}
                </For>
              </div>
            </Show>
          </div>
        </div>

        {/* Footer */}
        <div class="flex justify-end gap-2 pt-2 mt-auto">
          <Button
            variant="outline"
            onClick={() => modal.createCloseHandler(ModalId.newThread)()}
            disabled={isCreating()}
          >
            Cancel
          </Button>
          <Button onClick={handleCreate} disabled={isCreating()}>
            {isCreating() ? "Creating..." : "Create Thread"}
          </Button>
        </div>
      </div>
    </Modal>
  )
}

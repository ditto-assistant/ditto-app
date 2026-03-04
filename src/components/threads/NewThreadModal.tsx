import { Brain, FileText, Lightbulb, Search, Tag, X } from "lucide-solid"
import { createEffect, createSignal, For, onCleanup, Show } from "solid-js"
import { toast } from "sonner-solid"
import { ThoughtTrainSeedItem } from "@/api/sessions"
import Modal from "@/components/modals/Modal"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { ModalId, useModal } from "@/hooks/useModal"
import { useThreads } from "@/hooks/useThreads"
import { useTopSubjects } from "@/hooks/useTopSubjects"
import { useUnifiedMemorySearch } from "@/hooks/useUnifiedMemorySearch"
import { Subject } from "@/types/common"
import { Memory } from "@/types/memory"

export function NewThreadModal() {
  const modal = useModal()
  const { createThread } = useThreads()
  const topSubjectsResult = useTopSubjects()
  const search = useUnifiedMemorySearch()

  const [title, setTitle] = createSignal("")
  const [subjects, setSubjects] = createSignal<ThoughtTrainSeedItem[]>([])
  const [memories, setMemories] = createSignal<ThoughtTrainSeedItem[]>([])
  const [notes, setNotes] = createSignal<ThoughtTrainSeedItem[]>([])
  const [isCreating, setIsCreating] = createSignal(false)
  const [searchTerm, setSearchTerm] = createSignal("")
  const [noteText, setNoteText] = createSignal("")

  const allItems = () => [...subjects(), ...memories(), ...notes()]
  const hasSelected = () =>
    subjects().length > 0 || memories().length > 0 || notes().length > 0

  // Debounce search
  createEffect(() => {
    const term = searchTerm()
    if (term.length < 2) {
      search.clear()
      return
    }
    const id = setTimeout(() => search.search(term), 300)
    onCleanup(() => clearTimeout(id))
  })

  const handleCreate = async () => {
    setIsCreating(true)
    try {
      await createThread({
        title: title() || undefined,
        thoughtTrainItems: allItems().length > 0 ? allItems() : undefined,
      })
      toast.success("Thread created")
      modal.createCloseHandler(ModalId.newThread)()
      setTitle("")
      setSubjects([])
      setMemories([])
      setNotes([])
      setSearchTerm("")
    } catch {
      toast.error("Failed to create thread")
    } finally {
      setIsCreating(false)
    }
  }

  const addSubjectFromResult = (s: Subject) => {
    if (subjects().some((x) => x.referenceId === s.id)) return
    setSubjects((prev) => [
      ...prev,
      { type: "subject", referenceId: s.id, label: s.subjectText },
    ])
    setSearchTerm("")
  }

  const getMemoryLabel = (m: Memory) => {
    const detail = search.pairDetails[m.id]
    if (!detail) return null
    // Use associated subjects as the primary label — much more descriptive than title
    const subjectList = detail.subjects
      ?.map((s) => s.subjectText)
      .slice(0, 4)
      .join(" · ")
    if (subjectList) return subjectList
    // Fall back to description if meaningful
    if (detail.description && detail.description.trim()) {
      return detail.description.trim().slice(0, 80)
    }
    return detail.timestampFormatted || null
  }

  const addMemoryFromResult = (m: Memory) => {
    if (memories().some((x) => x.referenceId === m.id)) return
    const label = getMemoryLabel(m) || "Memory"
    setMemories((prev) => [
      ...prev,
      { type: "memory", referenceId: m.id, label },
    ])
    setSearchTerm("")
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
      initialSize={{ width: 520, height: 640 }}
    >
      <div class="flex flex-col gap-5 p-4 h-full overflow-y-auto">
        {/* Title */}
        <div class="space-y-1.5">
          <label class="text-sm font-medium">Thread name</label>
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
          {/* Section header */}
          <div class="flex items-center gap-2">
            <div class="h-px flex-1 bg-border" />
            <span class="text-xs font-medium text-muted-foreground uppercase tracking-wider px-1">
              Seed Context
            </span>
            <div class="h-px flex-1 bg-border" />
          </div>
          <p class="text-xs text-muted-foreground -mt-1">
            Prime this thread with relevant subjects, memories, or notes from
            your knowledge base.
          </p>

          {/* Selected chips — shown above search when items are selected */}
          <Show when={hasSelected()}>
            <div class="flex flex-wrap gap-1.5 p-2.5 bg-muted/30 rounded-lg border border-border/50">
              <For each={subjects()}>
                {(item, i) => (
                  <span class="flex items-center gap-1 px-2 py-0.5 bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/20 rounded-full text-xs font-medium">
                    <Tag class="h-2.5 w-2.5" />
                    {item.label}
                    <button
                      onClick={() =>
                        setSubjects((prev) =>
                          prev.filter((_, idx) => idx !== i())
                        )
                      }
                      class="ml-0.5 hover:text-destructive transition-colors"
                      aria-label={`Remove subject ${item.label}`}
                    >
                      <X class="h-3 w-3" />
                    </button>
                  </span>
                )}
              </For>
              <For each={memories()}>
                {(item, i) => (
                  <span class="flex items-center gap-1 px-2 py-0.5 bg-purple-500/15 text-purple-700 dark:text-purple-400 border border-purple-500/20 rounded-full text-xs font-medium max-w-[200px]">
                    <Brain class="h-2.5 w-2.5 flex-shrink-0" />
                    <span class="truncate">{item.label}</span>
                    <button
                      onClick={() =>
                        setMemories((prev) =>
                          prev.filter((_, idx) => idx !== i())
                        )
                      }
                      class="ml-0.5 hover:text-destructive flex-shrink-0 transition-colors"
                      aria-label={`Remove memory ${item.label}`}
                    >
                      <X class="h-3 w-3" />
                    </button>
                  </span>
                )}
              </For>
              <For each={notes()}>
                {(item, i) => (
                  <span class="flex items-center gap-1 px-2 py-0.5 bg-blue-500/15 text-blue-700 dark:text-blue-400 border border-blue-500/20 rounded-full text-xs font-medium max-w-[200px]">
                    <FileText class="h-2.5 w-2.5 flex-shrink-0" />
                    <span class="truncate">{item.label}</span>
                    <button
                      onClick={() =>
                        setNotes((prev) => prev.filter((_, idx) => idx !== i()))
                      }
                      class="ml-0.5 hover:text-destructive flex-shrink-0 transition-colors"
                      aria-label={`Remove note ${item.label}`}
                    >
                      <X class="h-3 w-3" />
                    </button>
                  </span>
                )}
              </For>
            </div>
          </Show>

          {/* Search input */}
          <div class="relative">
            <Search class="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
            <input
              type="text"
              placeholder="Search subjects or memories..."
              value={searchTerm()}
              onInput={(e) => setSearchTerm(e.currentTarget.value)}
              class="w-full pl-8 pr-3 py-2 rounded-md border border-input bg-background text-sm focus:outline-none focus:ring-1 focus:ring-ring"
            />
            <Show when={searchTerm()}>
              <button
                onClick={() => setSearchTerm("")}
                class="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
                aria-label="Clear search"
              >
                <X class="h-3.5 w-3.5" />
              </button>
            </Show>
          </div>

          {/* No search: top subjects */}
          <Show when={!searchTerm()}>
            <div class="space-y-2">
              <div class="flex items-center gap-1.5">
                <Lightbulb class="h-3.5 w-3.5 text-amber-500" />
                <span class="text-xs font-medium text-muted-foreground">
                  Your top subjects
                </span>
              </div>
              <Show
                when={!topSubjectsResult.isLoading()}
                fallback={
                  <div class="flex flex-wrap gap-1.5">
                    <For each={Array(8).fill(null)}>
                      {() => <Skeleton class="h-6 w-16 rounded-full" />}
                    </For>
                  </div>
                }
              >
                <div class="flex flex-wrap gap-1.5 max-h-[88px] overflow-y-auto">
                  <For each={topSubjectsResult.topSubjects()}>
                    {(s) => {
                      const isAdded = () =>
                        subjects().some((x) => x.referenceId === s.id)
                      return (
                        <button
                          onClick={() => addSubjectFromResult(s)}
                          disabled={isAdded()}
                          class="px-2.5 py-1 bg-amber-500/10 text-amber-700 dark:text-amber-400 rounded-full text-xs font-medium hover:bg-amber-500/20 disabled:opacity-40 disabled:cursor-default transition-colors border border-amber-500/15"
                        >
                          {s.subjectText}
                        </button>
                      )
                    }}
                  </For>
                </div>
              </Show>
            </div>
          </Show>

          {/* Search results */}
          <Show when={searchTerm().length >= 2}>
            <Show
              when={!search.isSearching}
              fallback={
                <div class="flex items-center gap-2 text-xs text-muted-foreground py-2 px-1">
                  <div class="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />
                  Searching...
                </div>
              }
            >
              <Show
                when={search.subjects.length > 0 || search.memories.length > 0}
                fallback={
                  <p class="text-xs text-muted-foreground py-2 text-center">
                    No results for "{searchTerm()}"
                  </p>
                }
              >
                <div class="rounded-lg border border-border/60 overflow-hidden">
                  {/* Subject results */}
                  <Show when={search.subjects.length > 0}>
                    <div class="p-3 space-y-2">
                      <div class="flex items-center gap-1.5">
                        <Lightbulb class="h-3 w-3 text-amber-500" />
                        <span class="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                          Subjects
                        </span>
                        <span class="text-xs text-muted-foreground/60">
                          ({search.subjects.length})
                        </span>
                      </div>
                      <div class="flex flex-wrap gap-1.5">
                        <For each={search.subjects}>
                          {(s) => {
                            const isAdded = () =>
                              subjects().some((x) => x.referenceId === s.id)
                            return (
                              <button
                                onClick={() => addSubjectFromResult(s)}
                                disabled={isAdded()}
                                class="px-2.5 py-1 bg-amber-500/10 text-amber-700 dark:text-amber-400 rounded-full text-xs font-medium hover:bg-amber-500/20 disabled:opacity-40 disabled:cursor-default transition-colors border border-amber-500/15"
                              >
                                {s.subjectText}
                              </button>
                            )
                          }}
                        </For>
                      </div>
                    </div>
                  </Show>

                  {/* Divider between sections */}
                  <Show
                    when={
                      search.subjects.length > 0 && search.memories.length > 0
                    }
                  >
                    <div class="h-px bg-border/60" />
                  </Show>

                  {/* Memory results */}
                  <Show when={search.memories.length > 0}>
                    <div class="p-3 space-y-2">
                      <div class="flex items-center gap-1.5">
                        <Brain class="h-3 w-3 text-purple-500" />
                        <span class="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                          Memories
                        </span>
                        <span class="text-xs text-muted-foreground/60">
                          ({search.memories.length})
                        </span>
                      </div>
                      <div class="space-y-1.5 max-h-44 overflow-y-auto">
                        <For each={search.memories}>
                          {(m) => {
                            const detail = () => search.pairDetails[m.id]
                            const isAdded = () =>
                              memories().some((x) => x.referenceId === m.id)
                            const subjectTags = () =>
                              detail()
                                ?.subjects?.slice(0, 4)
                                .map((s) => s.subjectText) ?? []
                            const description = () => {
                              const d = detail()
                              if (!d) return null
                              return d.description?.trim() || null
                            }
                            return (
                              <button
                                onClick={() => addMemoryFromResult(m)}
                                disabled={isAdded()}
                                class="w-full text-left p-2.5 rounded-md border border-border/50 bg-background hover:bg-muted/50 disabled:opacity-40 disabled:cursor-default transition-colors group"
                              >
                                {/* Subject tags — primary descriptor */}
                                <Show
                                  when={subjectTags().length > 0}
                                  fallback={
                                    <span class="text-xs text-muted-foreground italic">
                                      Memory from{" "}
                                      {detail()?.timestampFormatted ||
                                        "unknown date"}
                                    </span>
                                  }
                                >
                                  <div class="flex flex-wrap gap-1 mb-1">
                                    <For each={subjectTags()}>
                                      {(tag) => (
                                        <span class="px-1.5 py-0.5 bg-purple-500/10 text-purple-700 dark:text-purple-400 rounded text-[10px] font-medium border border-purple-500/15">
                                          {tag}
                                        </span>
                                      )}
                                    </For>
                                  </div>
                                </Show>
                                {/* Description if available */}
                                <Show when={description()}>
                                  <p class="text-xs text-muted-foreground line-clamp-1 mt-0.5">
                                    {description()}
                                  </p>
                                </Show>
                                {/* Timestamp */}
                                <p class="text-[10px] text-muted-foreground/60 mt-0.5">
                                  {detail()?.timestampFormatted || ""}
                                </p>
                              </button>
                            )
                          }}
                        </For>
                      </div>
                    </div>
                  </Show>
                </div>
              </Show>
            </Show>
          </Show>
        </div>

        {/* Notes section */}
        <div class="space-y-2.5">
          <div class="flex items-center gap-2">
            <div class="h-px flex-1 bg-border" />
            <div class="flex items-center gap-1.5">
              <FileText class="h-3.5 w-3.5 text-blue-500" />
              <span class="text-xs font-medium text-muted-foreground uppercase tracking-wider px-0.5">
                Notes
              </span>
            </div>
            <div class="h-px flex-1 bg-border" />
          </div>
          <p class="text-xs text-muted-foreground">
            Add free-form context or instructions for this thread.
          </p>
          <div class="flex gap-2">
            <input
              type="text"
              placeholder="e.g. Focus on my work experience in SF..."
              value={noteText()}
              onInput={(e) => setNoteText(e.currentTarget.value)}
              onKeyDown={(e) => e.key === "Enter" && addNote()}
              class="flex-1 px-3 py-2 rounded-md border border-input bg-background text-sm focus:outline-none focus:ring-1 focus:ring-ring"
            />
            <Button variant="outline" size="sm" onClick={addNote}>
              Add
            </Button>
          </div>
          <Show when={notes().length > 0}>
            <div class="space-y-1.5">
              <For each={notes()}>
                {(item, i) => (
                  <div class="flex items-start gap-2 p-2.5 bg-blue-500/5 border border-blue-500/15 rounded-md text-xs">
                    <FileText class="h-3.5 w-3.5 mt-0.5 flex-shrink-0 text-blue-500" />
                    <span class="flex-1 text-foreground/80">
                      {item.content || item.label}
                    </span>
                    <button
                      onClick={() =>
                        setNotes((prev) => prev.filter((_, idx) => idx !== i()))
                      }
                      class="hover:text-destructive flex-shrink-0 text-muted-foreground transition-colors"
                      aria-label={`Remove note ${item.label}`}
                    >
                      <X class="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </For>
            </div>
          </Show>
        </div>

        {/* Footer */}
        <div class="flex justify-end gap-2 pt-1 mt-auto">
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

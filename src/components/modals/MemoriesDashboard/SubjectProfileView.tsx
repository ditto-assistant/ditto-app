import {
  ArrowLeft,
  Brain,
  Check,
  ChevronDown,
  Clock,
  Hash,
  Loader2,
  Network,
  Pen,
  X,
} from "lucide-solid"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  on,
  Show,
} from "solid-js"
import { toast } from "sonner-solid"
import type { Memory } from "@/api/memories"
import { getSubjectById, patchSubject, searchSubjects } from "@/api/kg"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { useAuth } from "@/hooks/useAuth"
import {
  SubjectMemoriesResult,
  useSubjectMemories,
} from "@/hooks/useSubjectMemories"
import { getPlatformInfo } from "@/lib/platform"
import type { Subject } from "@/types/common"
import ExternalMemoryListItem from "./ExternalMemoryListItem"
import MemoryListItem from "./MemoryListItem"

type SortDirection = "desc" | "asc"

interface SubjectProfileViewProps {
  subject: Subject
  onBack: () => void
  onMemoryClick: (memory: Memory) => void
  onGraphClick?: (memory: Memory) => void
  onSubjectGraph?: (subject: Subject) => void
  onSubjectTextClick?: (subjectText: string) => void
}

/**
 * Profile view for a subject showing its details and linked memories.
 */
const SubjectProfileView: Component<SubjectProfileViewProps> = (props) => {
  const { user } = useAuth()
  const subjectMemories: SubjectMemoriesResult = useSubjectMemories()

  const [sortDirection, setSortDirection] = createSignal<SortDirection>("desc")

  const totalMemoryCount = createMemo(() =>
    Math.max(props.subject.pairCount ?? 0, subjectMemories.memories.length)
  )

  const remainingMemoryCount = createMemo(() =>
    Math.max(totalMemoryCount() - subjectMemories.memories.length, 0)
  )

  const sortedMemories = createMemo(() => {
    const sorted = [...subjectMemories.memories]
    sorted.sort((a, b) => {
      const diff =
        new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
      return sortDirection() === "asc" ? diff : -diff
    })
    return sorted
  })

  // Inline editing state
  const [editingName, setEditingName] = createSignal(false)
  const [editingNameText, setEditingNameText] = createSignal("")
  const [savingName, setSavingName] = createSignal(false)
  const [editingDesc, setEditingDesc] = createSignal(false)
  const [editingDescText, setEditingDescText] = createSignal("")
  const [savingDesc, setSavingDesc] = createSignal(false)

  // Track current subject name/description for optimistic updates
  const [currentName, setCurrentName] = createSignal(props.subject.subjectText)
  const [currentDescription, setCurrentDescription] = createSignal(
    props.subject.description ?? ""
  )

  // Fetch memories when subject or sort order changes.
  createEffect(
    on(
      () =>
        `${props.subject.id ?? ""}:${props.subject.subjectText}:${sortDirection()}`,
      () => {
        subjectMemories.fetch(props.subject.subjectText, props.subject.id, {
          orderBy: "timestamp",
          direction: sortDirection(),
        })
      }
    )
  )

  // Fetch subject details when the selected subject changes.
  createEffect(
    on(
      () => `${props.subject.id ?? ""}:${props.subject.subjectText}`,
      () => {
        setCurrentName(props.subject.subjectText)
        setCurrentDescription(props.subject.description ?? "")
        const hasDescription = !!props.subject.description?.trim()
        // Fetch full subject details only when the click context did not already include it.
        if (props.subject.id && !hasDescription) {
          getSubjectById({ subjectId: props.subject.id }).then((result) => {
            if (result.ok) {
              setCurrentDescription(result.ok.description ?? "")
            }
          })
        } else if (!props.subject.id && !hasDescription) {
          // No id available (e.g. clicked from memory card tag) — search by text
          searchSubjects({ query: props.subject.subjectText, topK: 1 }).then(
            (result) => {
              if (result.ok && result.ok.results.length > 0) {
                const found = result.ok.results[0]
                setCurrentDescription(found.description ?? "")
              }
            }
          )
        }
      }
    )
  )

  const startEditingName = () => {
    setEditingName(true)
    setEditingNameText(currentName())
  }

  const cancelEditingName = () => {
    setEditingName(false)
    setEditingNameText("")
  }

  const saveName = async () => {
    const text = editingNameText().trim()
    if (!text || !user()?.uid) return

    setSavingName(true)
    try {
      const result = await patchSubject({
        subjectId: props.subject.id,
        updates: { subjectText: text },
      })
      if (result.err) {
        toast.error(`Failed to rename subject: ${result.err}`)
        return
      }
      if (result.ok) {
        toast.success("Subject renamed")
        setCurrentName(result.ok.subject.subjectText)
        cancelEditingName()
      }
    } catch {
      toast.error("Failed to rename subject")
    } finally {
      setSavingName(false)
    }
  }

  const startEditingDesc = () => {
    setEditingDesc(true)
    setEditingDescText(currentDescription())
  }

  const cancelEditingDesc = () => {
    setEditingDesc(false)
    setEditingDescText("")
  }

  const saveDesc = async () => {
    const text = editingDescText().trim()
    if (!user()?.uid) return

    setSavingDesc(true)
    try {
      const result = await patchSubject({
        subjectId: props.subject.id,
        updates: { description: text || " " },
      })
      if (result.err) {
        toast.error(`Failed to update description: ${result.err}`)
        return
      }
      if (result.ok) {
        toast.success("Description updated")
        setCurrentDescription(result.ok.subject.description ?? "")
        cancelEditingDesc()
      }
    } catch {
      toast.error("Failed to update description")
    } finally {
      setSavingDesc(false)
    }
  }

  const handleNameKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault()
      saveName()
    } else if (e.key === "Escape") {
      e.preventDefault()
      cancelEditingName()
    }
  }

  const handleDescKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault()
      saveDesc()
    } else if (e.key === "Escape") {
      e.preventDefault()
      cancelEditingDesc()
    }
  }

  return (
    <div class="flex flex-col h-full overflow-hidden">
      {/* Header */}
      <div class="px-4 py-3 border-b border-border flex-shrink-0">
        <div class="flex items-center gap-2 mb-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={props.onBack}
            class="gap-1.5 p-1 h-auto text-muted-foreground hover:text-foreground"
            aria-label="Go back"
          >
            <ArrowLeft class="h-4 w-4" />
          </Button>

          {/* Subject name */}
          <Show
            when={!editingName()}
            fallback={
              <div class="flex items-center gap-2 flex-1">
                <Input
                  ref={(el: HTMLInputElement) =>
                    requestAnimationFrame(() => el.focus())
                  }
                  value={editingNameText()}
                  onInput={(
                    e: InputEvent & { currentTarget: HTMLInputElement }
                  ) => setEditingNameText(e.currentTarget.value)}
                  onKeyDown={handleNameKeyDown}
                  class="flex-1 h-8"
                  disabled={savingName()}
                />
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={saveName}
                  disabled={savingName()}
                  class="h-7 w-7 p-0"
                  aria-label="Save name"
                >
                  <Check class="h-3.5 w-3.5" />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={cancelEditingName}
                  disabled={savingName()}
                  class="h-7 w-7 p-0"
                  aria-label="Cancel editing name"
                >
                  <X class="h-3.5 w-3.5" />
                </Button>
              </div>
            }
          >
            <h2 class="text-lg font-semibold text-foreground flex-1 truncate">
              {currentName()}
            </h2>
            <Show when={props.onSubjectGraph}>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => props.onSubjectGraph?.(props.subject)}
                class="h-7 w-7 p-0 opacity-60 hover:opacity-100"
                aria-label="Show graph"
                title="Show graph"
              >
                <Network class="h-4 w-4" />
              </Button>
            </Show>
            <Button
              variant="ghost"
              size="sm"
              onClick={startEditingName}
              class="h-7 w-7 p-0 opacity-60 hover:opacity-100"
              aria-label="Edit subject name"
            >
              <Pen class="h-3.5 w-3.5" />
            </Button>
          </Show>
        </div>

        {/* Description */}
        <Show
          when={!editingDesc()}
          fallback={
            <div class="ml-8">
              <Textarea
                ref={(el: HTMLTextAreaElement) =>
                  requestAnimationFrame(() => el.focus())
                }
                value={editingDescText()}
                onInput={(
                  e: InputEvent & { currentTarget: HTMLTextAreaElement }
                ) => setEditingDescText(e.currentTarget.value)}
                onKeyDown={handleDescKeyDown}
                class="text-sm min-h-[60px] resize-none"
                placeholder="Add a description..."
                disabled={savingDesc()}
              />
              <div class="flex items-center gap-2 mt-1.5">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={saveDesc}
                  disabled={savingDesc()}
                  class="h-6 px-2 text-xs"
                >
                  <Check class="h-3 w-3 mr-1" />
                  Save
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={cancelEditingDesc}
                  disabled={savingDesc()}
                  class="h-6 px-2 text-xs"
                >
                  Cancel
                </Button>
                <span class="text-[10px] text-muted-foreground ml-auto">
                  {getPlatformInfo().isMac ? "Cmd" : "Ctrl"}+Enter to save
                </span>
              </div>
            </div>
          }
        >
          <div class="ml-8 flex items-start gap-2">
            <Show
              when={currentDescription()}
              fallback={
                <p class="text-sm text-muted-foreground/50 italic">
                  No description
                </p>
              }
            >
              <p class="text-sm text-muted-foreground flex-1">
                {currentDescription()}
              </p>
            </Show>
            <Button
              variant="ghost"
              size="sm"
              onClick={startEditingDesc}
              class="h-6 w-6 p-0 opacity-60 hover:opacity-100 flex-shrink-0"
              aria-label="Edit description"
            >
              <Pen class="h-3 w-3" />
            </Button>
          </div>
        </Show>
      </div>

      {/* Stats + sort */}
      <div class="px-4 py-2 bg-muted/30 border-b border-border flex-shrink-0">
        <div class="flex items-center justify-between text-sm text-muted-foreground">
          <span class="inline-flex items-center gap-1.5">
            <Hash class="h-3.5 w-3.5" />
            {totalMemoryCount()}{" "}
            {totalMemoryCount() === 1 ? "memory" : "memories"}
          </span>
          <Button
            variant="ghost"
            size="sm"
            onClick={() =>
              setSortDirection((direction) =>
                direction === "desc" ? "asc" : "desc"
              )
            }
            class="h-6 px-2 text-[10px] gap-1 text-muted-foreground hover:text-foreground"
            aria-label={`Sort ${sortDirection() === "desc" ? "oldest first" : "newest first"}`}
          >
            <Clock class="h-3 w-3" />
            {sortDirection() === "desc" ? "Newest first" : "Oldest first"}
          </Button>
        </div>
      </div>

      {/* Memories list */}
      <div class="flex-1 overflow-y-auto">
        <Show when={subjectMemories.isLoading}>
          <div class="flex flex-col items-center justify-center py-12 gap-3">
            <Loader2 class="h-6 w-6 animate-spin text-primary" />
            <p class="text-sm text-muted-foreground">Loading memories...</p>
          </div>
        </Show>

        <Show when={subjectMemories.error}>
          <div class="flex flex-col items-center justify-center py-12 gap-3 text-center px-4">
            <Brain class="h-10 w-10 text-destructive opacity-60" />
            <p class="text-sm text-destructive">{subjectMemories.error}</p>
          </div>
        </Show>

        <Show
          when={
            !subjectMemories.isLoading &&
            !subjectMemories.error &&
            subjectMemories.memories.length === 0 &&
            subjectMemories.externalMemories.length === 0
          }
        >
          <div class="flex flex-col items-center justify-center py-12 gap-3 text-center px-4">
            <Brain class="h-10 w-10 text-muted-foreground opacity-40" />
            <p class="text-sm text-muted-foreground">
              No memories found for this subject
            </p>
          </div>
        </Show>

        <Show
          when={
            !subjectMemories.isLoading &&
            !subjectMemories.error &&
            (subjectMemories.memories.length > 0 ||
              subjectMemories.externalMemories.length > 0)
          }
        >
          <div class="p-4 space-y-2">
            <For each={sortedMemories()}>
              {(memory) => (
                <MemoryListItem
                  memory={memory}
                  details={subjectMemories.pairDetails[memory.id]}
                  onClick={props.onMemoryClick}
                  onGraphClick={props.onGraphClick}
                  onSubjectClick={props.onSubjectTextClick}
                />
              )}
            </For>
            <For each={subjectMemories.externalMemories}>
              {(em) => <ExternalMemoryListItem externalMemory={em} />}
            </For>
            <Show when={subjectMemories.hasMore}>
              <Button
                variant="outline"
                size="sm"
                class="w-full"
                disabled={subjectMemories.isLoadingMore}
                onClick={() => void subjectMemories.fetchNextPage()}
              >
                <Show
                  when={subjectMemories.isLoadingMore}
                  fallback={
                    <>
                      <ChevronDown class="h-3.5 w-3.5 mr-1.5" />
                      Show more
                      <Show when={remainingMemoryCount() > 0}>
                        {` (${remainingMemoryCount()} remaining)`}
                      </Show>
                    </>
                  }
                >
                  <>
                    <Loader2 class="h-3.5 w-3.5 mr-1.5 animate-spin" />
                    Loading more...
                  </>
                </Show>
              </Button>
            </Show>
          </div>
        </Show>
      </div>
    </div>
  )
}

export default SubjectProfileView

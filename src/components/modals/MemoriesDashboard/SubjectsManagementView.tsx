import {
  Brain,
  Check,
  ChevronRight,
  Edit2,
  Hash,
  Loader2,
  Search,
  X,
} from "lucide-solid"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
import { toast } from "sonner-solid"
import {
  renameSubject,
  searchSubjects,
  updateSubjectDescription,
} from "@/api/kg"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { useAuth } from "@/hooks/useAuth"
import { createMemoryCount } from "@/hooks/useMemoryCount"
import { useTopSubjects } from "@/hooks/useTopSubjects"
import { getPlatformInfo } from "@/lib/platform"
import { Subject } from "@/types/common"
import "@/components/modals/MemoryNetwork.css"

interface SubjectsManagementViewProps {
  onSubjectClick: (subject: Subject) => void
  onOpenGraph?: () => void
  onViewPairs: (subject: Subject) => void
}

const SubjectsManagementView: Component<SubjectsManagementViewProps> = (
  props
) => {
  const { user } = useAuth()

  // Use shared top subjects hook (same query as useMemoryStats)
  const topSubjectsQuery = useTopSubjects()

  // Local state for search results (overrides query data when searching)
  const [searchResults, setSearchResults] = createSignal<Subject[] | null>(null)
  const [searchQuery, setSearchQuery] = createSignal("")
  const [isSearching, setIsSearching] = createSignal(false)
  const [editingSubjectId, setEditingSubjectId] = createSignal<string | null>(
    null
  )
  const [editingText, setEditingText] = createSignal("")
  const [editingDescriptionId, setEditingDescriptionId] = createSignal<
    string | null
  >(null)
  const [editingDescriptionText, setEditingDescriptionText] = createSignal("")
  const [saving, setSaving] = createSignal(false)
  const [savingDescription, setSavingDescription] = createSignal(false)
  let searchTimeoutRef: ReturnType<typeof setTimeout> | null = null
  const { count: totalMemoryCount } = createMemoryCount()

  // Derive subjects: use search results if searching, else use query data
  // Memoized to prevent unnecessary recalculations
  const subjects = createMemo(
    () => searchResults() ?? topSubjectsQuery.subjects()
  )
  const loading = createMemo(
    () =>
      topSubjectsQuery.isLoading() || (isSearching() && subjects().length === 0)
  )

  // Load more uses the infinite query's fetchNextPage
  const loadMoreSubjects = () => {
    if (searchQuery()) return // Don't paginate during search
    topSubjectsQuery.fetchNextPage()
  }

  // Helper to update a subject in both query cache and search results
  const updateSubjectLocally = (updatedSubject: Subject) => {
    // Update query cache
    topSubjectsQuery.updateSubjectInCache(updatedSubject.id, {
      subjectText: updatedSubject.subjectText,
      description: updatedSubject.description,
    })

    // Also update search results if we're in search mode
    const currentSearchResults = searchResults()
    if (currentSearchResults) {
      setSearchResults(
        currentSearchResults.map((s) =>
          s.id === updatedSubject.id ? updatedSubject : s
        )
      )
    }
  }

  const performSearch = async (query: string) => {
    if (!user()?.uid || !query.trim()) return

    setIsSearching(true)
    try {
      const result = await searchSubjects({
        userID: user()!.uid,
        query: query.trim(),
        topK: 50,
        minSimilarity: 0.1,
      })

      if (result.err) {
        toast.error(`Search failed: ${result.err}`)
        return
      }

      if (result.ok) {
        setSearchResults(result.ok.results)
      }
    } catch (error) {
      console.error("Error searching subjects:", error)
      toast.error("Search failed")
    } finally {
      setIsSearching(false)
    }
  }

  // Debounced search effect
  createEffect(() => {
    if (searchTimeoutRef) {
      clearTimeout(searchTimeoutRef)
    }

    const query = searchQuery()
    if (query.trim()) {
      setIsSearching(true)
      searchTimeoutRef = setTimeout(() => {
        performSearch(query)
      }, 300)
    } else {
      // Reset to query data when search is cleared
      setSearchResults(null)
    }

    return () => {
      if (searchTimeoutRef) {
        clearTimeout(searchTimeoutRef)
      }
    }
  })

  const startEditing = (subject: Subject) => {
    setEditingSubjectId(subject.id)
    setEditingText(subject.subjectText)
  }

  const cancelEditing = () => {
    setEditingSubjectId(null)
    setEditingText("")
  }

  const saveEdit = async () => {
    const currentEditingId = editingSubjectId()
    const currentEditingText = editingText()
    if (!currentEditingId || !currentEditingText.trim() || !user()?.uid) return

    setSaving(true)
    try {
      const result = await renameSubject({
        userID: user()!.uid,
        subjectId: currentEditingId,
        newSubjectText: currentEditingText.trim(),
      })

      if (result.err) {
        toast.error(`Failed to rename subject: ${result.err}`)
        return
      }

      if (result.ok) {
        toast.success("Subject renamed successfully!")
        // Use the API response to update cache and search results
        updateSubjectLocally(result.ok.subject)
        cancelEditing()
      }
    } catch (error) {
      console.error("Error renaming subject:", error)
      toast.error("Failed to rename subject")
    } finally {
      setSaving(false)
    }
  }

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault()
      e.stopPropagation()
      saveEdit()
    } else if (e.key === "Escape") {
      e.preventDefault()
      e.stopPropagation()
      cancelEditing()
    }
  }

  const startEditingDescription = (subject: Subject) => {
    setEditingDescriptionId(subject.id)
    setEditingDescriptionText(subject.description || "")
  }

  const cancelEditingDescription = () => {
    setEditingDescriptionId(null)
    setEditingDescriptionText("")
  }

  const saveDescriptionEdit = async () => {
    const currentDescId = editingDescriptionId()
    const currentDescText = editingDescriptionText()
    if (!currentDescId || !user()?.uid) return

    setSavingDescription(true)
    try {
      const result = await updateSubjectDescription({
        userID: user()!.uid,
        subjectId: currentDescId,
        newDescription: currentDescText.trim(),
      })

      if (result.err) {
        toast.error(`Failed to update description: ${result.err}`)
        return
      }

      if (result.ok) {
        toast.success("Description updated successfully!")
        // Use the API response to update cache and search results
        updateSubjectLocally(result.ok.subject)
        cancelEditingDescription()
      }
    } catch (error) {
      console.error("Error updating description:", error)
      toast.error("Failed to update description")
    } finally {
      setSavingDescription(false)
    }
  }

  const handleDescriptionKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault()
      e.stopPropagation()
      saveDescriptionEdit()
    } else if (e.key === "Escape") {
      e.preventDefault()
      e.stopPropagation()
      cancelEditingDescription()
    }
  }

  return (
    <div class="subjects-management-view flex flex-col h-full bg-background">
      {/* Header */}
      <div class="flex items-center justify-between p-4 border-b border-border">
        <div class="flex items-center gap-2">
          <Brain class="h-5 w-5 text-primary" />
          <h2 class="text-lg font-semibold">Memory Subjects</h2>
          <Show when={!searchQuery()}>
            <span class="text-sm text-muted-foreground">
              Top {subjects().length}{" "}
              {subjects().length === 1 ? "subject" : "subjects"}
            </span>
          </Show>
        </div>
      </div>

      {/* Search Bar */}
      <div class="p-4 border-b border-border">
        <div class="relative">
          <Search class="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            type="text"
            placeholder="Search subjects..."
            value={searchQuery()}
            onInput={(e: InputEvent & { currentTarget: HTMLInputElement }) =>
              setSearchQuery(e.currentTarget.value)
            }
            class="pl-10"
          />
          <Show when={isSearching()}>
            <Loader2 class="absolute right-3 top-1/2 transform -translate-y-1/2 h-4 w-4 animate-spin text-muted-foreground" />
          </Show>
        </div>
      </div>

      {/* Stats Bar */}
      <Show when={!searchQuery() && subjects().length > 0}>
        <div class="px-4 py-2 bg-muted/30 border-b border-border">
          <div class="flex items-center gap-4 text-sm text-muted-foreground">
            <span>
              <Hash class="h-3 w-3 inline mr-1" />
              {totalMemoryCount.toLocaleString()} total memories
            </span>
          </div>
        </div>
      </Show>

      {/* Subjects List */}
      <div class="flex-1 overflow-y-auto">
        <Switch>
          {/* Loading state */}
          <Match when={loading() && subjects().length === 0}>
            <div class="flex flex-col items-center justify-center h-full p-8">
              <Loader2 class="h-8 w-8 animate-spin text-primary mb-4" />
              <p class="text-muted-foreground">Loading subjects...</p>
            </div>
          </Match>

          {/* Empty state */}
          <Match when={subjects().length === 0}>
            <div class="flex flex-col items-center justify-center h-full p-8 text-center">
              <Brain class="h-12 w-12 text-muted-foreground mb-4 opacity-50" />
              <p class="text-muted-foreground">
                {searchQuery()
                  ? `No subjects found for "${searchQuery()}"`
                  : "No subjects found"}
              </p>
              <Show when={searchQuery()}>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setSearchQuery("")}
                  class="mt-4"
                >
                  Clear Search
                </Button>
              </Show>
            </div>
          </Match>

          {/* Content state - has subjects */}
          <Match when={subjects().length > 0}>
            <div class="p-4 space-y-2">
              <For each={subjects()}>
                {(subject) => (
                  <div
                    class="subject-card group bg-card border border-border rounded-lg p-4 hover:border-primary/30 transition-all cursor-pointer"
                    onClick={() => {
                      // Don't trigger subject click if we're editing this subject
                      if (
                        editingSubjectId() === subject.id ||
                        editingDescriptionId() === subject.id
                      ) {
                        return
                      }
                      props.onSubjectClick(subject)
                    }}
                  >
                    <div class="flex items-start justify-between gap-3">
                      <div class="flex-1 min-w-0">
                        <Show
                          when={editingSubjectId() === subject.id}
                          fallback={
                            <div class="flex items-center gap-2 mb-1">
                              <h3 class="font-semibold text-foreground truncate flex-1">
                                {subject.subjectText}
                              </h3>
                              <button
                                onClick={(e: MouseEvent) => {
                                  e.stopPropagation()
                                  startEditing(subject)
                                }}
                                onMouseDown={(e: MouseEvent) =>
                                  e.stopPropagation()
                                }
                                class="opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity p-1 hover:bg-muted rounded"
                              >
                                <Edit2 class="h-3.5 w-3.5 text-muted-foreground" />
                              </button>
                            </div>
                          }
                        >
                          <div
                            class="flex items-center gap-2 mb-2"
                            onClick={(e: MouseEvent) => e.stopPropagation()}
                          >
                            <Input
                              value={editingText()}
                              onInput={(
                                e: InputEvent & {
                                  currentTarget: HTMLInputElement
                                }
                              ) => setEditingText(e.currentTarget.value)}
                              onKeyDown={handleKeyDown}
                              onClick={(e: MouseEvent) => e.stopPropagation()}
                              class="flex-1"
                              autofocus
                              disabled={saving()}
                            />
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={(e: MouseEvent) => {
                                e.stopPropagation()
                                saveEdit()
                              }}
                              disabled={saving()}
                              class="h-8 w-8 p-0"
                            >
                              <Check class="h-4 w-4" />
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={(e: MouseEvent) => {
                                e.stopPropagation()
                                cancelEditing()
                              }}
                              disabled={saving()}
                              class="h-8 w-8 p-0"
                            >
                              <X class="h-4 w-4" />
                            </Button>
                          </div>
                        </Show>
                        <Show
                          when={editingDescriptionId() === subject.id}
                          fallback={
                            <div class="flex items-start gap-2 mb-2 group/desc">
                              <Show
                                when={subject.description}
                                fallback={
                                  <p class="text-sm text-muted-foreground/50 italic flex-1">
                                    No description
                                  </p>
                                }
                              >
                                <p class="text-sm text-muted-foreground line-clamp-2 flex-1">
                                  {subject.description}
                                </p>
                              </Show>
                              <button
                                onClick={(e: MouseEvent) => {
                                  e.stopPropagation()
                                  startEditingDescription(subject)
                                }}
                                onMouseDown={(e: MouseEvent) =>
                                  e.stopPropagation()
                                }
                                class="opacity-100 md:opacity-0 md:group-hover/desc:opacity-100 transition-opacity p-1 hover:bg-muted rounded flex-shrink-0"
                                title="Edit description"
                              >
                                <Edit2 class="h-3 w-3 text-muted-foreground" />
                              </button>
                            </div>
                          }
                        >
                          <div
                            class="mb-2"
                            onClick={(e: MouseEvent) => e.stopPropagation()}
                          >
                            <Textarea
                              value={editingDescriptionText()}
                              onInput={(
                                e: InputEvent & {
                                  currentTarget: HTMLTextAreaElement
                                }
                              ) =>
                                setEditingDescriptionText(e.currentTarget.value)
                              }
                              onKeyDown={handleDescriptionKeyDown}
                              onClick={(e: MouseEvent) => e.stopPropagation()}
                              class="text-sm min-h-[60px] resize-none"
                              placeholder="Add a description..."
                              autofocus
                              disabled={savingDescription()}
                            />
                            <div class="flex items-center gap-2 mt-2">
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={(e: MouseEvent) => {
                                  e.stopPropagation()
                                  saveDescriptionEdit()
                                }}
                                disabled={savingDescription()}
                                class="h-7 px-2 text-xs"
                              >
                                <Check class="h-3 w-3 mr-1" />
                                Save
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={(e: MouseEvent) => {
                                  e.stopPropagation()
                                  cancelEditingDescription()
                                }}
                                disabled={savingDescription()}
                                class="h-7 px-2 text-xs"
                              >
                                <X class="h-3 w-3 mr-1" />
                                Cancel
                              </Button>
                              <span class="text-xs text-muted-foreground ml-auto">
                                {getPlatformInfo().isMac ? "⌘" : "Ctrl"}+Enter
                                to save, Esc to cancel
                              </span>
                            </div>
                          </div>
                        </Show>
                        <div class="flex items-center gap-4 text-xs text-muted-foreground">
                          <span>
                            {subject.pairCount || 0}{" "}
                            {(subject.pairCount || 0) === 1
                              ? "memory"
                              : "memories"}
                          </span>
                          <Show
                            when={
                              subject.similarity !== undefined && searchQuery()
                            }
                          >
                            <span class="text-primary">
                              {((subject.similarity ?? 0) * 100).toFixed(0)}%
                              match
                            </span>
                          </Show>
                        </div>
                      </div>
                      <div class="flex items-center gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={(e: MouseEvent) => {
                            e.stopPropagation()
                            props.onViewPairs(subject)
                          }}
                          class="opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity h-8"
                        >
                          View
                        </Button>
                        <ChevronRight class="h-4 w-4 text-muted-foreground opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity" />
                      </div>
                    </div>
                  </div>
                )}
              </For>
            </div>

            {/* Load More Button */}
            <Show
              when={
                !searchQuery() &&
                topSubjectsQuery.hasNextPage() &&
                !topSubjectsQuery.isFetchingNextPage()
              }
            >
              <div class="p-4 border-t border-border">
                <Button
                  variant="outline"
                  onClick={loadMoreSubjects}
                  class="w-full"
                >
                  Load More Subjects
                </Button>
              </div>
            </Show>

            <Show when={topSubjectsQuery.isFetchingNextPage()}>
              <div class="p-4 text-center">
                <Loader2 class="h-5 w-5 animate-spin text-muted-foreground mx-auto" />
              </div>
            </Show>
          </Match>
        </Switch>
      </div>
    </div>
  )
}

export default SubjectsManagementView

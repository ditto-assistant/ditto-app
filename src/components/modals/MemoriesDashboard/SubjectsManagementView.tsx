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
import React, { createEffect, createSignal, useRef } from "solid-js"
import { toast } from "sonner-solid"
import {
  getTopSubjects,
  renameSubject,
  searchSubjects,
  updateSubjectDescription,
} from "@/api/kg"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { createMemoryCount } from "@/hooks/createMemoryCount"
import { useAuth } from "@/hooks/useAuth"
import { getPlatformInfo } from "@/lib/platform"
import { Subject } from "@/types/common"
import "@/components/modals/MemoryNetwork.css"

interface SubjectsManagementViewProps {
  onSubjectClick: (subject: Subject) => void
  onOpenGraph?: () => void
  onViewPairs: (subject: Subject) => void
}

const SubjectsManagementView: Component<SubjectsManagementViewProps> = ({
  onSubjectClick,
  onOpenGraph,
  onViewPairs,
}) => {
  const { user } = useAuth()
  const [subjects, setSubjects] = createSignal<Subject[]>([])
  const [loading, setLoading] = createSignal(true)
  const [searchQuery, setSearchQuery] = createSignal("")
  const [isSearching, setIsSearching] = createSignal(false)
  const [offset, setOffset] = createSignal(0)
  const [hasMore, setHasMore] = createSignal(true)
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
  const searchTimeoutRef = useRef<NodeJS.Timeout | null>(null)
  const limit = 20
  const { count: totalMemoryCount } = createMemoryCount()

  const loadSubjects =
    (async () => {
      if (!user?.uid) return

      setLoading(true)
      try {
        const result = await getTopSubjects({
          userID: user.uid,
          limit,
          offset: 0,
        })

        if (result.err) {
          toast.error(`Failed to load subjects: ${result.err}`)
          return
        }

        if (result.ok) {
          setSubjects(result.ok.results)
          setHasMore(result.ok.results.length === limit)
          setOffset(0)
        }
      } catch (error) {
        console.error("Error loading subjects:", error)
        toast.error("Failed to load subjects")
      } finally {
        setLoading(false)
        setIsSearching(false)
      }
    },
    [user?.uid])

  const loadMoreSubjects =
    (async () => {
      if (!user?.uid || loading || isSearching || !hasMore) return

      setLoading(true)
      try {
        const result = await getTopSubjects({
          userID: user.uid,
          limit,
          offset: offset + limit,
        })

        if (result.err) {
          toast.error(`Failed to load more subjects: ${result.err}`)
          return
        }

        if (result.ok) {
          setSubjects((prev) => [...prev, ...result.ok!.results])
          setHasMore(result.ok!.results.length === limit)
          setOffset((prev) => prev + limit)
        }
      } catch (error) {
        console.error("Error loading more subjects:", error)
        toast.error("Failed to load more subjects")
      } finally {
        setLoading(false)
      }
    },
    [user?.uid, offset, loading, isSearching, hasMore])

  const performSearch =
    (async (query: string) => {
      if (!user?.uid || !query.trim()) return

      setIsSearching(true)
      try {
        const result = await searchSubjects({
          userID: user.uid,
          query: query.trim(),
          topK: 50,
          minSimilarity: 0.1,
        })

        if (result.err) {
          toast.error(`Search failed: ${result.err}`)
          return
        }

        if (result.ok) {
          setSubjects(result.ok.results)
          setHasMore(false) // Search results don't paginate
          setOffset(0)
        }
      } catch (error) {
        console.error("Error searching subjects:", error)
        toast.error("Search failed")
      } finally {
        setIsSearching(false)
      }
    },
    [user?.uid])

  // Load initial subjects
  createEffect(() => {
    loadSubjects()
  }, [loadSubjects])

  // Debounced search
  createEffect(() => {
    if (searchTimeoutRef.current) {
      clearTimeout(searchTimeoutRef.current)
    }

    if (searchQuery.trim()) {
      setIsSearching(true)
      searchTimeoutRef.current = setTimeout(() => {
        performSearch(searchQuery)
      }, 300)
    } else {
      // Reset to top subjects when search is cleared
      setOffset(0)
      loadSubjects()
    }

    return () => {
      if (searchTimeoutRef.current) {
        clearTimeout(searchTimeoutRef.current)
      }
    }
  }, [searchQuery, loadSubjects, performSearch])

  const startEditing = (subject: Subject) => {
    setEditingSubjectId(subject.id)
    setEditingText(subject.subject_text)
  }

  const cancelEditing =
    (() => {
      setEditingSubjectId(null)
      setEditingText("")
    },
    [])

  const saveEdit =
    (async () => {
      if (!editingSubjectId || !editingText.trim() || !user?.uid) return

      setSaving(true)
      try {
        const result = await renameSubject({
          userID: user.uid,
          subjectId: editingSubjectId,
          newSubjectText: editingText.trim(),
        })

        if (result.err) {
          toast.error(`Failed to rename subject: ${result.err}`)
          return
        }

        if (result.ok) {
          toast.success("Subject renamed successfully!")
          // Update the subject in the list
          setSubjects((prev) =>
            prev.map((s) =>
              s.id === editingSubjectId
                ? { ...s, subject_text: result.ok!.subject.subject_text }
                : s
            )
          )
          cancelEditing()
        }
      } catch (error) {
        console.error("Error renaming subject:", error)
        toast.error("Failed to rename subject")
      } finally {
        setSaving(false)
      }
    },
    [editingSubjectId, editingText, user?.uid, cancelEditing])

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      saveEdit()
    } else if (e.key === "Escape") {
      cancelEditing()
    }
  }

  const startEditingDescription = (subject: Subject) => {
    setEditingDescriptionId(subject.id)
    setEditingDescriptionText(subject.description || "")
  }

  const cancelEditingDescription =
    (() => {
      setEditingDescriptionId(null)
      setEditingDescriptionText("")
    },
    [])

  const saveDescriptionEdit =
    (async () => {
      if (!editingDescriptionId || !user?.uid) return

      setSavingDescription(true)
      try {
        const result = await updateSubjectDescription({
          userID: user.uid,
          subjectId: editingDescriptionId,
          newDescription: editingDescriptionText.trim(),
        })

        if (result.err) {
          toast.error(`Failed to update description: ${result.err}`)
          return
        }

        if (result.ok) {
          toast.success("Description updated successfully!")
          // Update the subject in the list
          setSubjects((prev) =>
            prev.map((s) =>
              s.id === editingDescriptionId
                ? { ...s, description: result.ok!.subject.description }
                : s
            )
          )
          cancelEditingDescription()
        }
      } catch (error) {
        console.error("Error updating description:", error)
        toast.error("Failed to update description")
      } finally {
        setSavingDescription(false)
      }
    },
    [
      editingDescriptionId,
      editingDescriptionText,
      user?.uid,
      cancelEditingDescription,
    ])

  const handleDescriptionKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      saveDescriptionEdit()
    } else if (e.key === "Escape") {
      cancelEditingDescription()
    }
  }

  return (
    <div className="subjects-management-view flex flex-col h-full bg-background">
      {/* Header */}
      <div className="flex items-center justify-between p-4 border-b border-border">
        <div className="flex items-center gap-2">
          <Brain className="h-5 w-5 text-primary" />
          <h2 className="text-lg font-semibold">Memory Subjects</h2>
          {!searchQuery && (
            <span className="text-sm text-muted-foreground">
              Top {subjects.length}{" "}
              {subjects.length === 1 ? "subject" : "subjects"}
            </span>
          )}
        </div>
      </div>

      {/* Search Bar */}
      <div className="p-4 border-b border-border">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            type="text"
            placeholder="Search subjects..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-10"
          />
          {isSearching && (
            <Loader2 className="absolute right-3 top-1/2 transform -translate-y-1/2 h-4 w-4 animate-spin text-muted-foreground" />
          )}
        </div>
      </div>

      {/* Stats Bar */}
      {!searchQuery && subjects.length > 0 && (
        <div className="px-4 py-2 bg-muted/30 border-b border-border">
          <div className="flex items-center gap-4 text-sm text-muted-foreground">
            <span>
              <Hash className="h-3 w-3 inline mr-1" />
              {totalMemoryCount.toLocaleString()} total memories
            </span>
          </div>
        </div>
      )}

      {/* Subjects List */}
      <div className="flex-1 overflow-y-auto">
        {loading && subjects.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full p-8">
            <Loader2 className="h-8 w-8 animate-spin text-primary mb-4" />
            <p className="text-muted-foreground">Loading subjects...</p>
          </div>
        ) : subjects.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full p-8 text-center">
            <Brain className="h-12 w-12 text-muted-foreground mb-4 opacity-50" />
            <p className="text-muted-foreground">
              {searchQuery
                ? `No subjects found for "${searchQuery}"`
                : "No subjects found"}
            </p>
            {searchQuery && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setSearchQuery("")}
                className="mt-4"
              >
                Clear Search
              </Button>
            )}
          </div>
        ) : (
          <div className="p-4 space-y-2">
            {subjects.map((subject) => (
              <div
                key={subject.id}
                className="subject-card group bg-card border border-border rounded-lg p-4 hover:border-primary/30 transition-all cursor-pointer"
                onClick={() => {
                  // Don't trigger subject click if we're editing this subject
                  if (
                    editingSubjectId === subject.id ||
                    editingDescriptionId === subject.id
                  ) {
                    return
                  }
                  onSubjectClick(subject)
                }}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex-1 min-w-0">
                    {editingSubjectId === subject.id ? (
                      <div
                        className="flex items-center gap-2 mb-2"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Input
                          value={editingText}
                          onChange={(e) => setEditingText(e.target.value)}
                          onKeyDown={handleKeyDown}
                          onClick={(e) => e.stopPropagation()}
                          className="flex-1"
                          autoFocus
                          disabled={saving}
                        />
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={(e) => {
                            e.stopPropagation()
                            saveEdit()
                          }}
                          disabled={saving}
                          className="h-8 w-8 p-0"
                        >
                          <Check className="h-4 w-4" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={(e) => {
                            e.stopPropagation()
                            cancelEditing()
                          }}
                          disabled={saving}
                          className="h-8 w-8 p-0"
                        >
                          <X className="h-4 w-4" />
                        </Button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2 mb-1">
                        <h3 className="font-semibold text-foreground truncate flex-1">
                          {subject.subject_text}
                        </h3>
                        <button
                          onClick={(e) => {
                            e.stopPropagation()
                            startEditing(subject)
                          }}
                          onMouseDown={(e) => e.stopPropagation()}
                          className="opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity p-1 hover:bg-muted rounded"
                        >
                          <Edit2 className="h-3.5 w-3.5 text-muted-foreground" />
                        </button>
                      </div>
                    )}
                    {editingDescriptionId === subject.id ? (
                      <div
                        className="mb-2"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Textarea
                          value={editingDescriptionText}
                          onChange={(e) =>
                            setEditingDescriptionText(e.target.value)
                          }
                          onKeyDown={handleDescriptionKeyDown}
                          onClick={(e) => e.stopPropagation()}
                          className="text-sm min-h-[60px] resize-none"
                          placeholder="Add a description..."
                          autoFocus
                          disabled={savingDescription}
                        />
                        <div className="flex items-center gap-2 mt-2">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={(e) => {
                              e.stopPropagation()
                              saveDescriptionEdit()
                            }}
                            disabled={savingDescription}
                            className="h-7 px-2 text-xs"
                          >
                            <Check className="h-3 w-3 mr-1" />
                            Save
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={(e) => {
                              e.stopPropagation()
                              cancelEditingDescription()
                            }}
                            disabled={savingDescription}
                            className="h-7 px-2 text-xs"
                          >
                            <X className="h-3 w-3 mr-1" />
                            Cancel
                          </Button>
                          <span className="text-xs text-muted-foreground ml-auto">
                            {getPlatformInfo().isMac ? "⌘" : "Ctrl"}+Enter to
                            save, Esc to cancel
                          </span>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-start gap-2 mb-2 group/desc">
                        {subject.description ? (
                          <p className="text-sm text-muted-foreground line-clamp-2 flex-1">
                            {subject.description}
                          </p>
                        ) : (
                          <p className="text-sm text-muted-foreground/50 italic flex-1">
                            No description
                          </p>
                        )}
                        <button
                          onClick={(e) => {
                            e.stopPropagation()
                            startEditingDescription(subject)
                          }}
                          onMouseDown={(e) => e.stopPropagation()}
                          className="opacity-100 md:opacity-0 md:group-hover/desc:opacity-100 transition-opacity p-1 hover:bg-muted rounded flex-shrink-0"
                          title="Edit description"
                        >
                          <Edit2 className="h-3 w-3 text-muted-foreground" />
                        </button>
                      </div>
                    )}
                    <div className="flex items-center gap-4 text-xs text-muted-foreground">
                      <span>
                        {subject.pair_count || 0}{" "}
                        {(subject.pair_count || 0) === 1
                          ? "memory"
                          : "memories"}
                      </span>
                      {subject.similarity !== undefined && searchQuery && (
                        <span className="text-primary">
                          {(subject.similarity * 100).toFixed(0)}% match
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={(e) => {
                        e.stopPropagation()
                        onViewPairs(subject)
                      }}
                      className="opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity h-8"
                    >
                      View
                    </Button>
                    <ChevronRight className="h-4 w-4 text-muted-foreground opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Load More Button */}
        {!searchQuery && hasMore && !loading && (
          <div className="p-4 border-t border-border">
            <Button
              variant="outline"
              onClick={loadMoreSubjects}
              className="w-full"
            >
              Load More Subjects
            </Button>
          </div>
        )}

        {loading && subjects.length > 0 && (
          <div className="p-4 text-center">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground mx-auto" />
          </div>
        )}
      </div>
    </div>
  )
}

export default SubjectsManagementView

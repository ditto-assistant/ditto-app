import { type Component, createMemo, createSignal, For, Show } from "solid-js"
import { useQuery } from "@tanstack/solid-query"
import {
  ArrowLeft,
  Brain,
  Check,
  Hash,
  Loader2,
  MessageSquare,
  Pencil,
  Search,
  X,
} from "lucide-solid"
import { toast } from "sonner-solid"
import { Button } from "@/components/ui/button"
import MarkdownRenderer from "@/components/MarkdownRenderer"
import {
  getComprehensivePairDetails,
  getPairIdsBySubjectId,
  patchSubject,
} from "@/api/kg"
import { useAuth } from "@/hooks/useAuth"
import { useMemoryViewer } from "@/hooks/useMemoryViewer"
import { useTopSubjects } from "@/hooks/useTopSubjects"
import {
  type ActiveSubjectData,
  activeSubjectData,
  requestMainAgent,
  requestSubjectView,
} from "@/hooks/useHomeScreen"
import { cn } from "@/lib/utils"

const FIVE_MINUTES_MS = 5 * 60 * 1000
const MEMORY_LIMIT = 25
const HEADLINE_MAX_LEN = 100
const TITLE_FALLBACK = "Memory Pair"

interface SubjectMemoryItem {
  pairId: string
  headline: string
  description: string
  timestamp: string | null
  timestampFormatted: string
}

function truncate(text: string, max = HEADLINE_MAX_LEN): string {
  const trimmed = text.trim()
  return trimmed.length > max ? trimmed.slice(0, max) + "…" : trimmed
}

function getMemoryHeadline(detail: {
  title: string
  description: string
  input?: unknown
}): string {
  const title = detail.title.trim()
  if (title && title !== TITLE_FALLBACK) return title

  const input = detail.input as
    | Array<{ type?: string; content?: string }>
    | undefined
  const textPart = input?.find(
    (part) =>
      part?.type === "text" &&
      typeof part.content === "string" &&
      part.content.trim().length > 0
  )
  if (textPart?.content) return truncate(textPart.content)

  const description = detail.description.trim()
  if (description) return truncate(description)

  return "Untitled memory"
}

/**
 * Subject browser body: sidebar list + detail viewer on desktop, single panel
 * on mobile. Shared between the full-page `SubjectSurface` and the Memories
 * "Subjects" subtab. Pass `onBack` to show a back-to-list control on mobile
 * when a subject is selected (the embedded subtab has no full-page header).
 */
export const SubjectBrowser: Component<{ onBack?: () => void }> = (props) => {
  const subject = activeSubjectData
  const hasSelectedSubject = createMemo(() => {
    const s = subject()
    return s != null && s.id !== ""
  })

  return (
    <div class="h-full min-h-0">
      {/* Desktop: sidebar + viewer */}
      <div class="hidden h-full md:flex">
        <div class="w-72 shrink-0 border-r border-border overflow-y-auto">
          <SubjectList />
        </div>
        <div class="flex-1 min-w-0 overflow-y-auto">
          <Show
            when={hasSelectedSubject()}
            fallback={
              <div class="flex h-full items-center justify-center text-sm text-muted-foreground">
                Select a subject to view its memories
              </div>
            }
          >
            <SubjectDetail subject={subject()!} />
          </Show>
        </div>
      </div>

      {/* Mobile: single panel */}
      <div class="h-full overflow-y-auto md:hidden">
        <Show when={hasSelectedSubject()} fallback={<SubjectList />}>
          <Show when={props.onBack}>
            <button
              type="button"
              onClick={props.onBack}
              class="flex items-center gap-1 px-4 pt-3 text-sm text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft class="h-4 w-4" />
              All subjects
            </button>
          </Show>
          <SubjectDetail subject={subject()!} />
        </Show>
      </div>
    </div>
  )
}

/**
 * Full-page subject browser surface (the standalone `subject` main surface,
 * reached from chat via subject links / search).
 */
const SubjectSurface: Component = () => {
  return (
    <section
      class="main-surface-shell"
      aria-label="Memories"
      data-main-surface="subject"
    >
      <div class="main-surface-header">
        <div class="flex items-center gap-3 min-w-0">
          <Button
            variant="ghost"
            size="icon"
            class="h-9 w-9 rounded-full"
            onClick={requestMainAgent}
            aria-label="Back to chat"
            title="Back to chat"
          >
            <ArrowLeft class="h-4 w-4 text-primary" />
          </Button>
          <Brain class="h-5 w-5 text-primary" />
          <div class="min-w-0">
            <p class="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
              Memory
            </p>
            <h1 class="truncate font-serif text-xl font-bold text-foreground">
              Subjects
            </h1>
          </div>
        </div>
      </div>

      <div class="main-surface-body">
        <SubjectBrowser />
      </div>
    </section>
  )
}

export default SubjectSurface

// ---------------------------------------------------------------------------
// Subject List — shared between desktop sidebar and mobile view
// ---------------------------------------------------------------------------

const SubjectList: Component = () => {
  const topSubjects = useTopSubjects()
  const [filterText, setFilterText] = createSignal("")
  const selected = activeSubjectData

  const filteredSubjects = createMemo(() => {
    const term = filterText().trim().toLowerCase()
    if (!term) return topSubjects.subjects()
    return topSubjects
      .subjects()
      .filter((s) => s.subjectText.toLowerCase().includes(term))
  })

  return (
    <div class="flex h-full flex-col">
      {/* Search filter */}
      <div class="shrink-0 p-3">
        <div class="relative">
          <Search class="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            placeholder="Filter subjects..."
            value={filterText()}
            onInput={(e) => setFilterText(e.currentTarget.value)}
            class={cn(
              "w-full rounded-lg border border-border bg-input py-2.5 pl-9 pr-3 text-sm transition-all paper-1",
              "placeholder:text-muted-foreground/60 focus:outline-none focus:ring-2 focus:ring-primary/50"
            )}
            aria-label="Filter subjects"
          />
        </div>
      </div>

      <div class="flex-1 min-h-0 overflow-y-auto px-3 pb-3">
        <Show
          when={!topSubjects.isLoading()}
          fallback={
            <div class="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
              <Loader2 class="h-4 w-4 animate-spin" />
              Loading…
            </div>
          }
        >
          <Show
            when={filteredSubjects().length > 0}
            fallback={
              <div class="py-12 text-center text-sm text-muted-foreground">
                {filterText().trim()
                  ? "No subjects match your filter"
                  : "No subjects yet. Start chatting to build your knowledge graph."}
              </div>
            }
          >
            <ul class="space-y-1" role="list">
              <For each={filteredSubjects()}>
                {(subject) => {
                  const isSelected = () => selected()?.id === subject.id

                  return (
                    <li>
                      <button
                        type="button"
                        onClick={() =>
                          requestSubjectView({
                            id: subject.id,
                            name: subject.subjectText,
                            description: subject.description,
                            pairCount: subject.pairCount,
                          })
                        }
                        class={cn(
                          "group flex w-full items-center gap-2.5 rounded-lg px-3 py-2",
                          "text-left text-sm transition-all",
                          isSelected()
                            ? "bg-primary/10 text-primary paper-1 border border-primary/10"
                            : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                        )}
                        aria-current={isSelected() ? "page" : undefined}
                        aria-label={`View subject: ${subject.subjectText}`}
                      >
                        <Hash class="h-3.5 w-3.5 shrink-0 text-primary/70" />
                        <span class="flex-1 min-w-0 truncate">
                          {subject.subjectText}
                        </span>
                        <Show when={subject.pairCount != null}>
                          <span class="shrink-0 text-[10px] text-muted-foreground/70">
                            {subject.pairCount}
                          </span>
                        </Show>
                      </button>
                    </li>
                  )
                }}
              </For>
            </ul>

            <Show when={topSubjects.hasNextPage()}>
              <div class="flex justify-center pt-3">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => topSubjects.fetchNextPage()}
                  disabled={topSubjects.isFetchingNextPage()}
                  class="text-xs text-muted-foreground"
                >
                  <Show
                    when={!topSubjects.isFetchingNextPage()}
                    fallback={
                      <>
                        <Loader2 class="h-3 w-3 animate-spin mr-1.5" />
                        Loading…
                      </>
                    }
                  >
                    Load more
                  </Show>
                </Button>
              </div>
            </Show>
          </Show>
        </Show>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Subject Detail — shows all memories for a single subject
// ---------------------------------------------------------------------------

const SubjectDetail: Component<{ subject: ActiveSubjectData }> = (props) => {
  const { user } = useAuth()
  const { viewMemory, isLoading: isMemoryLoading } = useMemoryViewer()
  const topSubjects = useTopSubjects()

  // Inline editing state
  const [editingName, setEditingName] = createSignal(false)
  const [editingDesc, setEditingDesc] = createSignal(false)
  const [nameValue, setNameValue] = createSignal("")
  const [descValue, setDescValue] = createSignal("")
  const [isSaving, setIsSaving] = createSignal(false)

  const startEditName = () => {
    setNameValue(props.subject.name)
    setEditingName(true)
  }

  const startEditDesc = () => {
    setDescValue(props.subject.description ?? "")
    setEditingDesc(true)
  }

  const saveField = async (field: "subjectText" | "description") => {
    const value =
      field === "subjectText" ? nameValue().trim() : descValue().trim()
    if (!value) {
      toast.error(
        field === "subjectText"
          ? "Subject name cannot be empty"
          : "Description cannot be empty"
      )
      return
    }

    setIsSaving(true)
    try {
      const result = await patchSubject({
        subjectId: props.subject.id,
        updates: { [field]: value },
      })
      if (result.err) {
        toast.error(`Failed to update: ${result.err.message}`)
        return
      }
      // Update the active subject data so the UI reflects changes
      const updated = result.ok.subject
      requestSubjectView({
        id: updated.id,
        name: updated.subjectText,
        description: updated.description,
        pairCount: props.subject.pairCount,
      })
      // Update the sidebar list cache immediately
      topSubjects.updateSubjectInCache(updated.id, {
        subjectText: updated.subjectText,
        description: updated.description,
      })
      toast.success("Subject updated")
    } catch (e) {
      toast.error(`Failed to update: ${e}`)
    } finally {
      setIsSaving(false)
      setEditingName(false)
      setEditingDesc(false)
    }
  }

  const memoriesQuery = useQuery<SubjectMemoryItem[]>(() => ({
    queryKey: ["subject-memories", user()?.uid ?? "anon", props.subject.id],
    queryFn: async () => {
      const pairsResult = await getPairIdsBySubjectId(props.subject.id)
      if ("err" in pairsResult) throw pairsResult.err
      const pairIds = pairsResult.ok.pairIds.slice(0, MEMORY_LIMIT)
      if (pairIds.length === 0) return []
      const detailsResult = await getComprehensivePairDetails({
        pairIDs: pairIds,
      })
      if ("err" in detailsResult) throw detailsResult.err
      return Object.entries(detailsResult.ok)
        .map(([pairId, d]) => {
          const headline = getMemoryHeadline(d)
          const description = d.description.trim()
          return {
            pairId,
            headline,
            description: description === headline ? "" : description,
            timestamp: d.timestamp,
            timestampFormatted: d.timestampFormatted,
          }
        })
        .sort(
          (a, b) =>
            new Date(b.timestamp ?? 0).getTime() -
            new Date(a.timestamp ?? 0).getTime()
        )
    },
    enabled: !!user()?.uid && !!props.subject.id,
    staleTime: FIVE_MINUTES_MS,
  }))

  // Guard .data access with .isLoading to prevent Suspense from
  // blocking the entire layout (data-guard-suspense)
  const memories = createMemo((): SubjectMemoryItem[] => {
    if (memoriesQuery.isLoading) return []
    return memoriesQuery.data ?? []
  })

  return (
    <div class="px-6 py-5">
      {/* Editable subject name */}
      <div class="flex items-start gap-2 mb-1 group">
        <Hash class="mt-0.5 h-4 w-4 shrink-0 text-primary/80" />
        <Show
          when={editingName()}
          fallback={
            <div class="flex items-center gap-2 min-w-0">
              <h2 class="font-serif text-xl font-semibold leading-tight text-foreground">
                {props.subject.name}
              </h2>
              <button
                type="button"
                onClick={startEditName}
                class="opacity-0 group-hover:opacity-100 p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-all"
                aria-label="Edit subject name"
              >
                <Pencil class="h-3.5 w-3.5" />
              </button>
            </div>
          }
        >
          <div class="flex items-center gap-1.5 flex-1 min-w-0">
            <input
              type="text"
              value={nameValue()}
              onInput={(e) => setNameValue(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") saveField("subjectText")
                if (e.key === "Escape") setEditingName(false)
              }}
              disabled={isSaving()}
              class={cn(
                "flex-1 min-w-0 rounded-md border border-border bg-background px-2 py-1",
                "font-serif text-xl font-semibold text-foreground",
                "focus:outline-none focus:ring-2 focus:ring-primary/35"
              )}
              ref={(el) => requestAnimationFrame(() => el.focus())}
              aria-label="Subject name"
            />
            <button
              type="button"
              onClick={() => saveField("subjectText")}
              disabled={isSaving()}
              class="p-1 rounded-md text-primary hover:bg-muted transition-colors disabled:opacity-50"
              aria-label="Save name"
            >
              <Check class="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setEditingName(false)}
              disabled={isSaving()}
              class="p-1 rounded-md text-muted-foreground hover:bg-muted transition-colors disabled:opacity-50"
              aria-label="Cancel editing"
            >
              <X class="h-4 w-4" />
            </button>
          </div>
        </Show>
      </div>

      {/* Editable description */}
      <Show
        when={editingDesc()}
        fallback={
          <div class="group mt-2 mb-4">
            <Show
              when={props.subject.description}
              fallback={
                <button
                  type="button"
                  onClick={startEditDesc}
                  class="text-sm italic text-muted-foreground hover:text-foreground transition-colors"
                >
                  Add a description…
                </button>
              }
            >
              <div class="flex items-start gap-2">
                <div class="flex-1 text-sm leading-relaxed text-foreground/80">
                  <MarkdownRenderer>
                    {props.subject.description!}
                  </MarkdownRenderer>
                </div>
                <button
                  type="button"
                  onClick={startEditDesc}
                  class="opacity-0 group-hover:opacity-100 mt-0.5 p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-all shrink-0"
                  aria-label="Edit description"
                >
                  <Pencil class="h-3.5 w-3.5" />
                </button>
              </div>
            </Show>
          </div>
        }
      >
        <div class="mt-2 mb-4">
          <textarea
            value={descValue()}
            onInput={(e) => setDescValue(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey))
                saveField("description")
              if (e.key === "Escape") setEditingDesc(false)
            }}
            disabled={isSaving()}
            rows={3}
            class={cn(
              "w-full rounded-md border border-border bg-background px-3 py-2",
              "text-sm text-foreground resize-y",
              "focus:outline-none focus:ring-2 focus:ring-primary/35"
            )}
            ref={(el) => requestAnimationFrame(() => el.focus())}
            aria-label="Subject description"
          />
          <div class="flex items-center gap-1.5 mt-1.5">
            <Button
              variant="outline"
              size="sm"
              onClick={() => saveField("description")}
              disabled={isSaving()}
              class="text-xs h-7"
            >
              <Show when={isSaving()} fallback="Save">
                <Loader2 class="h-3 w-3 animate-spin mr-1" />
                Saving…
              </Show>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setEditingDesc(false)}
              disabled={isSaving()}
              class="text-xs h-7 text-muted-foreground"
            >
              Cancel
            </Button>
            <span class="text-[10px] text-muted-foreground ml-auto">
              {navigator.platform.includes("Mac") ? "⌘" : "Ctrl"}+Enter to save
            </span>
          </div>
        </div>
      </Show>

      <div class="mb-3 mt-4 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
        Memories
        <Show when={!memoriesQuery.isLoading && memories().length > 0}>
          {" "}
          ({memories().length})
        </Show>
      </div>

      <Show
        when={!memoriesQuery.isLoading}
        fallback={
          <div class="flex items-center gap-2 py-8 text-sm text-muted-foreground">
            <Loader2 class="h-4 w-4 animate-spin" />
            Loading memories…
          </div>
        }
      >
        <Show
          when={memories().length > 0}
          fallback={
            <Show
              when={!memoriesQuery.error}
              fallback={
                <p class="py-8 text-sm text-destructive">
                  Failed to load memories for this subject.
                </p>
              }
            >
              <p class="py-8 text-sm italic text-muted-foreground">
                No memories tagged with this subject yet.
              </p>
            </Show>
          }
        >
          <ul class="space-y-2" role="list">
            <For each={memories()}>
              {(memory) => (
                <li>
                  <button
                    type="button"
                    disabled={isMemoryLoading(memory.pairId)}
                    onClick={() => viewMemory(memory.pairId)}
                    class={cn(
                      "group flex w-full flex-col gap-1 rounded-xl border border-border bg-card p-4",
                      "text-left transition-all paper-2 hover:paper-3 hover:border-primary/20 hover:bg-muted/50",
                      "disabled:cursor-wait disabled:opacity-60"
                    )}
                    aria-label={`View memory: ${memory.headline}`}
                  >
                    <div class="flex items-start gap-2">
                      <Show
                        when={isMemoryLoading(memory.pairId)}
                        fallback={
                          <MessageSquare class="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary/70 group-hover:text-primary" />
                        }
                      >
                        <Loader2 class="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-primary" />
                      </Show>
                      <span class="line-clamp-2 text-sm font-medium text-foreground">
                        {memory.headline}
                      </span>
                    </div>
                    <Show when={memory.description}>
                      <div class="line-clamp-2 pl-5.5 text-xs text-muted-foreground">
                        <MarkdownRenderer>
                          {memory.description}
                        </MarkdownRenderer>
                      </div>
                    </Show>
                    <Show when={memory.timestampFormatted}>
                      <span class="pl-5.5 text-[10px] text-muted-foreground/80">
                        {memory.timestampFormatted}
                      </span>
                    </Show>
                  </button>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </Show>
    </div>
  )
}

import { queryData } from "@/lib/queryData"
import {
  type Component,
  createMemo,
  createSignal,
  For,
  Match,
  onCleanup,
  Show,
  Switch,
} from "solid-js"
import { useQuery } from "@tanstack/solid-query"
import {
  ArrowLeft,
  Check,
  FileText,
  Hash,
  Loader2,
  MessageSquare,
  Pencil,
  Search,
  X,
} from "lucide-solid"
import { toast } from "@/lib/toast"
import { Button } from "@/components/ui/button"
import ErrorState from "@/components/ui/ErrorState"
import MarkdownRenderer from "@/components/MarkdownRenderer"
import { V2Icon } from "@/components/v2/V2Brand"
import { patchSubject } from "@/api/kg"
import {
  fetchSubjectWithMemories,
  type SubjectFilePreview,
} from "@/api/getSubjectWithMemories"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useSelectedKgWritable } from "@/hooks/useAccessibleKnowledgeGraphs"
import { useAtlasStatus } from "@/hooks/useAtlasStatus"
import { useAuth } from "@/hooks/useAuth"
import { useArtifactViewer } from "@/hooks/useArtifactViewer"
import { useMemoryViewer } from "@/hooks/useMemoryViewer"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { useTopSubjects } from "@/hooks/useTopSubjects"
import {
  type ActiveSubjectData,
  activeSubjectData,
  requestSubjectView,
  setActiveSubject,
  setSubjectsFilter,
  subjectsFilter,
} from "@/hooks/useHomeScreen"
import { Subject } from "@/types/common"
import { msg, T, useT, Var } from "@/i18n"
import { cn } from "@/lib/utils"
import { V2_DESKTOP_MEDIA_QUERY } from "@/lib/v2Shell"
import type { JSX } from "@solidjs/web"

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

/**
 * One v5 subject read carries both halves of a subject's provenance. They ride
 * in a single query because they come from a single request — splitting them
 * into two queries would double the round-trips and let the two halves render
 * out of sync.
 */
interface SubjectViewData {
  memories: SubjectMemoryItem[]
  files: SubjectFilePreview[]
}

export const SubjectRows: Component<{
  subjects: Subject[]
  selectedId?: string
  onSelect: (subject: ActiveSubjectData) => void
}> = (props) => {
  const t = useT()
  const keys = createMemo(() => props.subjects.map((subject) => subject.id))
  const subjectsByKey = createMemo(
    () => new Map(props.subjects.map((subject) => [subject.id, subject]))
  )

  return (
    <ul class="space-y-1" role="list">
      <For each={keys()}>
        {(subjectId) => {
          const subject = () => subjectsByKey().get(subjectId)!
          const isSelected = () => props.selectedId === subjectId
          return (
            <li>
              <button
                type="button"
                onClick={() =>
                  props.onSelect({
                    id: subject().id,
                    name: subject().subjectText,
                    description: subject().description,
                    pairCount: subject().pairCount,
                  })
                }
                class={cn(
                  "group flex w-full items-center gap-2.5 rounded-lg px-3 py-2",
                  "text-left text-sm transition-all",
                  isSelected()
                    ? "bg-muted text-foreground ring-1 ring-primary/50"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground"
                )}
                aria-current={isSelected() ? "page" : undefined}
                aria-label={t(msg("View subject: {{name}}"), {
                  name: subject().subjectText,
                })}
              >
                <Hash class="h-3.5 w-3.5 shrink-0 text-primary/70" />
                <span class="flex-1 min-w-0 truncate">
                  {subject().subjectText}
                </span>
                <Show when={subject().pending}>
                  <span
                    class="flex shrink-0 items-center gap-1 rounded-full bg-amber-500/10 px-1.5 py-0.5 text-[9px] font-medium text-amber-600 dark:text-amber-400"
                    title={t(
                      msg(
                        "Waiting to connect into your atlas — finishes on your next message"
                      )
                    )}
                  >
                    <span class="h-1 w-1 animate-pulse rounded-full bg-amber-500" />
                    <T>Ingesting</T>
                  </span>
                </Show>
                <Show when={subject().pairCount != null}>
                  <span class="shrink-0 text-[10px] text-muted-foreground/70">
                    {subject().pairCount}
                  </span>
                </Show>
              </button>
            </li>
          )
        }}
      </For>
    </ul>
  )
}

function truncate(text: string, max = HEADLINE_MAX_LEN): string {
  const trimmed = text.trim()
  return trimmed.length > max ? trimmed.slice(0, max) + "…" : trimmed
}

function formatTimestamp(iso: string): string {
  if (!iso) return ""
  const d = new Date(iso)
  return isNaN(d.getTime()) ? "" : d.toLocaleString()
}

// Build the headline from the carved v5 fields (title, else preview, else
// description).
function getMemoryHeadline(detail: {
  title: string
  description: string
  preview: string
}): string {
  const title = detail.title.trim()
  if (title && title !== TITLE_FALLBACK) return title
  if (detail.preview.trim()) return truncate(detail.preview)
  if (detail.description.trim()) return truncate(detail.description)
  return "Untitled memory"
}

/**
 * Subject browser body: sidebar list + detail viewer on desktop, single panel
 * on mobile. Rendered inside the Memories surface's "Subjects" subtab. Pass
 * `onBack` to show a back-to-list control when a subject is selected on either
 * V2 layout (the embedded subtab has no full-page header).
 */
export const SubjectBrowser: Component<{
  desktopFallback?: () => JSX.Element
  directoryOutsideDesktop?: boolean
  listChrome?: JSX.Element
  onBack?: () => void
  v2?: boolean
}> = (props) => {
  const subject = activeSubjectData
  const isV2Desktop = useMediaQuery(V2_DESKTOP_MEDIA_QUERY)
  const hasSelectedSubject = createMemo(() => {
    const s = subject()
    return s != null && s.id !== ""
  })

  return (
    <Show
      when={props.v2}
      fallback={
        <div class="h-full min-h-0">
          {/* Desktop: sidebar + viewer */}
          <div class="hidden h-full md:flex">
            <div class="w-72 shrink-0 border-r border-border overflow-y-auto">
              <SubjectList />
            </div>
            <div class="native-bottom-reachability-scroll flex-1 min-w-0 overflow-y-auto">
              <Show
                when={hasSelectedSubject()}
                fallback={
                  <div class="flex h-full items-center justify-center text-sm text-muted-foreground">
                    <T>Select a subject to view its memories</T>
                  </div>
                }
              >
                <SubjectDetail subject={subject()!} />
              </Show>
            </div>
          </div>

          {/* Mobile: single panel */}
          <div class="native-bottom-reachability-scroll h-full overflow-y-auto md:hidden">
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
      }
    >
      <Show
        when={isV2Desktop()}
        fallback={
          <div class="v2-subject-browser is-mobile">
            <Show
              when={hasSelectedSubject()}
              fallback={<SubjectList chrome={props.listChrome} v2 />}
            >
              <Show when={props.onBack}>
                <button
                  type="button"
                  onClick={props.onBack}
                  class="v2-memory-detail-back"
                >
                  <V2Icon name="back" />
                  <T>All memories</T>
                </button>
              </Show>
              <SubjectDetail subject={subject()!} v2 />
            </Show>
          </div>
        }
      >
        <div class="v2-subject-browser is-desktop">
          <Show when={!props.directoryOutsideDesktop}>
            <aside class="v2-subject-inline-directory">
              <SubjectList sidebar v2 />
            </aside>
          </Show>
          <div class="v2-subject-detail-pane">
            <Show when={hasSelectedSubject() && props.onBack}>
              <button
                type="button"
                onClick={props.onBack}
                class="v2-memory-detail-back"
              >
                <V2Icon name="back" />
                <T>All memories</T>
              </button>
            </Show>
            <Show
              when={hasSelectedSubject()}
              fallback={
                props.desktopFallback?.() ?? (
                  <section
                    class="v2-desktop-owner-empty"
                    aria-label="Memories workspace"
                  >
                    <span aria-hidden="true">
                      <V2Icon name="graph" />
                    </span>
                    <h2>Select a memory</h2>
                    <p>
                      Your subjects stay in the sidebar. Their memories open
                      here for focused review.
                    </p>
                  </section>
                )
              }
            >
              <SubjectDetail subject={subject()!} v2 />
            </Show>
          </div>
        </div>
      </Show>
    </Show>
  )
}

// ---------------------------------------------------------------------------
// Subject List — shared between desktop sidebar and mobile view
// ---------------------------------------------------------------------------

export const V2SubjectDirectory: Component<{ fileTray?: boolean }> = (
  props
) => <SubjectList fileTray={props.fileTray} sidebar={!props.fileTray} v2 />

const SubjectList: Component<{
  chrome?: JSX.Element
  fileTray?: boolean
  sidebar?: boolean
  v2?: boolean
}> = (props) => {
  const t = useT()
  const topSubjects = useTopSubjects()
  const atlas = useAtlasStatus()
  const [filterText, setFilterText] = createSignal("")
  const selected = activeSubjectData

  // The authoritative pending set comes from the atlas status endpoint (newest
  // first, capped), since a freshly-created subject has a low pair count and may
  // not be on a loaded page of the top-subjects list. Where the subject IS
  // already loaded we reuse its richer object (description, pairCount); otherwise
  // we synthesize a minimal row from the status payload.
  const ingestingSubjects = createMemo<Subject[]>(() => {
    const pending = atlas.status()?.pendingSubjects ?? []
    const loadedById = new Map(topSubjects.subjects().map((s) => [s.id, s]))
    return pending.map(
      (p): Subject => ({
        ...(loadedById.get(p.id) ?? { id: p.id, subjectText: p.title }),
        pending: true,
      })
    )
  })

  const isIngesting = () => subjectsFilter() === "ingesting"

  const baseSubjects = createMemo(() =>
    isIngesting() ? ingestingSubjects() : topSubjects.subjects()
  )

  const filteredSubjects = createMemo(() => {
    const term = filterText().trim().toLowerCase()
    const base = baseSubjects()
    if (!term) return base
    return base.filter((s) => s.subjectText.toLowerCase().includes(term))
  })
  // Same durable-id keying SubjectRows uses, for the V2 list below.
  const v2SubjectKeys = createMemo(() =>
    filteredSubjects().map((subject) => subject.id)
  )
  const v2SubjectsByKey = createMemo(
    () => new Map(filteredSubjects().map((subject) => [subject.id, subject]))
  )

  // In "all" mode the initial top-subjects fetch gates the loader; in
  // "ingesting" mode the (fast) status poll does. Use isPending (not
  // isLoading) so an idle-pending query under PersistQueryClientProvider
  // (persist-cache rehydrate / re-key) shows the loader instead of flashing
  // the empty state.
  const isListLoading = () =>
    isIngesting() ? atlas.isLoading() : topSubjects.isPending()

  // Error gated on "nothing to show" so a failed background refetch
  // (staleTime: 0 + refetchOnMount: "always") never blows away an
  // already-rendered list.
  const listError = () =>
    !isIngesting() && topSubjects.subjects().length === 0
      ? topSubjects.error()
      : null

  return (
    <div
      class={cn(
        "flex h-full flex-col",
        props.v2 && "v2-memory-directory",
        props.fileTray && "is-file-tray",
        props.sidebar && "is-sidebar"
      )}
    >
      {/* Search filter + view toggle */}
      <Show
        when={props.v2}
        fallback={
          <div class="shrink-0 space-y-2 p-3">
            <div class="relative">
              <Search class="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <input
                type="text"
                placeholder={t(msg("Filter subjects..."))}
                value={filterText()}
                onInput={(e) => setFilterText(e.currentTarget.value)}
                class={cn(
                  "w-full rounded-lg border border-border bg-background py-1.5 pl-8 pr-3 text-sm",
                  "placeholder:text-muted-foreground/60 focus:outline-none focus:ring-2 focus:ring-primary/35"
                )}
                aria-label={t(msg("Filter subjects"))}
              />
            </div>
            <div
              role="group"
              aria-label={t(msg("Filter subjects by ingestion state"))}
              class="flex items-center gap-1 rounded-lg bg-muted/60 p-1 text-xs"
            >
              <button
                type="button"
                aria-pressed={!isIngesting() ? "true" : "false"}
                onClick={() => setSubjectsFilter("all")}
                class={cn(
                  "flex-1 rounded-md px-2 py-1 font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-primary/35",
                  !isIngesting()
                    ? "bg-background text-foreground shadow-sm ring-1 ring-border/70"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <T>All</T>
              </button>
              <button
                type="button"
                aria-pressed={isIngesting() ? "true" : "false"}
                onClick={() => setSubjectsFilter("ingesting")}
                class={cn(
                  "flex flex-1 items-center justify-center gap-1.5 rounded-md px-2 py-1 font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-primary/35",
                  isIngesting()
                    ? "bg-background text-amber-600 shadow-sm ring-1 ring-border/70 dark:text-amber-400"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <Show when={atlas.pendingCount() > 0}>
                  <span
                    class="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-500"
                    aria-hidden="true"
                  />
                </Show>
                <T>Ingesting</T>
                <Show when={atlas.pendingCount() > 0}>
                  <span class="tabular-nums">({atlas.pendingCount()})</span>
                </Show>
              </button>
            </div>
          </div>
        }
      >
        <Show when={props.chrome}>
          <div class="v2-memory-directory-controls">{props.chrome}</div>
        </Show>
      </Show>

      <div
        class={cn(
          "native-bottom-reachability-scroll flex-1 min-h-0 overflow-y-auto px-3 pb-3",
          props.v2 && "v2-memory-directory-scroll"
        )}
      >
        <Switch>
          <Match when={listError()}>
            {(errMsg) => (
              <ErrorState
                title={t(msg("Couldn't load subjects"))}
                message={errMsg()}
                onRetry={() => topSubjects.refetch()}
                class="py-6"
              />
            )}
          </Match>
          <Match when={isListLoading()}>
            <Show
              when={props.v2}
              fallback={
                <div class="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
                  <Loader2 class="h-4 w-4 animate-spin" />
                  <T>Loading…</T>
                </div>
              }
            >
              <div class="v2-directory-state" role="status">
                <T>Loading memories…</T>
              </div>
            </Show>
          </Match>
          <Match when={filteredSubjects().length === 0}>
            <div
              class={cn(
                "py-12 text-center text-sm text-muted-foreground",
                props.v2 && "v2-directory-state"
              )}
            >
              {filterText().trim()
                ? t(msg("No subjects match your filter"))
                : isIngesting()
                  ? props.v2
                    ? t(
                        msg(
                          "Nothing is ingesting. New subjects connect after your next message."
                        )
                      )
                    : t(
                        msg(
                          "Nothing is ingesting right now — new subjects connect into your atlas after your next message."
                        )
                      )
                  : t(
                      msg(
                        "No subjects yet. Start chatting to build your knowledge graph."
                      )
                    )}
            </div>
          </Match>
          <Match when={true}>
            <Show
              when={props.v2}
              fallback={
                <>
                  <SubjectRows
                    subjects={filteredSubjects()}
                    selectedId={selected()?.id}
                    onSelect={setActiveSubject}
                  />

                  <Show when={!isIngesting() && topSubjects.hasNextPage()}>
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
                              <T>Loading…</T>
                            </>
                          }
                        >
                          <T>Load more</T>
                        </Show>
                      </Button>
                    </div>
                  </Show>
                </>
              }
            >
              <ul
                class={cn(
                  "v2-file-list v2-memory-subject-list",
                  props.sidebar && "is-sidebar"
                )}
                role="list"
              >
                {/* Keyed by durable subject id so a refetch reconciles rows in
                    place instead of remounting them (#2623). */}
                <For each={v2SubjectKeys()}>
                  {(subjectId) => {
                    const subject = () => v2SubjectsByKey().get(subjectId)!
                    const isSelected = () => selected()?.id === subjectId
                    const detail = () => {
                      const count = subject().pairCount
                      const countLabel =
                        count == null
                          ? "Memory subject"
                          : `${count} ${count === 1 ? "memory" : "memories"}`
                      if (subject().pending) {
                        return `Ingesting · ${countLabel}`
                      }
                      const description = subject().description?.trim()
                      return description
                        ? `${countLabel} · ${description}`
                        : countLabel
                    }

                    return (
                      <li>
                        <button
                          type="button"
                          class={[
                            cn(
                              "v2-file-row v2-memory-subject-row",
                              props.sidebar && "is-sidebar"
                            ),
                            {
                              "is-selected": isSelected(),
                              "is-pending": !!subject().pending,
                            },
                          ]}
                          onClick={() => {
                            const target = {
                              id: subject().id,
                              name: subject().subjectText,
                              description: subject().description,
                              pairCount: subject().pairCount,
                            }
                            if (props.fileTray && !subject().pending)
                              requestSubjectView(target)
                            else setActiveSubject(target)
                          }}
                          aria-current={isSelected() ? "page" : undefined}
                          aria-label={`View memory subject: ${subject().subjectText}`}
                        >
                          <span class="v2-subject-kind">
                            <V2Icon name="subject" size={32} />
                          </span>
                          <span class="v2-person-copy">
                            <strong>{subject().subjectText}</strong>
                            <small>{detail()}</small>
                          </span>
                          <V2Icon name="forward" />
                        </button>
                      </li>
                    )
                  }}
                </For>
              </ul>

              <Show when={!isIngesting() && topSubjects.hasNextPage()}>
                <button
                  type="button"
                  class="v2-memory-load-more"
                  onClick={() => topSubjects.fetchNextPage()}
                  disabled={topSubjects.isFetchingNextPage()}
                >
                  {topSubjects.isFetchingNextPage()
                    ? t(msg("Loading more…"))
                    : t(msg("Load more"))}
                </button>
              </Show>
            </Show>
          </Match>
        </Switch>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Subject Detail — shows all memories for a single subject
// ---------------------------------------------------------------------------

const SubjectDetail: Component<{
  subject: ActiveSubjectData
  v2?: boolean
}> = (props) => {
  const t = useT()
  const { user } = useAuth()
  const { viewMemory, isLoading: isMemoryLoading } = useMemoryViewer()
  const { viewArtifact } = useArtifactViewer()
  const topSubjects = useTopSubjects()
  // A subscribed graph is read-only — hide the edit affordances (the backend
  // also rejects edits to a graph the caller doesn't own).
  const writable = useSelectedKgWritable()
  const activeKgID = useActiveGraphKgID()

  let focusFrame: number | undefined
  const focusEditor = (element: HTMLElement): void => {
    if (focusFrame !== undefined) cancelAnimationFrame(focusFrame)
    focusFrame = requestAnimationFrame(() => {
      focusFrame = undefined
      if (element.isConnected) element.focus()
    })
  }
  onCleanup(() => {
    if (focusFrame !== undefined) cancelAnimationFrame(focusFrame)
  })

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
          ? t(msg("Subject name cannot be empty"))
          : t(msg("Description cannot be empty"))
      )
      return
    }

    setIsSaving(true)
    try {
      const result = await patchSubject({
        subjectId: props.subject.id,
        updates: { [field]: value },
        kg: activeKgID(),
      })
      if (result.err) {
        toast.error(
          t(msg("Failed to update: {{error}}"), { error: result.err.message })
        )
        return
      }
      // Update the active subject data so the UI reflects changes
      const updated = result.ok.subject
      setActiveSubject({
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
      toast.success(t(msg("Subject updated")))
    } catch (e) {
      toast.error(t(msg("Failed to update: {{error}}"), { error: String(e) }))
    } finally {
      setIsSaving(false)
      setEditingName(false)
      setEditingDesc(false)
    }
  }

  // KG-aware single-subject read: one v5 call returns the subject's memories with
  // firestore_pair_ids that open without a 404 in subscribed/ACL graphs (replaces
  // the deprecated v4 getPairIdsBySubjectId + getComprehensivePairDetails chain).
  // Keyed by the concrete kg_id (matching the ?graph viewMemory uses).
  const memoriesQuery = useQuery<SubjectViewData>(() => ({
    queryKey: [
      "subject-memories",
      user()?.uid ?? "anon",
      activeKgID(),
      props.subject.id,
    ],
    queryFn: async () => {
      const kg = activeKgID()
      if (kg === undefined) return { memories: [], files: [] }
      const res = await fetchSubjectWithMemories(props.subject.id, kg)
      return {
        memories: res.memories.slice(0, MEMORY_LIMIT).map((m) => {
          const headline = getMemoryHeadline(m)
          const description = m.description.trim()
          return {
            pairId: m.pairId,
            headline,
            description: description === headline ? "" : description,
            timestamp: m.timestamp || null,
            timestampFormatted: formatTimestamp(m.timestamp),
          }
        }),
        files: res.files,
      }
    },
    enabled: activeKgID() !== undefined && !!user()?.uid && !!props.subject.id,
    staleTime: FIVE_MINUTES_MS,
  }))

  // Guard .data access with isPending to prevent Suspense from
  // blocking the entire layout (data-guard-suspense)
  const memories = createMemo((): SubjectMemoryItem[] => {
    if (memoriesQuery.isPending) return []
    return queryData(memoriesQuery)?.memories ?? []
  })

  // Files that produced this subject. A subject extracted only from a document
  // has no memory pairs, so this is the only thing that explains where it came
  // from — without it the viewer just says "no memories" and looks broken.
  const files = createMemo((): SubjectFilePreview[] => {
    if (memoriesQuery.isPending) return []
    return queryData(memoriesQuery)?.files ?? []
  })
  const memoryKeys = createMemo(() => memories().map((memory) => memory.pairId))
  const memoriesByKey = createMemo(
    () => new Map(memories().map((memory) => [memory.pairId, memory]))
  )
  const fileKey = (file: SubjectFilePreview) =>
    `${file.agentId || "main"}:${file.artifactId}`
  const fileKeys = createMemo(() => files().map(fileKey))
  const filesByKey = createMemo(
    () => new Map(files().map((file) => [fileKey(file), file]))
  )

  return (
    <div class={cn("px-6 py-5", props.v2 && "v2-memory-detail")}>
      {/* Editable subject name */}
      <div class="flex items-start gap-2 mb-1 group">
        <Show
          when={props.v2}
          fallback={<Hash class="mt-0.5 h-4 w-4 shrink-0 text-primary/80" />}
        >
          <V2Icon name="bookmark" />
        </Show>
        <Show
          when={editingName()}
          fallback={
            <div class="flex items-center gap-2 min-w-0">
              <h2
                class={cn(
                  "text-xl font-semibold leading-tight text-foreground",
                  !props.v2 && "font-serif"
                )}
              >
                {props.subject.name}
              </h2>
              <Show when={writable()}>
                <button
                  type="button"
                  onClick={startEditName}
                  class="opacity-0 group-hover:opacity-100 p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-all"
                  aria-label={t(msg("Edit subject name"))}
                >
                  <Pencil class="h-3.5 w-3.5" />
                </button>
              </Show>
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
                "text-xl font-semibold text-foreground",
                !props.v2 && "font-serif",
                "focus:outline-none focus:ring-2 focus:ring-primary/35"
              )}
              ref={focusEditor}
              aria-label={t(msg("Subject name"))}
            />
            <button
              type="button"
              onClick={() => saveField("subjectText")}
              disabled={isSaving()}
              class="p-1 rounded-md text-primary hover:bg-muted transition-colors disabled:opacity-50"
              aria-label={t(msg("Save name"))}
            >
              <Check class="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setEditingName(false)}
              disabled={isSaving()}
              class="p-1 rounded-md text-muted-foreground hover:bg-muted transition-colors disabled:opacity-50"
              aria-label={t(msg("Cancel editing"))}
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
                <Show when={writable()}>
                  <button
                    type="button"
                    onClick={startEditDesc}
                    class="text-sm italic text-muted-foreground hover:text-foreground transition-colors"
                  >
                    <T>Add a description…</T>
                  </button>
                </Show>
              }
            >
              <div class="flex items-start gap-2">
                <div class="flex-1 text-sm leading-relaxed text-foreground/80">
                  <MarkdownRenderer>
                    {props.subject.description!}
                  </MarkdownRenderer>
                </div>
                <Show when={writable()}>
                  <button
                    type="button"
                    onClick={startEditDesc}
                    class="opacity-0 group-hover:opacity-100 mt-0.5 p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-all shrink-0"
                    aria-label={t(msg("Edit description"))}
                  >
                    <Pencil class="h-3.5 w-3.5" />
                  </button>
                </Show>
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
            ref={focusEditor}
            aria-label={t(msg("Subject description"))}
          />
          <div class="flex items-center gap-1.5 mt-1.5">
            <Button
              variant="outline"
              size="sm"
              onClick={() => saveField("description")}
              disabled={isSaving()}
              class="text-xs h-7"
            >
              <Show when={isSaving()} fallback={<T>Save</T>}>
                <Loader2 class="h-3 w-3 animate-spin mr-1" />
                <T>Saving…</T>
              </Show>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setEditingDesc(false)}
              disabled={isSaving()}
              class="text-xs h-7 text-muted-foreground"
            >
              <T>Cancel</T>
            </Button>
            <span class="text-[10px] text-muted-foreground ml-auto">
              <T>
                <Var>{navigator.platform.includes("Mac") ? "⌘" : "Ctrl"}</Var>
                +Enter to save
              </T>
            </span>
          </div>
        </div>
      </Show>

      <div class="mb-3 mt-4 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
        <T>Memories</T>
        <Show when={!memoriesQuery.isPending && memories().length > 0}>
          {" "}
          ({memories().length})
        </Show>
      </div>

      <Show
        when={!memoriesQuery.isPending}
        fallback={
          <div class="flex items-center gap-2 py-8 text-sm text-muted-foreground">
            <Loader2 class="h-4 w-4 animate-spin" />
            <T>Loading memories…</T>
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
                  <T>Failed to load memories for this subject.</T>
                </p>
              }
            >
              <p class="py-8 text-sm italic text-muted-foreground">
                <Show
                  when={files().length === 0}
                  fallback={
                    <T>
                      No conversations tagged with this subject — it came from
                      your files.
                    </T>
                  }
                >
                  <T>No memories tagged with this subject yet.</T>
                </Show>
              </p>
            </Show>
          }
        >
          <ul class="space-y-2" role="list">
            <For each={memoryKeys()}>
              {(pairId) => {
                const memory = () => memoriesByKey().get(pairId)!
                return (
                  <li>
                    <button
                      type="button"
                      disabled={isMemoryLoading(memory().pairId)}
                      onClick={() => viewMemory(memory().pairId)}
                      class={cn(
                        "group flex w-full flex-col gap-1 rounded-lg border border-border bg-card/30 px-4 py-3",
                        "text-left transition-all hover:border-primary/30 hover:bg-muted",
                        "disabled:cursor-wait disabled:opacity-60",
                        props.v2 && "v2-memory-detail-row"
                      )}
                      aria-label={t(msg("View memory: {{headline}}"), {
                        headline: memory().headline,
                      })}
                    >
                      <div class="flex items-start gap-2">
                        <Show
                          when={isMemoryLoading(memory().pairId)}
                          fallback={
                            <Show
                              when={props.v2}
                              fallback={
                                <MessageSquare class="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary/70 group-hover:text-primary" />
                              }
                            >
                              <V2Icon name="chat" />
                            </Show>
                          }
                        >
                          <Loader2 class="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-primary" />
                        </Show>
                        <span class="line-clamp-2 text-sm font-medium text-foreground">
                          {memory().headline}
                        </span>
                      </div>
                      <Show when={memory().description}>
                        <div class="line-clamp-2 pl-5.5 text-xs text-muted-foreground">
                          <MarkdownRenderer>
                            {memory().description}
                          </MarkdownRenderer>
                        </div>
                      </Show>
                      <Show when={memory().timestampFormatted}>
                        <span class="pl-5.5 text-[10px] text-muted-foreground/80">
                          {memory().timestampFormatted}
                        </span>
                      </Show>
                    </button>
                  </li>
                )
              }}
            </For>
          </ul>
        </Show>
      </Show>

      {/* Files that produced this subject. Rendered as its own section rather
          than mixed into Memories: a file and a conversation are different
          kinds of evidence, and a subject can have only one of them. */}
      <Show when={files().length > 0}>
        <div class="mb-3 mt-6 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
          Files ({files().length})
        </div>
        <ul class="space-y-2" role="list">
          <For each={fileKeys()}>
            {(key) => {
              const file = () => filesByKey().get(key)!
              return (
                <li>
                  <button
                    type="button"
                    onClick={() =>
                      viewArtifact(file().artifactId, file().agentId)
                    }
                    class={cn(
                      "group flex w-full flex-col gap-1 rounded-lg border border-border bg-card/30 px-4 py-3",
                      "text-left transition-all hover:border-primary/30 hover:bg-muted"
                    )}
                    aria-label={`Open file: ${file().title || file().path}`}
                  >
                    <div class="flex items-start gap-2">
                      <FileText class="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary/70 group-hover:text-primary" />
                      <span class="line-clamp-2 text-sm font-medium text-foreground">
                        {file().title || file().path}
                      </span>
                    </div>
                    <Show when={file().title && file().path !== file().title}>
                      <span class="line-clamp-1 pl-5.5 font-mono text-[10px] text-muted-foreground">
                        {file().path}
                      </span>
                    </Show>
                  </button>
                </li>
              )
            }}
          </For>
        </ul>
      </Show>
    </div>
  )
}

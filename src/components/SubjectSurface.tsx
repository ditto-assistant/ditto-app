import { queryData } from "@/lib/queryData"
import { isFocusDropped } from "@/lib/restoreFocusIfDropped"
import {
  type Component,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  Match,
  onCleanup,
  Show,
  Switch,
  untrack,
} from "solid-js"
import { useQuery } from "@tanstack/solid-query"
import { Check, FileText, Loader2, Pencil, X } from "lucide-solid"
import { toast } from "@/lib/toast"
import { Button } from "@/components/ui/button"
import ErrorState from "@/components/ui/ErrorState"
import MarkdownRenderer from "@/components/MarkdownRenderer"
import { BrandIcon } from "@/components/shell/Brand"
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
import { notifyError } from "@/lib/errors"
import {
  type ActiveSubjectData,
  activeSubjectData,
  requestSubjectView,
  setActiveSubject,
  setSubjectsFilter,
  subjectsFilter,
} from "@/hooks/useHomeScreen"
import { Subject } from "@/types/common"
import { useSubjectPrivacy } from "@/hooks/useSubjectPrivacy"
import { SubjectPrivacyControl } from "@/components/subjects/SubjectPrivacyControl"
import { SubjectUnlockDialog } from "@/components/subjects/SubjectUnlockDialog"
import { Switch as Toggle } from "@/components/ui/switch"
import { Lock } from "@/components/shell/AppIcons"
import {
  setShowHiddenSubjects,
  showHiddenSubjects,
  subjectsUnlocked,
} from "@/lib/subjectUnlock"
import { getErrorStatus } from "@/types/errors"
import { msg, T, useT, Var } from "@/i18n"
import { cn } from "@/lib/utils"
import { DESKTOP_MEDIA_QUERY } from "@/lib/shell"
import { displaySubjectDescription } from "@/lib/subjectDescription"
import type { JSX } from "@solidjs/web"

const FIVE_MINUTES_MS = 5 * 60 * 1000
const MEMORY_LIMIT = 25
const HEADLINE_MAX_LEN = 100
// Past this a subject description is clamped to a few lines with Show more.
const LONG_DESCRIPTION_CHARS = 600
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

// Opening a subject from the Library tray swaps the tray out for the Memories
// subject browser, which mounts a beat later behind a Loading boundary and can
// remount again when its queries settle (the first focused row is replaced, so
// focus falls to <body> once more). For a short window, keep handing keyboard
// focus to the opened subject's row in the list (or, on the single-panel mobile
// layout, to the subject heading) whenever focus has been dropped (QA-35).
// The request ends early once the person presses a key or a pointer, opens a
// different subject, or the window runs out.
const SUBJECT_FOCUS_WINDOW_MS = 5000
let pendingSubjectFocus: {
  id: string
  expiresAt: number
  frame: number | undefined
  opened: boolean
} | null = null

function subjectFocusTarget(id: string): HTMLElement | null {
  const escaped = CSS.escape(id)
  return (
    document.querySelector<HTMLElement>(
      `.subject-browser .memory-subject-row[data-subject-id="${escaped}"]`
    ) ??
    document.querySelector<HTMLElement>(
      `.subject-browser.is-mobile [data-subject-heading="${escaped}"]`
    )
  )
}

function endSubjectFocus(): void {
  const pending = pendingSubjectFocus
  if (!pending) return
  pendingSubjectFocus = null
  if (pending.frame !== undefined) cancelAnimationFrame(pending.frame)
  document.removeEventListener("keydown", endSubjectFocus, true)
  document.removeEventListener("pointerdown", endSubjectFocus, true)
}

function watchSubjectFocus(): void {
  const pending = pendingSubjectFocus
  if (!pending) return
  pending.frame = undefined
  // The open can wait on a surface-leave guard, so the subject may not be
  // active yet. Once it has been, a different active subject ends the request.
  const activeId = untrack(activeSubjectData)?.id
  if (activeId === pending.id) pending.opened = true
  if (
    Date.now() > pending.expiresAt ||
    (pending.opened && activeId !== pending.id)
  ) {
    endSubjectFocus()
    return
  }
  if (
    isFocusDropped((active) =>
      Boolean(active.closest(".memory-directory.is-file-tray"))
    )
  ) {
    const target = subjectFocusTarget(pending.id)
    if (target) target.focus()
  }
  pending.frame = requestAnimationFrame(watchSubjectFocus)
}

function openSubjectFromTray(subject: ActiveSubjectData): void {
  endSubjectFocus()
  pendingSubjectFocus = {
    id: subject.id,
    expiresAt: Date.now() + SUBJECT_FOCUS_WINDOW_MS,
    frame: undefined,
    opened: false,
  }
  document.addEventListener("keydown", endSubjectFocus, true)
  document.addEventListener("pointerdown", endSubjectFocus, true)
  requestSubjectView(subject)
  pendingSubjectFocus.frame = requestAnimationFrame(watchSubjectFocus)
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
}> = (props) => {
  const subject = activeSubjectData
  const isDesktop = useMediaQuery(DESKTOP_MEDIA_QUERY)
  const hasSelectedSubject = createMemo(() => {
    const s = subject()
    return s != null && s.id !== ""
  })

  return (
    <Show
      when={isDesktop()}
      fallback={
        <div class="subject-browser is-mobile">
          <Show
            when={hasSelectedSubject()}
            fallback={<SubjectList chrome={props.listChrome} />}
          >
            <Show when={props.onBack}>
              <button
                type="button"
                onClick={props.onBack}
                class="memory-detail-back"
              >
                <BrandIcon name="back" />
                <T>All memories</T>
              </button>
            </Show>
            <SubjectDetail subject={subject()!} />
          </Show>
        </div>
      }
    >
      <div class="subject-browser is-desktop">
        <Show when={!props.directoryOutsideDesktop}>
          <aside class="subject-inline-directory">
            <SubjectList sidebar />
          </aside>
        </Show>
        <div class="subject-detail-pane">
          <Show when={hasSelectedSubject() && props.onBack}>
            <button
              type="button"
              onClick={props.onBack}
              class="memory-detail-back"
            >
              <BrandIcon name="back" />
              <T>All memories</T>
            </button>
          </Show>
          <Show
            when={hasSelectedSubject()}
            fallback={
              props.desktopFallback?.() ?? (
                <section
                  class="desktop-owner-empty"
                  aria-label="Memories workspace"
                >
                  <span aria-hidden="true">
                    <BrandIcon name="graph" />
                  </span>
                  <h2>Select a memory</h2>
                  <p>
                    Your subjects stay in the sidebar. Their memories open here
                    for focused review.
                  </p>
                </section>
              )
            }
          >
            <SubjectDetail subject={subject()!} />
          </Show>
        </div>
      </div>
    </Show>
  )
}

// ---------------------------------------------------------------------------
// Subject List — shared between desktop sidebar and mobile view
// ---------------------------------------------------------------------------

export const SubjectDirectory: Component<{ fileTray?: boolean }> = (props) => (
  <SubjectList fileTray={props.fileTray} sidebar={!props.fileTray} />
)

/**
 * Memories-list controls for hidden and locked subjects: show hidden ones,
 * and unlock / lock locked ones. Renders nothing until the person has marked
 * a subject, so the list looks exactly as before for everyone else.
 */
const SubjectPrivacyBar: Component = () => {
  const t = useT()
  const privacy = useSubjectPrivacy()
  const [unlockOpen, setUnlockOpen] = createSignal(false)
  return (
    <Show when={privacy.hiddenCount() > 0 || privacy.lockedCount() > 0}>
      <div
        class="flex shrink-0 flex-wrap items-center justify-between gap-2 px-3 pt-2 text-xs text-muted-foreground"
        data-testid="subject-privacy-bar"
      >
        <Show when={privacy.hiddenCount() > 0} fallback={<span />}>
          <label class="inline-flex min-h-11 items-center gap-2">
            <Toggle
              checked={showHiddenSubjects()}
              onChange={setShowHiddenSubjects}
              aria-label={t(msg("Show hidden subjects"))}
            />
            <span>
              {t(msg("Show hidden ({{count}})"), {
                count: privacy.hiddenCount(),
              })}
            </span>
          </label>
        </Show>
        <Show when={privacy.lockedCount() > 0}>
          <Show
            when={subjectsUnlocked()}
            fallback={
              <button
                type="button"
                class="inline-flex min-h-11 items-center gap-1.5 rounded-md px-2 font-medium text-foreground transition-colors hover:bg-muted focus:outline-none focus:ring-2 focus:ring-primary/35"
                onClick={() => setUnlockOpen(true)}
                data-testid="subject-unlock-open"
              >
                <Lock size={14} aria-hidden="true" />
                {t(msg("Unlock {{count}} locked"), {
                  count: privacy.lockedCount(),
                })}
              </button>
            }
          >
            <button
              type="button"
              class="inline-flex min-h-11 items-center gap-1.5 rounded-md px-2 font-medium text-foreground transition-colors hover:bg-muted focus:outline-none focus:ring-2 focus:ring-primary/35"
              onClick={() =>
                void privacy.lockNow().then((err) => {
                  if (err)
                    notifyError(err, t, {
                      operation: t(
                        msg("Locked here, but couldn't lock your other devices")
                      ),
                    })
                })
              }
              data-testid="subject-lock-now"
            >
              <Lock size={14} aria-hidden="true" />
              <T>Lock again</T>
            </button>
          </Show>
        </Show>
      </div>
      <Show when={unlockOpen()}>
        <SubjectUnlockDialog open={unlockOpen()} onOpenChange={setUnlockOpen} />
      </Show>
    </Show>
  )
}

const SubjectList: Component<{
  chrome?: JSX.Element
  fileTray?: boolean
  sidebar?: boolean
}> = (props) => {
  const t = useT()
  const topSubjects = useTopSubjects({ includeHidden: showHiddenSubjects })
  const atlas = useAtlasStatus()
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
        "memory-directory flex h-full flex-col",
        props.fileTray && "is-file-tray",
        props.sidebar && "is-sidebar"
      )}
    >
      <Show when={props.chrome}>
        <div class="memory-directory-controls">{props.chrome}</div>
      </Show>
      {/* The atlas pill narrows this list to ingesting subjects; this is the
          way back to the full directory. */}
      <Show when={isIngesting()}>
        <div class="flex shrink-0 items-center justify-between gap-2 px-3 pt-2 text-xs text-muted-foreground">
          <span>
            <T>Showing subjects still ingesting</T>
          </span>
          <button
            type="button"
            onClick={() => setSubjectsFilter("all")}
            class="min-h-11 rounded-md px-2 font-medium text-foreground transition-colors hover:bg-muted focus:outline-none focus:ring-2 focus:ring-primary/35"
          >
            <T>Show all subjects</T>
          </button>
        </div>
      </Show>

      <Show when={!isIngesting()}>
        <SubjectPrivacyBar />
      </Show>

      <div
        class={cn(
          "memory-directory-scroll native-bottom-reachability-scroll flex-1 min-h-0 overflow-y-auto px-3 pb-3"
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
            <div class="directory-state" role="status">
              <T>Loading memories…</T>
            </div>
          </Match>
          <Match when={baseSubjects().length === 0}>
            <div class="directory-state py-12 text-center text-sm text-muted-foreground">
              {isIngesting()
                ? t(
                    msg(
                      "Nothing is ingesting. New subjects connect after your next message."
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
            <ul
              class={cn(
                "file-list memory-subject-list",
                props.sidebar && "is-sidebar"
              )}
              role="list"
            >
              {/* Keyed by durable subject id so a refetch reconciles rows in
                  place instead of remounting them (#2623). */}
              <For each={baseSubjects()} keyed={(subject) => subject.id}>
                {(subject) => {
                  const isSelected = () => selected()?.id === subject().id
                  const detailId = createUniqueId()
                  const detail = () => {
                    const count = subject().pairCount
                    const countLabel =
                      count == null
                        ? "Memory subject"
                        : `${count} ${count === 1 ? "memory" : "memories"}`
                    if (subject().pending) {
                      return `Ingesting · ${countLabel}`
                    }
                    if (subject().privacy === "locked") {
                      return `Locked · ${countLabel}`
                    }
                    if (subject().privacy === "hidden") {
                      return `Hidden · ${countLabel}`
                    }
                    const description = displaySubjectDescription(
                      subject().description
                    )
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
                            "file-row memory-subject-row",
                            props.sidebar && "is-sidebar"
                          ),
                          {
                            "is-selected": isSelected(),
                            "is-pending": !!subject().pending,
                            "opacity-70": !!subject().privacy,
                          },
                        ]}
                        onClick={() => {
                          const target = {
                            id: subject().id,
                            name: subject().subjectText,
                            description: subject().description,
                            pairCount: subject().pairCount,
                            privacy: subject().privacy,
                          }
                          // The Library tray renders no subject detail, so a
                          // click there must open the Memories surface. That
                          // holds for an ingesting subject too: it and its
                          // memories already exist, only its atlas edges are
                          // still being built (DITTO-3868).
                          if (props.fileTray) openSubjectFromTray(target)
                          else setActiveSubject(target)
                        }}
                        data-subject-id={subject().id}
                        aria-current={isSelected() ? "page" : undefined}
                        aria-label={`View memory subject: ${subject().subjectText}`}
                        aria-describedby={detailId}
                      >
                        <span class="subject-kind">
                          <BrandIcon name="subject" size={32} />
                        </span>
                        <span class="person-copy">
                          <strong>{subject().subjectText}</strong>
                          <small id={detailId}>{detail()}</small>
                        </span>
                        <BrandIcon name="forward" />
                      </button>
                    </li>
                  )
                }}
              </For>
            </ul>

            <Show when={!isIngesting() && topSubjects.hasNextPage()}>
              <button
                type="button"
                class="memory-load-more"
                onClick={() => topSubjects.fetchNextPage()}
                disabled={topSubjects.isFetchingNextPage()}
              >
                {topSubjects.isFetchingNextPage()
                  ? t(msg("Loading more…"))
                  : t(msg("Load more"))}
              </button>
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

// Keep inline drafts local to one subject, even when the directory stays
// mounted. Saving a field changes the subject object but not this identity.
const SubjectDetail: Component<{ subject: ActiveSubjectData }> = (props) => {
  const { user } = useAuth()
  const kg = useActiveGraphKgID()
  return (
    <Show keyed when={JSON.stringify([user()?.uid, kg(), props.subject.id])}>
      {(_identity) => <SubjectDetailContent subject={props.subject} />}
    </Show>
  )
}

const SubjectDetailContent: Component<{
  subject: ActiveSubjectData
}> = (props) => {
  const t = useT()
  const { user } = useAuth()
  const { viewMemory, isLoading: isMemoryLoading } = useMemoryViewer()
  const { viewArtifact } = useArtifactViewer()
  const topSubjects = useTopSubjects({ includeHidden: showHiddenSubjects })
  // A subscribed graph is read-only — hide the edit affordances (the backend
  // also rejects edits to a graph the caller doesn't own).
  const writable = useSelectedKgWritable()
  const activeKgID = useActiveGraphKgID()
  const privacy = useSubjectPrivacy()
  const [unlockOpen, setUnlockOpen] = createSignal(false)
  // The mode just saved here, shown until the privacy state is next written
  // by a successful fetch (basis = its dataUpdatedAt when the change landed).
  const [privacyOverride, setPrivacyOverride] = createSignal<{
    id: string
    mode: "visible" | "hidden" | "locked"
    basis: number
  } | null>(null)
  const privacyMode = (): "visible" | "hidden" | "locked" => {
    const override = privacyOverride()
    if (
      override &&
      override.id === props.subject.id &&
      privacy.query.dataUpdatedAt <= override.basis
    )
      return override.mode
    const state = privacy.state()
    // Once the privacy state has loaded it is authoritative: a subject it
    // does not mark is visible, whatever an older list row said.
    if (state)
      return (
        state.subjects.find((item) => item.subjectId === props.subject.id)
          ?.mode ?? "visible"
      )
    return props.subject.privacy ?? "visible"
  }

  let disposed = false
  let focusFrame: number | undefined
  const focusEditor = (element: HTMLElement): void => {
    if (focusFrame !== undefined) cancelAnimationFrame(focusFrame)
    focusFrame = requestAnimationFrame(() => {
      focusFrame = undefined
      if (element.isConnected) element.focus()
    })
  }
  onCleanup(() => {
    disposed = true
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

  // A description long enough to dominate the panel starts clamped. Subjects
  // still waiting on backend refinement can carry thousands of characters of
  // raw " | "-joined notes (DITTO-3724). Expansion is scoped to the subject id,
  // so switching subjects starts clamped again without a reset effect.
  const [expandedDescFor, setExpandedDescFor] = createSignal<string | null>(
    null
  )
  // Pending " | " context shows as its first note until the backend refines
  // it (DITTO-3869); editing still starts from the stored description.
  const shownDescription = () =>
    displaySubjectDescription(props.subject.description)
  const descIsLong = () => shownDescription().length > LONG_DESCRIPTION_CHARS
  const descExpanded = () => expandedDescFor() === props.subject.id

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

    const subjectId = props.subject.id
    const kg = activeKgID()
    const uid = user()?.uid
    const current = () =>
      !disposed &&
      activeSubjectData()?.id === subjectId &&
      activeKgID() === kg &&
      user()?.uid === uid
    setIsSaving(true)
    try {
      const result = await patchSubject({
        subjectId,
        updates: { [field]: value },
        kg,
      })
      if (!current()) return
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
        privacy: props.subject.privacy,
      })
      // Update the sidebar list cache immediately
      topSubjects.updateSubjectInCache(updated.id, {
        subjectText: updated.subjectText,
        description: updated.description,
      })
      if (field === "subjectText") setEditingName(false)
      else setEditingDesc(false)
      toast.success(t(msg("Subject updated")))
    } catch (e) {
      if (!current()) return
      toast.error(t(msg("Failed to update: {{error}}"), { error: String(e) }))
    } finally {
      setIsSaving(false)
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
      subjectsUnlocked(),
    ],
    // 423 means the subject is locked: asking again will not change that.
    retry: (count: number, error: unknown) =>
      getErrorStatus(error) !== 423 && count < 3,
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
  const fileKey = (file: SubjectFilePreview) =>
    `${file.agentId || "main"}:${file.artifactId}`

  return (
    <div class="memory-detail px-6 py-5">
      {/* Editable subject name */}
      <div class="flex items-start gap-2 mb-1 group">
        <BrandIcon name="bookmark" />
        <Show
          when={editingName()}
          fallback={
            <div class="flex items-center gap-2 min-w-0">
              <h2
                class="text-xl font-semibold leading-tight text-foreground focus:outline-none"
                tabindex="-1"
                data-subject-heading={props.subject.id}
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
              when={shownDescription()}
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
                <div class="min-w-0 flex-1 text-sm leading-relaxed text-foreground/80">
                  <div
                    id={`subject-description-${props.subject.id}`}
                    data-testid="subject-description"
                    class={cn(
                      "break-words",
                      descIsLong() && !descExpanded() && "line-clamp-6"
                    )}
                  >
                    <MarkdownRenderer>{shownDescription()}</MarkdownRenderer>
                  </div>
                  <Show when={descIsLong()}>
                    <button
                      type="button"
                      onClick={() => {
                        setExpandedDescFor(
                          descExpanded() ? null : props.subject.id
                        )
                      }}
                      aria-expanded={descExpanded() ? "true" : "false"}
                      aria-controls={`subject-description-${props.subject.id}`}
                      class="mt-1 rounded-sm text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/35"
                    >
                      <Show when={descExpanded()} fallback={<T>Show more</T>}>
                        <T>Show less</T>
                      </Show>
                    </button>
                  </Show>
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

      <div class="mt-3">
        <SubjectPrivacyControl
          subjectId={props.subject.id}
          kgId={activeKgID() || undefined}
          mode={privacyMode()}
          onChanged={(mode) =>
            setPrivacyOverride({
              id: props.subject.id,
              mode,
              basis: privacy.query.dataUpdatedAt,
            })
          }
          // Once the server state has caught up, it is the source of truth
          // again (a later change on another device must show here).
          onRefreshed={(subjectId) =>
            setPrivacyOverride((current) =>
              current?.id === subjectId ? null : current
            )
          }
        />
      </div>

      <Show when={getErrorStatus(memoriesQuery.error) === 423}>
        <div
          class="mt-4 flex flex-col items-start gap-3 rounded-xl border bg-muted/30 p-4"
          data-testid="subject-locked-notice"
        >
          <p class="text-sm text-muted-foreground">
            <T>
              This subject is locked. Unlock with your passkey or PIN to see its
              memories.
            </T>
          </p>
          <Button
            type="button"
            class="min-h-11"
            onClick={() => setUnlockOpen(true)}
          >
            <Lock size={14} aria-hidden="true" />
            <T>Unlock</T>
          </Button>
        </div>
        <Show when={unlockOpen()}>
          <SubjectUnlockDialog
            open={unlockOpen()}
            onOpenChange={setUnlockOpen}
          />
        </Show>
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
                <Show when={getErrorStatus(memoriesQuery.error) !== 423}>
                  <p class="py-8 text-sm text-destructive">
                    <T>Failed to load memories for this subject.</T>
                  </p>
                </Show>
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
            <For each={memories()} keyed={(memory) => memory.pairId}>
              {(memory) => {
                return (
                  <li>
                    <button
                      type="button"
                      // aria-disabled, not disabled: a disabled button drops
                      // keyboard focus to <body> while the memory loads, so
                      // the viewer has no opener to return focus to.
                      aria-disabled={
                        isMemoryLoading(memory().pairId) ? "true" : undefined
                      }
                      aria-busy={
                        isMemoryLoading(memory().pairId) ? "true" : undefined
                      }
                      onClick={() => {
                        if (isMemoryLoading(memory().pairId)) return
                        void viewMemory(memory().pairId)
                      }}
                      class={cn(
                        "group flex w-full flex-col gap-1 rounded-lg border border-border bg-card/30 px-4 py-3",
                        "text-left transition-all hover:border-primary/30 hover:bg-muted",
                        "aria-disabled:cursor-wait aria-disabled:opacity-60",
                        "memory-detail-row"
                      )}
                      aria-label={t(msg("View memory: {{headline}}"), {
                        headline: memory().headline,
                      })}
                    >
                      <div class="flex items-start gap-2">
                        <Show
                          when={isMemoryLoading(memory().pairId)}
                          fallback={<BrandIcon name="chat" />}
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
          <For each={files()} keyed={fileKey}>
            {(file) => {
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

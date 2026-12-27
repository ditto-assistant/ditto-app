import { useQueryClient } from "@tanstack/solid-query"
import {
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Eye,
  FileText,
  FolderOpen,
  MessageCircle,
  Pencil,
  Play,
  X,
} from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  lazy,
  Loading,
  onCleanup,
  Show,
  untrack,
} from "solid-js"
import type { ChatAgent } from "@/api/chatAgents"
import {
  type LessonProgress,
  spaceLayoutQueryKey,
  type SpaceLayoutResponse,
  updateSpaceLayout,
} from "@/api/spaceCourse"
import ArtifactAudioPlayer from "@/components/artifacts/ArtifactAudioPlayer"
import { mainThreadIdOf } from "@/components/shell/agentPane"
import { synthesizeAgentMainThread } from "@/components/threads/agentFolders"
import { Button } from "@/components/ui/button"
import { Switch as Toggle } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import {
  courseFocusModuleId,
  courseLessonId,
  coursePreviewAsStudent,
  courseResourceId,
  setCourseFocusModuleId,
  setCourseLessonId,
  setCourseLibraryOpen,
  setCoursePreviewAsStudent,
  setCourseResourceId,
  useCourseFiles,
  useCourseLessonTranscript,
  useCourseProgress,
} from "@/hooks/useSpaceCourse"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"
import { msg, T, useT } from "@/i18n"
import { saveDraft } from "@/lib/composerDrafts"
import {
  adjacentLessons,
  buildCourseOutline,
  courseFileName,
  type CourseLesson,
  type CourseModule,
  type CourseOutline,
  formatLessonDuration,
  type LessonProgressState,
  resumeLesson,
} from "@/lib/courseOutline"
import { notifyError } from "@/lib/errors"
import { latestQueryData } from "@/lib/queryData"
import {
  activeGraphIsStudent,
  ensureStudentPrivateThread,
  findStudentPrivateSessionForAgent,
  invalidateStudentPrivateThreadQueries,
  pickStudentTargetAgent,
} from "@/lib/studentPrivateThread"
import { cn } from "@/lib/utils"

import TurnOffCourseButton from "./TurnOffCourseButton"

import "./CourseHome.css"

const FilePreview = lazy(() => import("@/components/files/FilePreview"))

/** Autosave cadence for playback position while a lesson plays. */
const PROGRESS_SAVE_INTERVAL_MS = 10_000

type Visibility = "all_members" | "student_only" | "builder_only"

/**
 * The course home: what a student (and an owner previewing as one) sees when
 * opening a Space whose layout template is "course" (DITTO-4054).
 */
export default function CourseHome(props: { layout: SpaceLayoutResponse }) {
  const t = useT()
  const appId = () => props.layout.space.appId
  const kgID = () => props.layout.space.kgId
  const canManage = () => props.layout.viewer.canManage
  const builderView = () => canManage() && !coursePreviewAsStudent()
  const visible = (type: string): boolean => {
    const component = (props.layout.layout?.components ?? []).find(
      (c) => c.type === type
    )
    if (!component) return false
    const visibility = component.visibility as Visibility
    if (visibility === "builder_only") return builderView()
    if (visibility === "student_only") return !builderView()
    return true
  }

  const files = useCourseFiles(kgID, () => true)
  const progress = useCourseProgress(appId, () => true)
  const outline = createMemo<CourseOutline>(() => {
    const durations = new Map(
      props.layout.lessons.map((l) => [l.artifactId, l.durationSeconds])
    )
    const progressById = new Map<string, LessonProgressState>(
      (latestQueryData(progress.query) ?? []).map((p: LessonProgress) => [
        p.artifactId,
        {
          positionSeconds: p.positionSeconds,
          durationSeconds: p.durationSeconds,
          completed: p.completed,
          updatedAt: p.updatedAt,
        },
      ])
    )
    return buildCourseOutline(latestQueryData(files) ?? [], {
      durations,
      progress: progressById,
    })
  })

  const [coachOpen, setCoachOpen] = createSignal(false)
  const [coachLessonId, setCoachLessonId] = createSignal<string | null>(null)
  const openCoach = (lessonId: string | null) => {
    setCoachLessonId(lessonId)
    setCoachOpen(true)
  }

  const currentLesson = createMemo(() => {
    const id = courseLessonId()
    return id ? (outline().lessons.find((l) => l.file.id === id) ?? null) : null
  })
  const currentResource = createMemo(() => {
    const id = courseResourceId()
    return id ? (outline().resources.find((r) => r.id === id) ?? null) : null
  })

  return (
    <section
      class={cn("course-surface", coachOpen() && "has-coach")}
      data-main-surface="files"
      data-course-home
      aria-label={t(msg("Course"))}
    >
      <div class="course-scroll">
        <Show when={canManage()}>
          <OwnerBar
            appId={appId()}
            archived={props.layout.viewer.archived}
            previewing={coursePreviewAsStudent()}
            onPreviewChange={setCoursePreviewAsStudent}
          />
        </Show>
        <Show
          when={currentResource()}
          fallback={
            <Show
              when={currentLesson()}
              fallback={
                <CourseOverview
                  layout={props.layout}
                  outline={outline()}
                  loading={files.isPending || progress.query.isPending}
                  failed={files.isError}
                  builderView={builderView()}
                  visible={visible}
                  onOpenLesson={(id) => setCourseLessonId(id)}
                  onOpenResource={(id) => setCourseResourceId(id)}
                  onOpenCoach={() => openCoach(null)}
                />
              }
            >
              {(lesson) => (
                <LessonPage
                  appId={appId()}
                  kgID={kgID()}
                  lesson={lesson()}
                  outline={outline()}
                  archived={props.layout.viewer.archived}
                  coachVisible={visible("coach")}
                  save={progress.save}
                  onBack={() => setCourseLessonId(null)}
                  onOpenLesson={(id) => setCourseLessonId(id)}
                  onAskCoach={() => openCoach(lesson().file.id)}
                />
              )}
            </Show>
          }
        >
          {(resource) => (
            <div class="course-resource">
              <Loading
                fallback={
                  <p class="course-muted" role="status">
                    <T>Opening file…</T>
                  </p>
                }
              >
                <FilePreview
                  target={{
                    artifactId: resource().id,
                    agentId: resource().agentId,
                    artifact: null,
                  }}
                  onBack={() => setCourseResourceId(null)}
                  backLabel={t(msg("Back to course"))}
                  backText={t(msg("Course"))}
                />
              </Loading>
            </div>
          )}
        </Show>
      </div>
      <Show when={coachOpen()}>
        <CoachPanel
          kgID={kgID()}
          courseName={props.layout.space.name}
          lesson={
            outline().lessons.find((l) => l.file.id === coachLessonId()) ?? null
          }
          outline={outline()}
          onClose={() => setCoachOpen(false)}
        />
      </Show>
    </section>
  )
}

function OwnerBar(props: {
  appId: string
  archived: boolean
  previewing: boolean
  onPreviewChange: (next: boolean) => void
}) {
  return (
    <div class="course-owner-bar" role="region" aria-label="Course settings">
      <label class="course-owner-toggle">
        <Eye class="size-4" aria-hidden="true" />
        <span>
          <T>Preview as student</T>
        </span>
        <Toggle
          checked={props.previewing}
          onChange={(next) => props.onPreviewChange(next)}
        />
      </label>
      <Show when={!props.previewing}>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setCourseLessonId(null)
            setCourseResourceId(null)
            setCourseLibraryOpen(true)
          }}
        >
          <FolderOpen class="size-4" aria-hidden="true" />
          <T>Manage files</T>
        </Button>
        <Show when={!props.archived}>
          <TurnOffCourseButton appId={props.appId} />
        </Show>
      </Show>
    </div>
  )
}

function CourseOverview(props: {
  layout: SpaceLayoutResponse
  outline: CourseOutline
  loading: boolean
  failed: boolean
  builderView: boolean
  visible: (type: string) => boolean
  onOpenLesson: (id: string) => void
  onOpenResource: (id: string) => void
  onOpenCoach: () => void
}) {
  const t = useT()
  let root: HTMLDivElement | undefined
  createEffect(
    () => courseFocusModuleId(),
    (id) => {
      if (!id || !root) return
      const target = root.querySelector<HTMLElement>(
        `[data-module-id="${CSS.escape(id)}"]`
      )
      target?.scrollIntoView({ block: "start", behavior: "smooth" })
      target?.focus({ preventScroll: true })
      setCourseFocusModuleId(null)
    }
  )
  const resume = createMemo(() => resumeLesson(props.outline))
  const percent = () =>
    props.outline.total > 0
      ? Math.round((props.outline.completed / props.outline.total) * 100)
      : 0

  return (
    <div class="course-page" ref={(el) => (root = el)}>
      <Show when={props.visible("welcome")}>
        <CourseHeader
          layout={props.layout}
          outline={props.outline}
          percent={percent()}
          builderView={props.builderView}
        />
      </Show>

      <Show when={props.builderView}>
        <BuilderFacts layout={props.layout} visible={props.visible} />
      </Show>

      <Show when={props.loading}>
        <CourseSkeleton />
      </Show>
      <Show when={!props.loading && props.failed}>
        <p class="course-muted" role="alert">
          <T>Couldn't load the lessons. Reload to try again.</T>
        </p>
      </Show>
      <Show
        when={
          !props.loading && !props.failed && props.outline.lessons.length === 0
        }
      >
        <div class="course-empty">
          <h2>
            <T>No lessons yet</T>
          </h2>
          <p>
            <Show
              when={props.builderView}
              fallback={
                <T>
                  Lessons will appear here as soon as the instructor adds them.
                </T>
              }
            >
              <T>
                Upload audio to this space and it becomes lessons. Put files in
                folders to make modules.
              </T>
            </Show>
          </p>
        </div>
      </Show>

      <Show when={!props.loading && props.visible("continue") && resume()}>
        {(next) => (
          <ContinueRow
            lesson={next().lesson}
            started={next().started}
            moduleTitle={
              props.outline.modules.find((m) => m.id === next().lesson.moduleId)
                ?.title ?? ""
            }
            onOpen={() => props.onOpenLesson(next().lesson.file.id)}
          />
        )}
      </Show>
      <Show
        when={
          !props.loading &&
          props.outline.total > 0 &&
          props.outline.completed === props.outline.total
        }
      >
        <p class="course-finished">
          <Check class="size-4" aria-hidden="true" />
          <T>You've finished every lesson. Revisit any of them below.</T>
        </p>
      </Show>

      <Show when={!props.loading && props.visible("modules")}>
        <div class="course-modules">
          <For each={props.outline.modules} keyed={(m) => m.id}>
            {(module, index) => (
              <ModuleSection
                module={module()}
                position={index() + 1}
                onOpenLesson={props.onOpenLesson}
              />
            )}
          </For>
        </div>
      </Show>

      <Show
        when={
          !props.loading &&
          props.visible("resources") &&
          props.outline.resources.length > 0
        }
      >
        <section class="course-section" aria-labelledby="course-resources">
          <h2 id="course-resources" class="course-section-title">
            <T>Resources</T>
          </h2>
          <ul class="course-resources">
            <For each={props.outline.resources} keyed={(r) => r.id}>
              {(file) => (
                <li>
                  <button
                    type="button"
                    class="course-resource-row"
                    onClick={() => props.onOpenResource(file().id)}
                  >
                    <FileText class="size-4 shrink-0" aria-hidden="true" />
                    <span class="truncate">{courseFileName(file())}</span>
                    <ChevronRight
                      class="ml-auto size-4 shrink-0 opacity-60"
                      aria-hidden="true"
                    />
                  </button>
                </li>
              )}
            </For>
          </ul>
        </section>
      </Show>

      <Show when={props.visible("coach")}>
        <section class="course-coach-row" aria-label={t(msg("Course coach"))}>
          <div>
            <h2 class="course-section-title">
              <T>Stuck on something?</T>
            </h2>
            <p class="course-muted">
              <T>
                Ask the Coach. It has listened to every lesson, and your
                questions stay private to you.
              </T>
            </p>
          </div>
          <Button variant="outline" onClick={props.onOpenCoach}>
            <MessageCircle class="size-4" aria-hidden="true" />
            <T>Ask the Coach</T>
          </Button>
        </section>
      </Show>
    </div>
  )
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  return (
    parts
      .slice(0, 2)
      .map((p) => p[0]!.toUpperCase())
      .join("") || "·"
  )
}

function CourseHeader(props: {
  layout: SpaceLayoutResponse
  outline: CourseOutline
  percent: number
  builderView: boolean
}) {
  const t = useT()
  const instructor = () => props.layout.space.instructorName
  const note = () => props.layout.layout?.welcomeNote ?? ""
  const [editing, setEditing] = createSignal(false)
  const [draft, setDraft] = createSignal("")
  const [saving, setSaving] = createSignal(false)
  const { user } = useAuth()
  const queryClient = useQueryClient()

  const saveNote = async () => {
    setSaving(true)
    try {
      await updateSpaceLayout(props.layout.space.appId, {
        welcomeNote: draft(),
      })
      await queryClient.invalidateQueries({
        queryKey: spaceLayoutQueryKey(
          user()?.uid ?? "",
          props.layout.space.appId
        ),
      })
      setEditing(false)
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't save the welcome note")),
        where: "Course home",
      })
    } finally {
      setSaving(false)
    }
  }

  return (
    <header class="course-header">
      <h1 class="course-title">
        {props.layout.space.name || t(msg("Course"))}
      </h1>
      <Show when={instructor()}>
        <p class="course-instructor">
          <span class="course-avatar" aria-hidden="true">
            {initialsOf(instructor())}
          </span>
          <span>
            <T>with</T> <strong>{instructor()}</strong>
          </span>
        </p>
      </Show>

      <Show
        when={editing()}
        fallback={
          <div class="course-welcome">
            <Show
              when={note()}
              fallback={
                <Show when={props.builderView}>
                  <p class="course-muted">
                    <T>
                      Add a short welcome so students know what this course
                      covers and how to begin.
                    </T>
                  </p>
                </Show>
              }
            >
              <p class="course-welcome-text">{note()}</p>
            </Show>
            <Show when={props.builderView}>
              <Button
                variant="ghost"
                size="sm"
                class="course-edit-welcome"
                onClick={() => {
                  setDraft(note())
                  setEditing(true)
                }}
              >
                <Pencil class="size-3.5" aria-hidden="true" />
                <Show when={note()} fallback={<T>Add welcome note</T>}>
                  <T>Edit welcome note</T>
                </Show>
              </Button>
            </Show>
          </div>
        }
      >
        <form
          class="course-welcome-editor"
          onSubmit={(event) => {
            event.preventDefault()
            void saveNote()
          }}
        >
          <label class="sr-only" for="course-welcome-input">
            <T>Welcome note</T>
          </label>
          <Textarea
            id="course-welcome-input"
            value={draft()}
            maxlength={2000}
            rows={4}
            onInput={(event) => setDraft(event.currentTarget.value)}
          />
          <div class="course-editor-actions">
            <span class="course-muted tabular-nums">{draft().length}/2000</span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={saving()}
              onClick={() => setEditing(false)}
            >
              <T>Cancel</T>
            </Button>
            <Button type="submit" size="sm" disabled={saving()}>
              <Show when={saving()} fallback={<T>Save</T>}>
                <T>Saving…</T>
              </Show>
            </Button>
          </div>
        </form>
      </Show>

      <Show when={props.outline.total > 0}>
        <div class="course-progress">
          <p class="course-progress-label">
            <span class="tabular-nums">
              {t(msg("{{done}} of {{total}} lessons complete"), {
                done: props.outline.completed,
                total: props.outline.total,
              })}
            </span>
            <Show when={props.outline.durationSeconds > 0}>
              <span class="course-dot" aria-hidden="true" />
              <span>
                {t(msg("{{duration}} of audio"), {
                  duration: formatLessonDuration(props.outline.durationSeconds),
                })}
              </span>
            </Show>
          </p>
          <div
            class="course-progress-track"
            role="progressbar"
            aria-label={t(msg("Course progress"))}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={props.percent}
          >
            <span style={{ width: `${props.percent}%` }} />
          </div>
        </div>
      </Show>
    </header>
  )
}

function BuilderFacts(props: {
  layout: SpaceLayoutResponse
  visible: (type: string) => boolean
}) {
  const t = useT()
  const facts = () => props.layout.builder
  return (
    <Show when={facts()}>
      {(builder) => (
        <dl class="course-builder" aria-label={t(msg("Builder overview"))}>
          <Show when={props.visible("indexing_status")}>
            <div>
              <dt>
                <T>Indexing</T>
              </dt>
              <dd class="tabular-nums">
                {t(msg("{{count}} indexed"), {
                  count: builder().indexing.completed,
                })}
                <Show
                  when={builder().indexing.queued + builder().indexing.running}
                >
                  {(busy) => (
                    <span class="course-muted">
                      {" · "}
                      {t(msg("{{count}} in progress"), { count: busy() })}
                    </span>
                  )}
                </Show>
                <Show when={builder().indexing.failed}>
                  {(failed) => (
                    <span class="course-danger">
                      {" · "}
                      {t(msg("{{count}} failed"), { count: failed() })}
                    </span>
                  )}
                </Show>
              </dd>
            </div>
          </Show>
          <Show when={props.visible("roster")}>
            <div>
              <dt>
                <T>Roster</T>
              </dt>
              <dd class="tabular-nums">
                {t(msg("{{students}} students"), {
                  students: builder().students,
                })}
                <span class="course-muted">
                  {" · "}
                  {t(msg("{{members}} members"), {
                    members: builder().members,
                  })}
                </span>
              </dd>
            </div>
          </Show>
          <div class="course-builder-note">
            <dd class="course-muted">
              <T>Only people who manage this space see this.</T>
            </dd>
          </div>
        </dl>
      )}
    </Show>
  )
}

function ContinueRow(props: {
  lesson: CourseLesson
  started: boolean
  moduleTitle: string
  onOpen: () => void
}) {
  const t = useT()
  const pct = () => {
    const p = props.lesson.progress
    const total = props.lesson.durationSeconds || p?.durationSeconds || 0
    return p && total > 0
      ? Math.min(100, Math.round((p.positionSeconds / total) * 100))
      : 0
  }
  return (
    <section class="course-continue" aria-labelledby="course-continue-title">
      <div class="course-continue-body">
        <h2 id="course-continue-title" class="course-continue-heading">
          <Show when={props.started} fallback={<T>Start here</T>}>
            <T>Continue where you left off</T>
          </Show>
        </h2>
        <p class="course-continue-lesson">{props.lesson.title}</p>
        <p class="course-muted">
          {props.moduleTitle}
          <Show when={props.started && props.lesson.durationSeconds > 0}>
            {" · "}
            {t(msg("{{left}} left"), {
              left: formatLessonDuration(
                Math.max(
                  0,
                  props.lesson.durationSeconds -
                    (props.lesson.progress?.positionSeconds ?? 0)
                )
              ),
            })}
          </Show>
        </p>
        <Show when={props.started}>
          <div class="course-progress-track is-thin" aria-hidden="true">
            <span style={{ width: `${pct()}%` }} />
          </div>
        </Show>
      </div>
      <Button size="lg" class="course-continue-action" onClick={props.onOpen}>
        <Play class="size-4" aria-hidden="true" />
        <Show when={props.started} fallback={<T>Start lesson</T>}>
          <T>Resume</T>
        </Show>
      </Button>
    </section>
  )
}

function ModuleSection(props: {
  module: CourseModule
  position: number
  onOpenLesson: (id: string) => void
}) {
  const t = useT()
  const headingId = () => `course-module-${props.position}`
  return (
    <section
      class="course-module"
      aria-labelledby={headingId()}
      data-module-id={props.module.id}
      tabindex={-1}
    >
      <header class="course-module-header">
        <h2 id={headingId()} class="course-section-title">
          {props.module.title}
        </h2>
        <p class="course-muted tabular-nums">
          {t(msg("{{done}}/{{total}} done"), {
            done: props.module.completed,
            total: props.module.lessons.length,
          })}
          <Show when={props.module.durationSeconds > 0}>
            {" · "}
            {formatLessonDuration(props.module.durationSeconds)}
          </Show>
        </p>
      </header>
      <ol class="course-lessons">
        <For each={props.module.lessons} keyed={(l) => l.file.id}>
          {(lesson) => (
            <li>
              <LessonRow
                lesson={lesson()}
                onOpen={() => props.onOpenLesson(lesson().file.id)}
              />
            </li>
          )}
        </For>
      </ol>
    </section>
  )
}

function LessonRow(props: { lesson: CourseLesson; onOpen: () => void }) {
  const t = useT()
  const done = () => !!props.lesson.progress?.completed
  const started = () =>
    !done() && (props.lesson.progress?.positionSeconds ?? 0) > 0
  const pct = () => {
    const p = props.lesson.progress
    const total = props.lesson.durationSeconds || p?.durationSeconds || 0
    return p && total > 0
      ? Math.min(100, Math.round((p.positionSeconds / total) * 100))
      : 0
  }
  return (
    <button
      type="button"
      class={cn(
        "course-lesson",
        done() && "is-done",
        started() && "is-started"
      )}
      onClick={props.onOpen}
    >
      <span class="course-lesson-mark" aria-hidden="true">
        <Show when={done()} fallback={props.lesson.index}>
          <Check class="size-3.5" />
        </Show>
      </span>
      <span class="course-lesson-text">
        <span class="course-lesson-title">{props.lesson.title}</span>
        <Show when={started()}>
          <span class="course-lesson-meter" aria-hidden="true">
            <span style={{ width: `${pct()}%` }} />
          </span>
        </Show>
      </span>
      <span class="sr-only">
        <Show when={done()}>{t(msg("Completed"))}</Show>
        <Show when={started()}>{t(msg("In progress"))}</Show>
      </span>
      <span class="course-lesson-duration tabular-nums">
        {formatLessonDuration(props.lesson.durationSeconds)}
      </span>
    </button>
  )
}

function CourseSkeleton() {
  return (
    <div class="course-skeleton" role="status" aria-label="Loading lessons">
      <For each={[0, 1, 2]}>
        {() => (
          <div class="course-skeleton-module">
            <span class="course-skeleton-bar is-title" />
            <span class="course-skeleton-bar" />
            <span class="course-skeleton-bar" />
            <span class="course-skeleton-bar" />
          </div>
        )}
      </For>
    </div>
  )
}

function LessonPage(props: {
  appId: string
  kgID: string
  lesson: CourseLesson
  outline: CourseOutline
  archived: boolean
  coachVisible: boolean
  save: (
    artifactId: string,
    update: {
      positionSeconds: number
      durationSeconds: number
      completed?: boolean
    }
  ) => Promise<LessonProgress>
  onBack: () => void
  onOpenLesson: (id: string) => void
  onAskCoach: () => void
}) {
  const t = useT()
  const module = () =>
    props.outline.modules.find((m) => m.id === props.lesson.moduleId)
  const neighbors = () => adjacentLessons(props.outline, props.lesson.file.id)
  const done = () => !!props.lesson.progress?.completed
  const [marking, setMarking] = createSignal(false)
  const [playhead, setPlayhead] = createSignal(
    untrack(() => props.lesson.progress?.positionSeconds) ?? 0
  )
  const [seekRequest, setSeekRequest] = createSignal<{
    seconds: number
    seq: number
  } | null>(null)
  let seekSeq = 0

  const transcript = useCourseLessonTranscript(
    () => props.appId,
    () => props.lesson.file.id,
    () => true
  )
  const transcriptChunks = () => latestQueryData(transcript) ?? []
  const activeChunkIndex = createMemo(() => {
    const chunks = transcriptChunks()
    const pos = playhead()
    let active = -1
    for (let i = 0; i < chunks.length; i++) {
      const ch = chunks[i]
      if (!ch) continue
      if (
        pos >= ch.startSeconds &&
        (ch.endSeconds <= 0 || pos < ch.endSeconds)
      ) {
        return i
      }
      if (pos >= ch.startSeconds) active = i
    }
    return active
  })

  // Playback position autosave: at most every PROGRESS_SAVE_INTERVAL_MS while
  // playing, plus once when the lesson closes. Background saves fail quietly;
  // the next tick retries.
  let latest = { id: "", position: 0, duration: 0 }
  let saved = { id: "", position: -1 }
  let lastSaveAt = 0
  const flush = () => {
    if (props.archived || !latest.id) return
    if (
      saved.id === latest.id &&
      Math.abs(saved.position - latest.position) < 2
    )
      return
    const pending = {
      id: latest.id,
      position: latest.position,
      duration: latest.duration,
    }
    lastSaveAt = Date.now()
    void props
      .save(pending.id, {
        positionSeconds: pending.position,
        durationSeconds: pending.duration,
      })
      .then(() => {
        saved = { id: pending.id, position: pending.position }
      })
      .catch(() => undefined)
  }
  createEffect(
    () => props.lesson.file.id,
    (_id, previous) => {
      if (previous) {
        flush()
        setPlayhead(
          untrack(() =>
            props.lesson.progress?.completed
              ? 0
              : (props.lesson.progress?.positionSeconds ?? 0)
          )
        )
      }
    }
  )
  onCleanup(flush)

  const setCompleted = async (completed: boolean, duration?: number) => {
    if (props.archived) return
    setMarking(true)
    try {
      await props.save(props.lesson.file.id, {
        positionSeconds: completed ? 0 : latest.position,
        durationSeconds: duration ?? latest.duration,
        completed,
      })
      if (completed) {
        latest = {
          id: props.lesson.file.id,
          position: 0,
          duration: duration ?? latest.duration,
        }
      }
      saved = {
        id: props.lesson.file.id,
        position: completed ? 0 : latest.position,
      }
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't update this lesson")),
        where: "Course lesson",
      })
    } finally {
      setMarking(false)
    }
  }

  return (
    <article
      class="course-page course-lesson-page"
      aria-labelledby="lesson-title"
    >
      <nav class="course-crumbs" aria-label={t(msg("Breadcrumb"))}>
        <button type="button" class="course-back" onClick={props.onBack}>
          <ArrowLeft class="size-4" aria-hidden="true" />
          <T>All lessons</T>
        </button>
        <Show when={module()}>
          {(m) => (
            <>
              <span class="course-crumb-sep" aria-hidden="true">
                /
              </span>
              <span class="course-muted truncate">{m().title}</span>
            </>
          )}
        </Show>
      </nav>

      <header class="course-lesson-header">
        <p class="course-muted tabular-nums">
          {t(msg("Lesson {{n}} of {{total}}"), {
            n: props.lesson.index,
            total: module()?.lessons.length ?? props.lesson.index,
          })}
          <Show when={props.lesson.durationSeconds > 0}>
            {" · "}
            {formatLessonDuration(props.lesson.durationSeconds)}
          </Show>
          <Show when={done()}>
            {" · "}
            <span class="course-positive">
              <T>Completed</T>
            </span>
          </Show>
        </p>
        <h1 id="lesson-title" class="course-title">
          {props.lesson.title}
        </h1>
      </header>

      <ArtifactAudioPlayer
        class="course-player"
        agentId={props.lesson.file.agentId}
        artifactId={props.lesson.file.id}
        kg={props.kgID}
        filename={props.lesson.title}
        subtitle={module()?.title}
        contentType={props.lesson.file.contentType}
        startAtSeconds={
          done()
            ? 0
            : (untrack(() => props.lesson.progress?.positionSeconds) ?? 0)
        }
        seekRequest={seekRequest()}
        onProgress={(position, duration) => {
          setPlayhead(position)
          latest = { id: props.lesson.file.id, position, duration }
          if (Date.now() - lastSaveAt >= PROGRESS_SAVE_INTERVAL_MS) flush()
        }}
        onEnded={(duration) => {
          if (done()) {
            latest = { id: props.lesson.file.id, position: 0, duration }
          } else {
            latest = { ...latest, id: props.lesson.file.id, duration }
            void setCompleted(true, duration)
          }
        }}
      />

      <div class="course-lesson-actions">
        <Button
          variant={done() ? "outline" : "default"}
          disabled={marking() || props.archived}
          aria-pressed={done() ? "true" : "false"}
          onClick={() => void setCompleted(!done())}
        >
          <Check class="size-4" aria-hidden="true" />
          <Show when={done()} fallback={<T>Mark complete</T>}>
            <T>Completed</T>
          </Show>
        </Button>
        <Show when={props.coachVisible}>
          <Button variant="outline" onClick={props.onAskCoach}>
            <MessageCircle class="size-4" aria-hidden="true" />
            <T>Ask the Coach about this lesson</T>
          </Button>
        </Show>
      </div>

      <Show when={transcriptChunks().length > 0}>
        <section
          class="course-transcript"
          aria-labelledby="lesson-transcript-heading"
        >
          <header class="course-module-header">
            <h2 id="lesson-transcript-heading" class="course-section-title">
              <T>Transcript</T>
            </h2>
            <p class="course-muted">
              <T>Click any section to jump there</T>
            </p>
          </header>
          <ol class="course-transcript-list">
            <For each={transcriptChunks()} keyed={(c) => c.index}>
              {(chunk, index) => (
                <li>
                  <button
                    type="button"
                    class={cn(
                      "course-transcript-chunk",
                      activeChunkIndex() === index() && "is-active"
                    )}
                    aria-current={
                      activeChunkIndex() === index() ? "true" : undefined
                    }
                    onClick={() => {
                      seekSeq += 1
                      setSeekRequest({
                        seconds: chunk().startSeconds,
                        seq: seekSeq,
                      })
                    }}
                  >
                    <span class="course-transcript-time tabular-nums">
                      {formatLessonDuration(chunk().startSeconds)}
                    </span>
                    <span class="course-transcript-text">{chunk().text}</span>
                  </button>
                </li>
              )}
            </For>
          </ol>
        </section>
      </Show>

      <nav class="course-pager" aria-label={t(msg("Lesson navigation"))}>
        <Show when={neighbors().previous} fallback={<span />}>
          {(prev) => (
            <button
              type="button"
              class="course-pager-link"
              onClick={() => props.onOpenLesson(prev().file.id)}
            >
              <ChevronLeft class="size-4 shrink-0" aria-hidden="true" />
              <span>
                <span class="course-muted">
                  <T>Previous</T>
                </span>
                <span class="course-pager-title">{prev().title}</span>
              </span>
            </button>
          )}
        </Show>
        <Show when={neighbors().next}>
          {(next) => (
            <button
              type="button"
              class="course-pager-link is-next"
              onClick={() => props.onOpenLesson(next().file.id)}
            >
              <span>
                <span class="course-muted">
                  <T>Next</T>
                </span>
                <span class="course-pager-title">{next().title}</span>
              </span>
              <ChevronRight class="size-4 shrink-0" aria-hidden="true" />
            </button>
          )}
        </Show>
      </nav>
    </article>
  )
}

const COACH_SUGGESTIONS = [
  msg("Summarize the key ideas"),
  msg("What should I remember from this?"),
  msg("Quiz me with three questions"),
]

function CoachPanel(props: {
  kgID: string
  courseName: string
  lesson: CourseLesson | null
  outline: CourseOutline
  onClose: () => void
}) {
  const t = useT()
  const { user, accountScopedStateVersion } = useAuth()
  const activeGraph = useActiveGraphState()
  const threads = useThreads()
  const surfaces = useSurfaceCoordinator()
  const queryClient = useQueryClient()
  const [question, setQuestion] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  let input: HTMLTextAreaElement | undefined

  const moduleTitle = () =>
    props.lesson
      ? (props.outline.modules.find((m) => m.id === props.lesson!.moduleId)
          ?.title ?? "")
      : ""

  const promptText = (q: string): string => {
    const lesson = props.lesson
    if (!lesson) return q
    return t(
      msg(
        'About the lesson "{{lesson}}" ({{module}}, lesson {{n}}) in {{course}}:\n\n{{question}}'
      ),
      {
        lesson: lesson.title,
        module: moduleTitle(),
        n: lesson.index,
        course: props.courseName,
        question: q,
      }
    )
  }

  const resolveThread = async (agent: ChatAgent): Promise<string | null> => {
    if (activeGraphIsStudent(activeGraph())) {
      const existing = findStudentPrivateSessionForAgent(
        agent.id,
        threads.sessions(),
        props.kgID
      )
      if (existing) {
        threads.registerThreadMetadata(existing, [agent])
        return existing.id
      }
      const res = await ensureStudentPrivateThread(props.kgID, agent.id)
      if (!res.ok) {
        notifyError(res.err, t, {
          operation: t(msg("Couldn't open the Coach")),
          where: "Course coach",
        })
        return null
      }
      threads.registerThreadMetadata(res.ok, [agent])
      invalidateStudentPrivateThreadQueries(queryClient, agent.id)
      return res.ok.id
    }
    threads.registerThreadMetadata(synthesizeAgentMainThread(agent), [agent])
    return mainThreadIdOf(agent)
  }

  const ask = async () => {
    const q = question().trim()
    const uid = user()?.uid
    if (!q || !uid || busy()) return
    const agent = pickStudentTargetAgent(null, threads.sidebarAgents())
    if (!agent) {
      notifyError(new Error("coach unavailable"), t, {
        operation: t(msg("This course doesn't have a Coach yet")),
        where: "Course coach",
      })
      return
    }
    setBusy(true)
    try {
      const threadId = await resolveThread(agent)
      if (!threadId) return
      // The Coach chat's composer restores this draft, so the student reviews
      // the lesson context and sends it themselves.
      saveDraft(
        {
          accountVersion: accountScopedStateVersion(),
          uid,
          agentID: threadId,
          kgID: props.kgID,
        },
        { prompt: promptText(q), updatedAt: Date.now() }
      )
      props.onClose()
      surfaces.openThread(threadId)
    } finally {
      setBusy(false)
    }
  }

  return (
    <aside
      class="course-coach"
      aria-labelledby="course-coach-title"
      onKeyDown={(event) => {
        if (event.key === "Escape") props.onClose()
      }}
    >
      <header class="course-coach-header">
        <h2 id="course-coach-title" class="course-section-title">
          <T>Ask the Coach</T>
        </h2>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t(msg("Close"))}
          onClick={props.onClose}
        >
          <X class="size-4" />
        </Button>
      </header>
      <Show when={props.lesson}>
        {(lesson) => (
          <p class="course-coach-context">
            <span class="course-muted">
              <T>About</T>
            </span>{" "}
            <strong>{lesson().title}</strong>
            <span class="course-muted"> · {moduleTitle()}</span>
          </p>
        )}
      </Show>
      <form
        class="course-coach-form"
        onSubmit={(event) => {
          event.preventDefault()
          void ask()
        }}
      >
        <label class="sr-only" for="course-coach-question">
          <T>Your question</T>
        </label>
        <Textarea
          id="course-coach-question"
          ref={(el: HTMLTextAreaElement) => {
            input = el
            queueMicrotask(() => input?.focus())
          }}
          rows={4}
          value={question()}
          placeholder={t(msg("What would you like to understand better?"))}
          onInput={(event) => setQuestion(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault()
              void ask()
            }
          }}
        />
        <div class="course-coach-suggestions">
          <For each={COACH_SUGGESTIONS}>
            {(suggestion) => (
              <button
                type="button"
                class="course-chip"
                onClick={() => {
                  setQuestion(t(suggestion))
                  input?.focus()
                }}
              >
                {t(suggestion)}
              </button>
            )}
          </For>
        </div>
        <Button type="submit" disabled={!question().trim() || busy()}>
          <MessageCircle class="size-4" aria-hidden="true" />
          <T>Continue in Coach chat</T>
        </Button>
        <p class="course-muted course-coach-note">
          <T>
            Opens your private Coach chat with this question ready to send. Only
            you can see it.
          </T>
        </p>
      </form>
    </aside>
  )
}

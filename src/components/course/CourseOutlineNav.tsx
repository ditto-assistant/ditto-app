import { BookOpen, Check } from "lucide-solid"
import { createMemo, For, Show } from "solid-js"
import {
  courseLessonId,
  resetCourseNavigation,
  setCourseFocusModuleId,
  useCourseFiles,
  useCourseProgress,
  useSpaceLayout,
} from "@/hooks/useSpaceCourse"
import { msg, T, useT } from "@/i18n"
import { buildCourseOutline } from "@/lib/courseOutline"
import { latestQueryData } from "@/lib/queryData"

import "./CourseHome.css"

/**
 * The sidebar for the course home: the module list instead of the Library's
 * Suggested / Favorites / Folders / Memories / Tasks.
 */
export default function CourseOutlineNav(props: { onNavigate?: () => void }) {
  const t = useT()
  const layout = useSpaceLayout()
  const data = () => layout.state().data
  const kgID = () => data()?.space.kgId ?? ""
  const appId = () => data()?.space.appId ?? ""
  const files = useCourseFiles(kgID, () => !!data())
  const progress = useCourseProgress(appId, () => !!data())
  const outline = createMemo(() =>
    buildCourseOutline(latestQueryData(files) ?? [], {
      progress: new Map(
        (latestQueryData(progress.query) ?? []).map((p) => [
          p.artifactId,
          {
            positionSeconds: p.positionSeconds,
            durationSeconds: p.durationSeconds,
            completed: p.completed,
            updatedAt: p.updatedAt,
          },
        ])
      ),
    })
  )

  return (
    <nav class="course-outline" aria-label={t(msg("Course modules"))}>
      <button
        type="button"
        class="course-outline-item"
        aria-current={!courseLessonId() ? "true" : undefined}
        onClick={() => {
          resetCourseNavigation()
          props.onNavigate?.()
        }}
      >
        <BookOpen class="size-4 shrink-0" aria-hidden="true" />
        <span class="truncate">
          <T>Course home</T>
        </span>
      </button>
      <Show when={files.isPending}>
        <p class="course-muted px-2.5 py-2" role="status">
          <T>Loading modules…</T>
        </p>
      </Show>
      <For each={outline().modules} keyed={(m) => m.id}>
        {(module) => (
          <button
            type="button"
            class="course-outline-item"
            onClick={() => {
              resetCourseNavigation()
              setCourseFocusModuleId(module().id)
              props.onNavigate?.()
            }}
          >
            <Show
              when={
                module().lessons.length > 0 &&
                module().completed === module().lessons.length
              }
              fallback={<span class="size-4 shrink-0" aria-hidden="true" />}
            >
              <Check class="size-4 shrink-0" aria-label={t(msg("Complete"))} />
            </Show>
            <span class="truncate">{module().title}</span>
            <span class="course-outline-count">
              {module().completed}/{module().lessons.length}
            </span>
          </button>
        )}
      </For>
    </nav>
  )
}

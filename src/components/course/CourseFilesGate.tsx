import { useQueryClient } from "@tanstack/solid-query"
import { GraduationCap } from "lucide-solid"
import { createMemo, createSignal, lazy, Match, Show, Switch } from "solid-js"
import {
  spaceLayoutQueryKey,
  type SpaceLayoutResponse,
  updateSpaceLayout,
} from "@/api/spaceCourse"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"
import {
  courseHomeIsActive,
  courseLibraryOpen,
  resetCourseNavigation,
  setCourseLibraryOpen,
  useSpaceLayout,
} from "@/hooks/useSpaceCourse"
import { msg, T, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"

import TurnOffCourseButton from "./TurnOffCourseButton"

import "./CourseHome.css"

const FilesSurface = lazy(() => import("@/components/files/FilesSurface"))
const CourseHome = lazy(() => import("./CourseHome"))

/**
 * The Files destination for a Space. A Space whose layout template is
 * "course" (and whose flag is on) shows the course home instead of the
 * Library; its managers can step out to the Library to manage files.
 * Everything else keeps the Library unchanged.
 */
export default function CourseFilesGate() {
  const layout = useSpaceLayout()
  const data = () => layout.state().data
  const active = () => courseHomeIsActive(data())
  const canManage = () => !!data()?.viewer.canManage
  // The last layout that was a course. The course views read this instead of a
  // Match accessor: when the course is turned off they re-read their props
  // once while unmounting, and a Match accessor throws there, which halts
  // every update in the app.
  const course = createMemo<SpaceLayoutResponse | null>((previous) =>
    active() ? (data() ?? null) : (previous ?? null)
  )

  return (
    <Switch fallback={<FilesSurface />}>
      <Match when={layout.state().status === "loading"}>
        <div class="directory-state" role="status">
          <T>Loading…</T>
        </div>
      </Match>
      <Match when={active() && !(canManage() && courseLibraryOpen())}>
        <CourseHome layout={course()!} />
      </Match>
      <Match when={active() && canManage()}>
        <div class="course-gate">
          <div class="course-library-bar">
            <span class="course-muted">
              <T>Managing files. Students see the course home.</T>
            </span>
            <div class="course-library-actions">
              <Show when={!course()!.viewer.archived}>
                <TurnOffCourseButton appId={course()!.space.appId} />
              </Show>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  resetCourseNavigation()
                  setCourseLibraryOpen(false)
                }}
              >
                <GraduationCap class="size-4" aria-hidden="true" />
                <T>Back to course home</T>
              </Button>
            </div>
          </div>
          <FilesSurface />
        </div>
      </Match>
      <Match
        when={
          data()?.enabled &&
          canManage() &&
          !data()?.layout &&
          !data()?.viewer.archived &&
          data()
        }
      >
        {(d) => (
          <div class="course-gate">
            <EnableCourseBar appId={d().space.appId} />
            <FilesSurface />
          </div>
        )}
      </Match>
    </Switch>
  )
}

function EnableCourseBar(props: { appId: string }) {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const [busy, setBusy] = createSignal(false)
  const enable = async () => {
    setBusy(true)
    try {
      await updateSpaceLayout(props.appId, {})
      resetCourseNavigation()
      setCourseLibraryOpen(false)
      await queryClient.invalidateQueries({
        queryKey: spaceLayoutQueryKey(user()?.uid ?? "", props.appId),
      })
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't turn on the course home")),
        where: "Course home",
      })
    } finally {
      setBusy(false)
    }
  }
  return (
    <div class="course-library-bar">
      <span class="course-muted">
        <T>
          Turn this space into a course: lessons by module, progress and a Coach
          for every student.
        </T>
      </span>
      <Button size="sm" disabled={busy()} onClick={() => void enable()}>
        <GraduationCap class="size-4" aria-hidden="true" />
        <Show when={busy()} fallback={<T>Use course home</T>}>
          <T>Turning on…</T>
        </Show>
      </Button>
    </div>
  )
}

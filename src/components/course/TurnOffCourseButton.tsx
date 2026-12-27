import { useQueryClient } from "@tanstack/solid-query"
import { createSignal, Show } from "solid-js"
import {
  deleteSpaceLayout,
  spaceLayoutQueryKey,
  type SpaceLayoutResponse,
} from "@/api/spaceCourse"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import {
  resetCourseNavigation,
  setCourseLibraryOpen,
  setCoursePreviewAsStudent,
} from "@/hooks/useSpaceCourse"
import { msg, T, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"

/** Managers turn a course back into a regular Space. Undoes "Use course home". */
export default function TurnOffCourseButton(props: { appId: string }) {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const confirm = useConfirmationDialog()
  const [busy, setBusy] = createSignal(false)

  const turnOff = async () => {
    // The active Space can change while the dialog is open.
    const appId = props.appId
    const queryKey = spaceLayoutQueryKey(user()?.uid ?? "", appId)
    const confirmed = await confirm.requestConfirmation({
      title: t(msg("Turn this course back into a space?")),
      content: t(
        msg(
          "Everyone will see the Library instead of the course home. Files, members and lesson progress are kept. The welcome note and other course page settings are deleted."
        )
      ),
      confirmLabel: t(msg("Turn off course")),
      pendingLabel: t(msg("Turning off…")),
      variant: "destructive",
    })
    if (!confirmed) return
    setBusy(true)
    try {
      await deleteSpaceLayout(appId)
      // Leave the course home now, even if the refetch below fails.
      queryClient.setQueryData<SpaceLayoutResponse | null>(queryKey, (prev) =>
        prev ? { ...prev, layout: null } : prev
      )
      if (props.appId === appId) {
        resetCourseNavigation()
        setCoursePreviewAsStudent(false)
        setCourseLibraryOpen(false)
      }
      await queryClient.invalidateQueries({ queryKey })
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't turn off the course home")),
        where: "Course home",
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Button
      variant="ghost"
      size="sm"
      disabled={busy()}
      onClick={() => void turnOff()}
    >
      <Show when={busy()} fallback={<T>Turn off course</T>}>
        <T>Turning off…</T>
      </Show>
    </Button>
  )
}

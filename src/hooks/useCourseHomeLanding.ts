import { createEffect, untrack } from "solid-js"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { mainSurface } from "@/hooks/useHomeScreen"
import {
  courseHomeIsActive,
  resetCourseNavigation,
  setCourseLibraryOpen,
  setCoursePreviewAsStudent,
  useSpaceLayout,
} from "@/hooks/useSpaceCourse"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { activeGraphIsStudent } from "@/lib/studentPrivateThread"

/**
 * A student opening a course Space lands on the course home, not the Coach
 * chat (DITTO-4054). It happens once per Space per page load, so a student
 * who then opens the Coach (or follows a chat link) stays there. Course page
 * state resets whenever the active Space changes.
 */
export function useCourseHomeLanding(): void {
  const activeGraph = useActiveGraphState()
  const layout = useSpaceLayout()
  const surfaces = useSurfaceCoordinator()
  const landed = new Set<string>()

  createEffect(
    () => activeGraph().kgID,
    (kg, previous) => {
      if (previous === undefined || kg === previous) return
      resetCourseNavigation()
      setCoursePreviewAsStudent(false)
      setCourseLibraryOpen(false)
    }
  )

  createEffect(
    () => ({ graph: activeGraph(), state: layout.state() }),
    ({ graph, state }) => {
      if (!graph.ready || !graph.kgID || !activeGraphIsStudent(graph)) return
      if (state.status !== "ready" || !courseHomeIsActive(state.data)) return
      if (landed.has(graph.kgID)) return
      landed.add(graph.kgID)
      const surface = untrack(mainSurface)
      if (surface === "chat" || surface === "new-chat") {
        untrack(() => surfaces.openFiles({ workspaceId: null }))
      }
    }
  )
}

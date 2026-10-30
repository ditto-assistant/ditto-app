import {
  rightPaneTab,
  rightSidebarOpen,
  setRightSidebarOpen,
} from "@/hooks/useArtifactViewer"
import { runAfterSurfaceLeave } from "@/lib/surfaceLeaveGuard"
import { withScrollPreservationSync } from "@/lib/scroll-preservation"

/** Both close controls must finish the same editor transaction and clear its preview. */
export function closeContextPane(showFilesList: () => void): void {
  runAfterSurfaceLeave(() => {
    if (rightPaneTab() === "files") {
      showFilesList()
      return
    }
    withScrollPreservationSync(() => setRightSidebarOpen(false))
  })
}

export function toggleContextPane(showFilesList: () => void): void {
  if (rightSidebarOpen()) closeContextPane(showFilesList)
  else withScrollPreservationSync(() => setRightSidebarOpen(true))
}

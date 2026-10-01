import {
  rightPaneTab,
  rightSidebarOpen,
  setRightSidebarOpen,
} from "@/hooks/useArtifactViewer"
import { runAfterSurfaceLeave } from "@/lib/surfaceLeaveGuard"
import { withScrollPreservationSync } from "@/lib/scroll-preservation"

/** Both close controls must finish the same editor transaction and clear its preview. */
export function closeV2ContextPane(showFilesList: () => void): void {
  runAfterSurfaceLeave(() => {
    if (rightPaneTab() === "files") {
      showFilesList()
      return
    }
    withScrollPreservationSync(() => setRightSidebarOpen(false))
  })
}

export function toggleV2ContextPane(showFilesList: () => void): void {
  if (rightSidebarOpen()) closeV2ContextPane(showFilesList)
  else withScrollPreservationSync(() => setRightSidebarOpen(true))
}

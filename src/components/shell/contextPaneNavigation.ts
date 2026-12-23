import {
  rightPaneTab,
  rightSidebarOpen,
  setRightSidebarDirectPreview,
  setRightSidebarFullscreen,
  setRightSidebarOpen,
} from "@/hooks/useArtifactViewer"
import { runAfterSurfaceLeave } from "@/lib/surfaceLeaveGuard"

/** Both close controls must finish the same editor transaction and clear its preview. */
export function closeContextPane(showFilesList: () => void): void {
  runAfterSurfaceLeave(() => {
    setRightSidebarFullscreen(false)
    setRightSidebarDirectPreview(false)
    if (rightPaneTab() === "files") {
      showFilesList()
      return
    }
    setRightSidebarOpen(false)
  })
}

export function toggleContextPane(showFilesList: () => void): void {
  if (rightSidebarOpen()) closeContextPane(showFilesList)
  else {
    setRightSidebarFullscreen(false)
    setRightSidebarDirectPreview(false)
    setRightSidebarOpen(true)
  }
}

import { createSignal } from "solid-js"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { ModalId, useModal } from "@/hooks/useModal"
import { withScrollPreservation } from "@/lib/scroll-preservation"

const [requestedArtifactId, setRequestedArtifactId] = createSignal<
  string | null
>(null, { equals: false })
const [requestedArtifactWorkspaceMode, setRequestedArtifactWorkspaceMode] =
  createSignal<"artifacts" | "bookmarks" | null>(null, { equals: false })

const [rightSidebarOpen, setRightSidebarOpen] = createSignal(false)
const [rightSidebarFullscreen, setRightSidebarFullscreen] = createSignal(false)
const [requestedEditWithDitto, setRequestedEditWithDitto] = createSignal(false)

export type RightPaneTab = "files" | "agent-tasks"
const [rightPaneTab, setRightPaneTab] = createSignal<RightPaneTab>("files")

export const selectedArtifactViewerId = requestedArtifactId
export const selectedArtifactWorkspaceMode = requestedArtifactWorkspaceMode
export { rightSidebarOpen, setRightSidebarOpen }
export { rightSidebarFullscreen, setRightSidebarFullscreen }
export { requestedEditWithDitto, setRequestedEditWithDitto }
export { rightPaneTab, setRightPaneTab }

export function requestArtifactViewer(artifactId?: string | null) {
  setRequestedArtifactId(artifactId?.trim() || null)
}

export function clearArtifactViewerRequest() {
  setRequestedArtifactId(null)
}

export function requestArtifactWorkspaceMode(
  mode: "artifacts" | "bookmarks" | null
) {
  setRequestedArtifactWorkspaceMode(mode)
}

export function useArtifactViewer() {
  const modal = useModal()
  const isWidescreen = useMediaQuery("(min-width: 1280px)")

  const viewArtifact = (artifactId?: string | null) => {
    const id = artifactId?.trim() || null
    if (typeof document !== "undefined") {
      const activeElement = document.activeElement
      if (activeElement instanceof HTMLElement) {
        activeElement.blur()
      }
    }
    requestArtifactViewer(id)

    // Match TopBar Files: open the sidebar under scroll preservation without first
    // mounting the fullscreen modal. Opening the modal sync (then having
    // DesktopLayout close it) can reflow `.messages-scroll-view` and capture
    // scrollTop=0 in the RAF, jumping the thread — especially during streaming.
    if (typeof document !== "undefined" && isWidescreen()) {
      if (!id) {
        requestArtifactWorkspaceMode("artifacts")
      }
      withScrollPreservation(() => {
        setRightSidebarOpen(true)
      })
      return
    }

    modal.createOpenHandler(
      ModalId.artifacts,
      id ? `artifact:${id}` : "artifacts"
    )()
  }

  return { viewArtifact }
}

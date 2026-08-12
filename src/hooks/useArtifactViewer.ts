import { createSignal } from "solid-js"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { ModalId, useModal } from "@/hooks/useModal"
import { withScrollPreservationSync } from "@/lib/scroll-preservation"

const [requestedArtifact, setRequestedArtifact] = createSignal<{
  id: string | null
  agentId: string | null
}>({ id: null, agentId: null }, { equals: false })
const [requestedArtifactWorkspaceMode, setRequestedArtifactWorkspaceMode] =
  createSignal<"artifacts" | "bookmarks" | null>(null, { equals: false })

const [rightSidebarOpen, setRightSidebarOpen] = createSignal(false)
const [rightSidebarFullscreen, setRightSidebarFullscreen] = createSignal(false)
const [requestedEditWithDitto, setRequestedEditWithDitto] = createSignal(false)

// The tasks screen was removed; Files is the only right-pane tab.
export type RightPaneTab = "files"
const [rightPaneTab, setRightPaneTab] = createSignal<RightPaneTab>("files")

export const selectedArtifactViewerId = () => requestedArtifact().id
export const selectedArtifactViewerAgentId = () => requestedArtifact().agentId
export const selectedArtifactWorkspaceMode = requestedArtifactWorkspaceMode
export { rightSidebarOpen, setRightSidebarOpen }
export { rightSidebarFullscreen, setRightSidebarFullscreen }
export { requestedEditWithDitto, setRequestedEditWithDitto }
export { rightPaneTab, setRightPaneTab }

export function requestArtifactViewer(
  artifactId?: string | null,
  agentId?: string | null
) {
  const id = artifactId?.trim() || null
  setRequestedArtifact({
    id,
    agentId: id ? agentId?.trim() || null : null,
  })
}

export function clearArtifactViewerRequest() {
  setRequestedArtifact({ id: null, agentId: null })
}

export function requestArtifactWorkspaceMode(
  mode: "artifacts" | "bookmarks" | null
) {
  setRequestedArtifactWorkspaceMode(mode)
}

export function useArtifactViewer() {
  const modal = useModal()
  const isWidescreen = useMediaQuery("(min-width: 1280px)")

  const viewArtifact = (
    artifactId?: string | null,
    agentId?: string | null
  ) => {
    const id = artifactId?.trim() || null
    if (typeof document !== "undefined") {
      const activeElement = document.activeElement
      if (activeElement instanceof HTMLElement) {
        activeElement.blur()
      }
    }
    requestArtifactViewer(id, agentId)

    // Match TopBar Files: open the sidebar under scroll preservation without first
    // mounting the fullscreen modal. Opening the modal sync (then having
    // DesktopLayout close it) can reflow `.messages-scroll-view` and capture
    // scrollTop=0 in the RAF, jumping the thread — especially during streaming.
    if (typeof document !== "undefined" && isWidescreen()) {
      if (!id) {
        requestArtifactWorkspaceMode("artifacts")
      }
      withScrollPreservationSync(() => {
        setRightPaneTab("files")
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

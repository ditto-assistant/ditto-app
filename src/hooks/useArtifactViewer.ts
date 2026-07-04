import { createSignal } from "solid-js"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { ModalId, useModal } from "@/hooks/useModal"
import { requestFiles } from "@/hooks/useHomeScreen"

const [requestedArtifact, setRequestedArtifact] = createSignal<{
  id: string | null
  agentId: string | null
}>({ id: null, agentId: null }, { equals: false })
const [requestedArtifactWorkspaceMode, setRequestedArtifactWorkspaceMode] =
  createSignal<"artifacts" | "bookmarks" | null>(null, { equals: false })

const [rightSidebarOpen, setRightSidebarOpen] = createSignal(false)
const [rightSidebarFullscreen, setRightSidebarFullscreen] = createSignal(false)
const [requestedEditWithDitto, setRequestedEditWithDitto] = createSignal(false)

export type RightPaneTab = "files" | "agent-tasks"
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

    // Desktop uses the workbench Files panel instead of the mobile fullscreen
    // modal or the retired right sidebar.
    if (typeof document !== "undefined" && isWidescreen()) {
      if (!id) {
        requestArtifactWorkspaceMode("artifacts")
      }
      requestFiles({ workspaceId: agentId })
      return
    }

    modal.createOpenHandler(
      ModalId.artifacts,
      id ? `artifact:${id}` : "artifacts"
    )()
  }

  return { viewArtifact }
}

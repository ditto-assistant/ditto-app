import { createSignal } from "solid-js"
import { ModalId, useModal } from "@/hooks/useModal"

const [requestedArtifactId, setRequestedArtifactId] = createSignal<
  string | null
>(null, { equals: false })
const [requestedArtifactWorkspaceMode, setRequestedArtifactWorkspaceMode] =
  createSignal<"artifacts" | "bookmarks" | null>(null, { equals: false })

const [rightSidebarOpen, setRightSidebarOpen] = createSignal(false)

export const selectedArtifactViewerId = requestedArtifactId
export const selectedArtifactWorkspaceMode = requestedArtifactWorkspaceMode
export { rightSidebarOpen, setRightSidebarOpen }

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

  const viewArtifact = (artifactId?: string | null) => {
    const id = artifactId?.trim() || null
    if (typeof document !== "undefined") {
      const activeElement = document.activeElement
      if (activeElement instanceof HTMLElement) {
        activeElement.blur()
      }
    }
    requestArtifactViewer(id)
    modal.createOpenHandler(
      ModalId.artifacts,
      id ? `artifact:${id}` : "artifacts"
    )()
  }

  return { viewArtifact }
}

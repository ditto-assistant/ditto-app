import { createSignal } from "solid-js"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import {
  requestV2FilePreview,
  resolveV2PreviewTarget,
} from "@/lib/v2FilePreview"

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

/**
 * The single entry point every "open this file" affordance funnels through —
 * chat-feed artifact cards, generated-image chips, composer attachments,
 * markdown `ditto://artifact` links, agent-task outputs, subject files and the
 * Folders surface itself.
 *
 * V2 is now the only shell, so this always lands on the V2 previewer. The old
 * split behaviour was actively broken here: at >=1280px it flipped
 * `rightSidebarOpen`, which nothing renders since `DesktopLayout` was removed
 * (the click silently did nothing), and below that it stacked the legacy
 * `ArtifactsModal` on top of the V2 shell — two different previewers depending
 * on window width. `ArtifactsModal` stays registered for the artifact/bookmark
 * *browser* paths that still ask for it by modal id.
 */
export function useArtifactViewer() {
  const surfaces = useSurfaceCoordinator()

  const viewArtifact = (
    artifactId?: string | null,
    agentId?: string | null
  ) => {
    const target = resolveV2PreviewTarget(artifactId, agentId)
    if (typeof document !== "undefined") {
      const activeElement = document.activeElement
      if (activeElement instanceof HTMLElement) {
        activeElement.blur()
      }
    }
    // Kept in sync so anything still reading the requested-artifact signal
    // (the legacy modal, deep-link restore) agrees with what V2 is showing.
    requestArtifactViewer(
      target.kind === "file" ? target.artifactId : null,
      target.kind === "file" ? target.agentId : null
    )

    if (target.kind === "browser") {
      requestArtifactWorkspaceMode("artifacts")
      surfaces.openFiles({ workspaceId: null })
      return
    }

    requestV2FilePreview(target.artifactId, target.agentId)
  }

  return { viewArtifact }
}

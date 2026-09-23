import { createSignal } from "solid-js"
import { mainSurface } from "@/hooks/useHomeScreen"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import {
  requestV2FilePreview,
  resolveV2PreviewTarget,
} from "@/lib/v2FilePreview"
import { withScrollPreservationSync } from "@/lib/scroll-preservation"
import { deferSurfaceLeave } from "@/lib/surfaceLeaveGuard"

const [requestedArtifact, setRequestedArtifact] = createSignal<{
  id: string | null
  agentId: string | null
}>({ id: null, agentId: null }, { equals: false })
const [requestedArtifactWorkspaceMode, setRequestedArtifactWorkspaceMode] =
  createSignal<"artifacts" | "bookmarks" | null>(null, { equals: false })

const [rightSidebarOpen, setRightSidebarOpen] = createSignal(false)
const [rightSidebarFullscreen, setRightSidebarFullscreen] = createSignal(false)
const [requestedEditWithDitto, setRequestedEditWithDitto] = createSignal(false)

export type RightPaneTab = "files" | "contact" | "agent-tasks"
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
 * V2 is now the only shell and the preview component is shared across both
 * presentations: desktop opens beside the current chat, while narrow layouts
 * overlay that same conversation. Files keeps its own preview surface. `ArtifactsModal` stays registered for the
 * artifact/bookmark *browser* paths that still ask for it by modal id.
 */
export function useArtifactViewer() {
  const surfaces = useSurfaceCoordinator()
  const inConversation = () =>
    ["chat", "new-chat", "temporary"].includes(mainSurface())

  const viewArtifact = (
    artifactId?: string | null,
    agentId?: string | null
  ) => {
    if (deferSurfaceLeave(() => viewArtifact(artifactId, agentId))) return
    const target = resolveV2PreviewTarget(artifactId, agentId)
    const opensFullSurface = target.kind === "browser" || !inConversation()
    if (opensFullSurface && typeof document !== "undefined") {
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
      setRightSidebarOpen(false)
      setRightSidebarFullscreen(false)
      setRightPaneTab("files")
      requestArtifactWorkspaceMode("artifacts")
      surfaces.openFiles({ workspaceId: null })
      return
    }

    const openPreview = () => {
      setRightSidebarOpen(inConversation())
      setRightSidebarFullscreen(false)
      setRightPaneTab("files")
      requestV2FilePreview(target.artifactId, target.agentId)
    }

    if (inConversation()) {
      withScrollPreservationSync(openPreview)
    } else {
      openPreview()
    }
  }

  return { viewArtifact }
}

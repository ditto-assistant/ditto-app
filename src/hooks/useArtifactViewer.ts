import { createSignal } from "solid-js"
import { mainSurface } from "@/hooks/useHomeScreen"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { requestFilePreview, resolvePreviewTarget } from "@/lib/filePreview"
import { deferSurfaceLeave } from "@/lib/surfaceLeaveGuard"

const [requestedArtifact, setRequestedArtifact] = createSignal<{
  id: string | null
  agentId: string | null
}>({ id: null, agentId: null }, { equals: false })
const [requestedArtifactWorkspaceMode, setRequestedArtifactWorkspaceMode] =
  createSignal<"artifacts" | "bookmarks" | null>(null, { equals: false })

const [rightSidebarOpen, setRightSidebarOpen] = createSignal(false)
const [rightSidebarFullscreen, setRightSidebarFullscreen] = createSignal(false)
const [rightSidebarDirectPreview, setRightSidebarDirectPreview] =
  createSignal(false)
const [requestedEditWithDitto, setRequestedEditWithDitto] = createSignal(false)

export type RightPaneTab = "files" | "contact" | "agent-tasks"
const [rightPaneTab, setRightPaneTab] = createSignal<RightPaneTab>("files")

export const selectedArtifactViewerId = () => requestedArtifact().id
export const selectedArtifactViewerAgentId = () => requestedArtifact().agentId
export const selectedArtifactWorkspaceMode = requestedArtifactWorkspaceMode
export { rightSidebarOpen, setRightSidebarOpen }
export { rightSidebarFullscreen, setRightSidebarFullscreen }
export { rightSidebarDirectPreview, setRightSidebarDirectPreview }

/** The control that opened the current direct preview, for focus on close. */
let directPreviewOpener: HTMLElement | null = null
export const takeDirectPreviewOpener = (): HTMLElement | null => {
  const opener = directPreviewOpener
  directPreviewOpener = null
  return opener
}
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

  const detectOpenedOutsideDetailsPane = (): boolean => {
    if (typeof document === "undefined") return false
    const detailsPane = document.getElementById("v2-context-right-pane")
    if (!detailsPane) return false
    const eventTarget =
      typeof window !== "undefined" ? window.event?.target : null
    if (eventTarget instanceof Node) {
      return !detailsPane.contains(eventTarget)
    }
    const activeElement = document.activeElement
    return (
      activeElement instanceof Node &&
      activeElement !== document.body &&
      activeElement !== document.documentElement &&
      !detailsPane.contains(activeElement)
    )
  }

  const focusedControl = (): HTMLElement | null => {
    if (typeof document === "undefined") return null
    const active = document.activeElement
    return active instanceof HTMLElement &&
      active !== document.body &&
      active !== document.documentElement
      ? active
      : null
  }

  const viewArtifact = (
    artifactId?: string | null,
    agentId?: string | null,
    // Read when the person clicked, before a leave dialog could take focus.
    source = {
      outsideDetails: detectOpenedOutsideDetailsPane(),
      opener: focusedControl(),
    }
  ) => {
    const openedOutsideDetailsPane = source.outsideDetails
    if (deferSurfaceLeave(() => viewArtifact(artifactId, agentId, source)))
      return
    const target = resolvePreviewTarget(artifactId, agentId)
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
      setRightSidebarDirectPreview(false)
      setRightPaneTab("files")
      requestArtifactWorkspaceMode("artifacts")
      surfaces.openFiles({ workspaceId: null })
      return
    }

    const openPreview = () => {
      const opensInChat = inConversation()
      // Preserve "opened directly from chat" when opening from a closed pane,
      // from a pointer/focus target outside the open details pane, or while
      // switching to another chat artifact; keep Chat Details back navigation
      // when the user opened the file from inside Chat Details.
      const direct =
        opensInChat &&
        (!rightSidebarOpen() ||
          rightSidebarDirectPreview() ||
          openedOutsideDetailsPane)
      // A link followed inside the preview keeps the opener in the chat.
      if (!direct) directPreviewOpener = null
      else if (!source.opener?.closest("#v2-context-right-pane"))
        directPreviewOpener = source.opener
      setRightSidebarDirectPreview(direct)
      setRightSidebarOpen(opensInChat)
      setRightSidebarFullscreen(false)
      setRightPaneTab("files")
      requestFilePreview(target.artifactId, target.agentId)
    }

    if (inConversation()) {
      openPreview()
    } else {
      openPreview()
    }
  }

  return { viewArtifact }
}

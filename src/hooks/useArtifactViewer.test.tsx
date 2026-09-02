/// <reference lib="dom" />
import { renderHook } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"

const openModal = vi.fn()
const createOpenHandler = vi.fn(() => openModal)
const openFiles = vi.fn()
let widescreen = true

vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => () => widescreen,
}))

vi.mock("@/hooks/useModal", () => ({
  ModalId: { artifacts: 9 },
  useModal: () => ({
    createOpenHandler,
  }),
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({ openFiles }),
}))

import {
  rightSidebarOpen,
  selectedArtifactViewerAgentId,
  selectedArtifactViewerId,
  setRightSidebarOpen,
  rightPaneTab,
  setRightPaneTab,
  useArtifactViewer,
} from "./useArtifactViewer"
import {
  resetV2FilePreviewRequests,
  v2FilePreviewRequest,
} from "@/lib/v2FilePreview"

describe("useArtifactViewer", () => {
  beforeEach(() => {
    widescreen = true
    openModal.mockClear()
    createOpenHandler.mockClear()
    openFiles.mockClear()
    setRightSidebarOpen(false)
    setRightPaneTab("agent-tasks")
    resetV2FilePreviewRequests()
  })

  // Every entry point (chat feed, composer, markdown link, agent task, subject
  // file, Folders row) funnels through viewArtifact, so this is the routing
  // contract for all of them at once.
  it.each([
    ["widescreen", true],
    ["narrow", false],
  ])("routes an artifact to the V2 previewer on %s", (_label, wide) => {
    widescreen = wide
    const { result } = renderHook(() => useArtifactViewer())

    result.viewArtifact("artifact-1", "agent-1")

    expect(v2FilePreviewRequest()).toMatchObject({
      artifactId: "artifact-1",
      agentId: "agent-1",
    })
    expect(openModal).not.toHaveBeenCalled()
    expect(createOpenHandler).not.toHaveBeenCalled()
    expect(rightSidebarOpen()).toBe(wide)
    expect(rightPaneTab()).toBe("files")
  })

  it("keeps the requested-artifact signal in sync for deep-link restore", () => {
    const { result } = renderHook(() => useArtifactViewer())

    result.viewArtifact(" nested/artifact-2 ", " agent-2 ")

    expect(selectedArtifactViewerId()).toBe("nested/artifact-2")
    expect(selectedArtifactViewerAgentId()).toBe("agent-2")
    expect(v2FilePreviewRequest()).toMatchObject({
      artifactId: "nested/artifact-2",
      agentId: "agent-2",
    })
  })

  it("opens the file without an agent id when the call site has none", () => {
    const { result } = renderHook(() => useArtifactViewer())

    result.viewArtifact("artifact-3")

    expect(v2FilePreviewRequest()).toMatchObject({
      artifactId: "artifact-3",
      agentId: null,
    })
  })

  it("re-requests the same file after the previewer was closed", () => {
    const { result } = renderHook(() => useArtifactViewer())

    result.viewArtifact("artifact-1", "agent-1")
    const first = v2FilePreviewRequest()?.requestId
    result.viewArtifact("artifact-1", "agent-1")

    expect(v2FilePreviewRequest()?.requestId).not.toBe(first)
  })

  it("opens the Folders surface, not a file, when no artifact id is given", () => {
    const { result } = renderHook(() => useArtifactViewer())

    result.viewArtifact()

    expect(openFiles).toHaveBeenCalledWith({ workspaceId: null })
    expect(v2FilePreviewRequest()).toBeNull()
    expect(openModal).not.toHaveBeenCalled()
  })

  it("preserves the trigger focus for a nonmodal desktop preview", () => {
    const trigger = document.createElement("button")
    document.body.append(trigger)
    trigger.focus()
    const { result } = renderHook(() => useArtifactViewer())

    result.viewArtifact("artifact-1", "agent-1")

    expect(document.activeElement).toBe(trigger)
    trigger.remove()
  })

  it("blurs the trigger before opening the narrow full Files surface", () => {
    widescreen = false
    const trigger = document.createElement("button")
    document.body.append(trigger)
    trigger.focus()
    const { result } = renderHook(() => useArtifactViewer())

    result.viewArtifact("artifact-1", "agent-1")

    expect(document.activeElement).not.toBe(trigger)
    trigger.remove()
  })
})

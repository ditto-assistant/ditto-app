import { flush } from "solid-js"
/// <reference lib="dom" />
import { renderHook, waitFor } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { registerSurfaceLeaveGuard } from "@/lib/surfaceLeaveGuard"

const openModal = vi.fn()
const createOpenHandler = vi.fn(() => openModal)
const openFiles = vi.fn()
let widescreen = true
let surface = "chat"
vi.mock("@/hooks/useHomeScreen", () => ({ mainSurface: () => surface }))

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
    surface = "chat"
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

    flush()
    expect(v2FilePreviewRequest()).toMatchObject({
      artifactId: "artifact-1",
      agentId: "agent-1",
    })
    flush()
    expect(openModal).not.toHaveBeenCalled()
    flush()
    expect(createOpenHandler).not.toHaveBeenCalled()
    flush()
    expect(rightSidebarOpen()).toBe(true)
    flush()
    expect(openFiles).not.toHaveBeenCalled()
    flush()
    expect(rightPaneTab()).toBe("files")
  })

  it("keeps the requested-artifact signal in sync for deep-link restore", () => {
    const { result } = renderHook(() => useArtifactViewer())

    result.viewArtifact(" nested/artifact-2 ", " agent-2 ")

    flush()
    expect(selectedArtifactViewerId()).toBe("nested/artifact-2")
    flush()
    expect(selectedArtifactViewerAgentId()).toBe("agent-2")
    flush()
    expect(v2FilePreviewRequest()).toMatchObject({
      artifactId: "nested/artifact-2",
      agentId: "agent-2",
    })
  })

  it("opens the file without an agent id when the call site has none", () => {
    const { result } = renderHook(() => useArtifactViewer())

    result.viewArtifact("artifact-3")

    flush()
    expect(v2FilePreviewRequest()).toMatchObject({
      artifactId: "artifact-3",
      agentId: null,
    })
  })

  it("re-requests the same file after the previewer was closed", () => {
    const { result } = renderHook(() => useArtifactViewer())

    result.viewArtifact("artifact-1", "agent-1")
    flush()
    const first = v2FilePreviewRequest()?.requestId
    result.viewArtifact("artifact-1", "agent-1")

    flush()
    expect(v2FilePreviewRequest()?.requestId).not.toBe(first)
  })

  it("opens the Folders surface, not a file, when no artifact id is given", () => {
    const { result } = renderHook(() => useArtifactViewer())

    result.viewArtifact()

    flush()
    expect(openFiles).toHaveBeenCalledWith({ workspaceId: null })
    flush()
    expect(v2FilePreviewRequest()).toBeNull()
    flush()
    expect(openModal).not.toHaveBeenCalled()
  })

  it("preserves the trigger focus for a nonmodal desktop preview", () => {
    const trigger = document.createElement("button")
    document.body.append(trigger)
    trigger.focus()
    const { result } = renderHook(() => useArtifactViewer())

    result.viewArtifact("artifact-1", "agent-1")

    flush()
    expect(document.activeElement).toBe(trigger)
    trigger.remove()
  })

  it("keeps Files preview in the full Files surface and releases its trigger", () => {
    widescreen = false
    surface = "files"
    const trigger = document.createElement("button")
    document.body.append(trigger)
    trigger.focus()
    const { result } = renderHook(() => useArtifactViewer())

    result.viewArtifact("artifact-1", "agent-1")

    flush()
    expect(document.activeElement).not.toBe(trigger)
    trigger.remove()
  })
  it("does not change the pane or file selection while a dirty editor owns navigation", async () => {
    const { result } = renderHook(() => useArtifactViewer())
    let resolve!: (allowed: boolean) => void
    const release = registerSurfaceLeaveGuard({
      shouldBlock: () => true,
      beforeLeave: () =>
        new Promise((done) => {
          resolve = done
        }),
    })
    try {
      result.viewArtifact("deferred-file", "main")
      flush()
      expect(rightSidebarOpen()).toBe(false)
      flush()
      expect(rightPaneTab()).toBe("agent-tasks")
      flush()
      expect(v2FilePreviewRequest()).toBeNull()
      resolve(true)
      await waitFor(() => {
        flush()
        expect(v2FilePreviewRequest()?.artifactId).toBe("deferred-file")
      })
      flush()
      expect(rightSidebarOpen()).toBe(true)
    } finally {
      release()
    }
  })
})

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
  rightPaneTab,
  rightSidebarOpen,
  selectedArtifactViewerAgentId,
  selectedArtifactViewerId,
  setRightPaneTab,
  setRightSidebarDirectPreview,
  setRightSidebarOpen,
  takeDirectPreviewOpener,
  useArtifactViewer,
} from "./useArtifactViewer"
import { filePreviewRequest, resetFilePreviewRequests } from "@/lib/filePreview"

describe("useArtifactViewer", () => {
  beforeEach(() => {
    widescreen = true
    surface = "chat"
    openModal.mockClear()
    createOpenHandler.mockClear()
    openFiles.mockClear()
    setRightSidebarOpen(false)
    setRightPaneTab("agent-tasks")
    resetFilePreviewRequests()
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
    expect(filePreviewRequest()).toMatchObject({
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
    expect(filePreviewRequest()).toMatchObject({
      artifactId: "nested/artifact-2",
      agentId: "agent-2",
    })
  })

  it("opens the file without an agent id when the call site has none", () => {
    const { result } = renderHook(() => useArtifactViewer())

    result.viewArtifact("artifact-3")

    flush()
    expect(filePreviewRequest()).toMatchObject({
      artifactId: "artifact-3",
      agentId: null,
    })
  })

  it("re-requests the same file after the previewer was closed", () => {
    const { result } = renderHook(() => useArtifactViewer())

    result.viewArtifact("artifact-1", "agent-1")
    flush()
    const first = filePreviewRequest()?.requestId
    result.viewArtifact("artifact-1", "agent-1")

    flush()
    expect(filePreviewRequest()?.requestId).not.toBe(first)
  })

  it("opens the Folders surface, not a file, when no artifact id is given", () => {
    const { result } = renderHook(() => useArtifactViewer())

    result.viewArtifact()

    flush()
    expect(openFiles).toHaveBeenCalledWith({ workspaceId: null })
    flush()
    expect(filePreviewRequest()).toBeNull()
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
      expect(filePreviewRequest()).toBeNull()
      resolve(true)
      await waitFor(() => {
        flush()
        expect(filePreviewRequest()?.artifactId).toBe("deferred-file")
      })
      flush()
      expect(rightSidebarOpen()).toBe(true)
    } finally {
      release()
    }
  })

  describe("the control that opened a direct preview", () => {
    const addButton = (parent: HTMLElement = document.body) => {
      const button = document.createElement("button")
      parent.append(button)
      return button
    }

    beforeEach(() => {
      document.body.replaceChildren()
      setRightSidebarDirectPreview(false)
      takeDirectPreviewOpener()
      flush()
    })

    it("is the latest attachment opened from the chat, and is given once", () => {
      const { result } = renderHook(() => useArtifactViewer())
      const first = addButton()
      const second = addButton()
      first.focus()
      result.viewArtifact("artifact-1")
      flush()
      second.focus()
      result.viewArtifact("artifact-2")
      flush()
      expect(takeDirectPreviewOpener()).toBe(second)
      expect(takeDirectPreviewOpener()).toBeNull()
    })

    it("stays in the chat when a link inside the preview opens another file", () => {
      const { result } = renderHook(() => useArtifactViewer())
      const attachment = addButton()
      attachment.focus()
      result.viewArtifact("artifact-1")
      flush()
      const pane = document.createElement("section")
      pane.id = "v2-context-right-pane"
      document.body.append(pane)
      addButton(pane).focus()
      result.viewArtifact("artifact-2")
      flush()
      expect(takeDirectPreviewOpener()).toBe(attachment)
    })

    it("is not recorded for a file opened from the Chat details overview", () => {
      const { result } = renderHook(() => useArtifactViewer())
      const pane = document.createElement("section")
      pane.id = "v2-context-right-pane"
      document.body.append(pane)
      setRightSidebarOpen(true)
      flush()
      addButton(pane).focus()
      result.viewArtifact("artifact-1")
      flush()
      expect(takeDirectPreviewOpener()).toBeNull()
    })
  })
})

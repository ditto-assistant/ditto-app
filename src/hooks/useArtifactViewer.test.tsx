/// <reference lib="dom" />
import { renderHook } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"

const openModal = vi.fn()
const createOpenHandler = vi.fn(() => openModal)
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

vi.mock("@/lib/scroll-preservation", () => ({
  withScrollPreservationSync: (update: () => void) => update(),
}))

import {
  rightPaneTab,
  rightSidebarOpen,
  selectedArtifactViewerAgentId,
  selectedArtifactViewerId,
  setRightPaneTab,
  setRightSidebarOpen,
  useArtifactViewer,
} from "./useArtifactViewer"

describe("useArtifactViewer", () => {
  beforeEach(() => {
    widescreen = true
    openModal.mockClear()
    createOpenHandler.mockClear()
    setRightPaneTab("files")
    setRightSidebarOpen(false)
  })

  it("reveals the Files pane when opening an artifact on widescreen", () => {
    setRightSidebarOpen(false)
    const { result } = renderHook(() => useArtifactViewer())

    result.viewArtifact("artifact-1", "agent-1")

    expect(rightPaneTab()).toBe("files")
    expect(rightSidebarOpen()).toBe(true)
    expect(openModal).not.toHaveBeenCalled()
  })

  it("opens the artifact modal with the requested path on smaller screens", () => {
    widescreen = false
    const { result } = renderHook(() => useArtifactViewer())

    result.viewArtifact("nested/artifact-2", "agent-2")

    expect(selectedArtifactViewerId()).toBe("nested/artifact-2")
    expect(selectedArtifactViewerAgentId()).toBe("agent-2")
    expect(createOpenHandler).toHaveBeenCalledWith(
      9,
      "artifact:nested/artifact-2"
    )
    expect(openModal).toHaveBeenCalledTimes(1)
    // Files is the only right-pane tab now that Tasks is gone.
    expect(rightPaneTab()).toBe("files")
  })
})

import { renderHook } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  mainSurface,
  requestedFilesWorkspaceId,
  setMainSurface,
} from "@/hooks/useHomeScreen"
import {
  selectedArtifactViewerAgentId,
  selectedArtifactViewerId,
  useArtifactViewer,
} from "@/hooks/useArtifactViewer"

const modalMocks = vi.hoisted(() => ({
  openArtifacts: vi.fn(),
}))

vi.mock("@/hooks/useModal", () => ({
  ModalId: {
    artifacts: 9,
  },
  useModal: () => ({
    createOpenHandler: vi.fn(() => modalMocks.openArtifacts),
    createCloseHandler: vi.fn(() => vi.fn()),
    createBringToFrontHandler: vi.fn(() => vi.fn()),
    closeAllModals: vi.fn(),
    getModalState: vi.fn(),
  }),
}))

const setWidescreen = (matches: boolean) => {
  const mediaQueryList = {
    matches,
    media: "(min-width: 1280px)",
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  } as unknown as MediaQueryList

  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: vi.fn(() => mediaQueryList),
  })
}

describe("useArtifactViewer", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setWidescreen(true)
    setMainSurface("new-chat")
  })

  it("opens desktop artifacts through the Files side surface request", () => {
    setMainSurface("chat")
    const { result } = renderHook(() => useArtifactViewer())

    result.viewArtifact("artifact-1", "agent-1")

    expect(selectedArtifactViewerId()).toBe("artifact-1")
    expect(selectedArtifactViewerAgentId()).toBe("agent-1")
    expect(mainSurface()).toBe("files")
    expect(requestedFilesWorkspaceId()).toBe("agent-1")
    expect(modalMocks.openArtifacts).not.toHaveBeenCalled()
  })

  it("keeps mobile artifact opening in the modal", () => {
    setWidescreen(false)
    setMainSurface("chat")
    const { result } = renderHook(() => useArtifactViewer())

    result.viewArtifact("artifact-1", "agent-1")

    expect(selectedArtifactViewerId()).toBe("artifact-1")
    expect(selectedArtifactViewerAgentId()).toBe("agent-1")
    expect(mainSurface()).toBe("chat")
    expect(modalMocks.openArtifacts).toHaveBeenCalled()
  })
})

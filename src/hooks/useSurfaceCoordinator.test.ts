import { createRoot } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import {
  selectV2Card,
  setV2CardSurfaceScope,
  showV2Cards,
  v2CardSurfaceView,
  v2SearchCardRequest,
  v2SelectedCardID,
} from "@/components/v2/v2CardSurfaceState"

const mocks = vi.hoisted(() => ({
  setActiveThreadId: vi.fn(),
  activeThreadID: null as string | null,
  sessions: [] as Array<Record<string, unknown>>,
  genUIEnabled: true,
  requestAgentTasks: vi.fn(),
  requestFiles: vi.fn(),
  requestFriends: vi.fn(),
  requestMainAgent: vi.fn(),
  requestMemories: vi.fn(),
  requestNewChat: vi.fn(),
  requestSearch: vi.fn(),
  requestSettings: vi.fn(),
  setMemoriesTab: vi.fn(),
  setMainSurface: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => mocks.activeThreadID,
    sessions: () => mocks.sessions,
    setActiveThreadId: mocks.setActiveThreadId,
  }),
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeatures: () => ({
    isLoading: false,
    isPending: false,
    data: { features: { gen_ui: mocks.genUIEnabled } },
  }),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  mainSurface: () => "new-chat",
  memoriesTab: () => "map",
  requestAgentTasks: mocks.requestAgentTasks,
  requestFiles: mocks.requestFiles,
  requestFriends: mocks.requestFriends,
  requestMainAgent: mocks.requestMainAgent,
  requestMemories: mocks.requestMemories,
  requestNewChat: mocks.requestNewChat,
  requestSearch: mocks.requestSearch,
  requestSettings: mocks.requestSettings,
  setMemoriesTab: mocks.setMemoriesTab,
  setMainSurface: mocks.setMainSurface,
  setSettingsSurfaceTab: mocks.setSettingsSurfaceTab,
  settingsSurfaceTab: () => "general",
}))

describe("useSurfaceCoordinator", () => {
  afterEach(() => {
    vi.clearAllMocks()
    mocks.activeThreadID = null
    mocks.sessions = []
    mocks.genUIEnabled = true
    sessionStorage.clear()
    setV2CardSurfaceScope(`reset:${crypto.randomUUID()}`)
  })

  it("opens a thread through one ordered command", () => {
    createRoot((dispose) => {
      const surfaces = useSurfaceCoordinator()
      surfaces.openThread("thread-42")

      expect(mocks.setActiveThreadId).toHaveBeenCalledWith("thread-42")
      expect(mocks.requestMainAgent).toHaveBeenCalledOnce()
      expect(mocks.setActiveThreadId.mock.invocationCallOrder[0]).toBeLessThan(
        mocks.requestMainAgent.mock.invocationCallOrder[0]
      )
      dispose()
    })
  })

  it("opens a persisted card session as the selected Cards target", () => {
    mocks.activeThreadID = "regular-1"
    mocks.sessions = [
      {
        id: "card-4",
        type: "chat",
        title: "Search",
        status: "active",
        pinned: false,
        metadata: {
          searchCard: { version: 1, state: "active" },
        },
        createdAt: "2026-08-21T00:00:00Z",
        updatedAt: "2026-08-21T00:00:00Z",
      },
    ]

    createRoot((dispose) => {
      const surfaces = useSurfaceCoordinator()
      surfaces.openThread("card-4")

      expect(v2CardSurfaceView()).toBe("cards")
      expect(v2SelectedCardID()).toBe("card-4")
      expect(mocks.setActiveThreadId).toHaveBeenCalledWith("card-4")
      dispose()
    })
  })

  it("keeps an optimistic selected card open while its marker persists", () => {
    mocks.sessions = [
      {
        id: "card-pending",
        type: "chat",
        title: "Search",
        status: "active",
        pinned: false,
        metadata: null,
        createdAt: "2026-08-21T00:00:00Z",
        updatedAt: "2026-08-21T00:00:00Z",
      },
    ]
    showV2Cards({ threadId: null, surface: "new-chat" })
    selectV2Card("card-pending")

    createRoot((dispose) => {
      const surfaces = useSurfaceCoordinator()
      surfaces.openThread("card-pending")

      expect(v2CardSurfaceView()).toBe("cards")
      expect(v2SelectedCardID()).toBe("card-pending")
      expect(mocks.setActiveThreadId).toHaveBeenCalledWith("card-pending")
      dispose()
    })
  })

  it("hydrates tabbed views without exposing ordering to the URL adapter", () => {
    createRoot((dispose) => {
      const surfaces = useSurfaceCoordinator()
      surfaces.applyView({
        surface: "settings",
        threadId: null,
        settingsTab: "storage",
        memoriesTab: null,
      })
      surfaces.applyView({
        surface: "memories",
        threadId: null,
        settingsTab: null,
        memoriesTab: "subjects",
      })

      expect(mocks.setSettingsSurfaceTab).toHaveBeenCalledWith("storage")
      expect(mocks.requestSettings).toHaveBeenCalledOnce()
      expect(mocks.setMemoriesTab).toHaveBeenCalledWith("subjects")
      expect(mocks.requestMemories).toHaveBeenCalledOnce()
      dispose()
    })
  })

  it("maps primary Files navigation to the canonical Files command", () => {
    createRoot((dispose) => {
      const surfaces = useSurfaceCoordinator()
      surfaces.openPrimary("files")

      expect(mocks.requestFiles).toHaveBeenCalledWith({ workspaceId: null })
      dispose()
    })
  })

  // Search used to divert into a floating Search card in the Cards deck
  // whenever gen_ui was on, so the button labelled Search produced a chat
  // window instead of a search screen. The Search surface renders Ditto's
  // answer as a Gen UI panel itself now, so navigation goes straight there.
  it("routes Search navigation to the Search surface, never the card deck", () => {
    createRoot((dispose) => {
      const surfaces = useSurfaceCoordinator()
      const before = v2SearchCardRequest()

      surfaces.openPrimary("search")

      expect(mocks.requestSearch).toHaveBeenCalledOnce()
      expect(v2SearchCardRequest()).toBe(before)
      expect(v2CardSurfaceView()).not.toBe("cards")
      dispose()
    })
  })

  it("keeps the legacy Search surface when Gen UI is unavailable", () => {
    mocks.genUIEnabled = false
    createRoot((dispose) => {
      const surfaces = useSurfaceCoordinator()

      surfaces.openPrimary("search")

      expect(mocks.requestSearch).toHaveBeenCalledOnce()
      expect(mocks.requestMainAgent).not.toHaveBeenCalled()
      dispose()
    })
  })
})

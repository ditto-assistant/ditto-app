import { createRoot } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { ChatAgentSchema } from "@/api/chatAgents"
import { SessionSchema } from "@/api/sessions"
import {
  clearPendingAgentThread,
  pendingAgentThread,
  startNewAgentThread,
} from "@/hooks/usePendingAgentThread"
import {
  setV2CardSurfaceScope,
  v2CardSurfaceView,
} from "@/components/v2/v2CardSurfaceState"

const mocks = vi.hoisted(() => ({
  setActiveThreadId: vi.fn(),
  activeThreadID: null as string | null,
  sessions: [] as Array<Record<string, unknown>>,
  agents: [] as Array<{
    id: string
    name: string
    kgId?: string
    mainThreadId?: string
  }>,
  kgID: "" as string | undefined,
  genUIEnabled: true,
  requestAgentTasks: vi.fn(),
  requestAI: vi.fn(),
  requestArchive: vi.fn(),
  requestConnections: vi.fn(),
  requestFiles: vi.fn(),
  requestFriends: vi.fn(),
  requestMainAgent: vi.fn(),
  requestMemories: vi.fn(),
  requestNewChat: vi.fn(),
  requestTemporaryChats: vi.fn(),
  requestSettings: vi.fn(),
  setMemoriesTab: vi.fn(),
  setMainSurface: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => mocks.activeThreadID,
    sessions: () => mocks.sessions,
    sidebarAgents: () => mocks.agents,
    setActiveThreadId: mocks.setActiveThreadId,
  }),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => mocks.kgID,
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
  requestAI: mocks.requestAI,
  requestArchive: mocks.requestArchive,
  requestConnections: mocks.requestConnections,
  getLastNavigationSpaceTab: () => "preferences",
  requestFiles: mocks.requestFiles,
  requestFriends: mocks.requestFriends,
  requestMainAgent: mocks.requestMainAgent,
  requestMemories: mocks.requestMemories,
  requestNewChat: mocks.requestNewChat,
  requestTemporaryChats: mocks.requestTemporaryChats,
  requestSettings: mocks.requestSettings,
  setMemoriesTab: mocks.setMemoriesTab,
  setMainSurface: mocks.setMainSurface,
  setSettingsSurfaceTab: mocks.setSettingsSurfaceTab,
  settingsSurfaceTab: () => "general",
}))

describe("useSurfaceCoordinator", () => {
  it("starts new chats in the chosen agent and resets a generic new chat to Main Ditto", () => {
    createRoot((dispose) => {
      const surfaces = useSurfaceCoordinator()
      surfaces.openNewChat({ agentId: "research", agentName: "Research" })
      expect(pendingAgentThread()).toEqual({
        agentId: "research",
        agentName: "Research",
      })
      surfaces.openNewChat()
      expect(pendingAgentThread()?.agentId).toBe("main")
      surfaces.openMainAgent()
      expect(pendingAgentThread()).toBeNull()
      dispose()
    })
  })
  afterEach(() => {
    clearPendingAgentThread()
    vi.clearAllMocks()
    mocks.activeThreadID = null
    mocks.sessions = []
    mocks.agents = []
    mocks.kgID = ""
    mocks.genUIEnabled = true
    sessionStorage.clear()
    setV2CardSurfaceScope(`reset:${crypto.randomUUID()}`)
  })

  it.each([
    ["Personal assistant", "Personal assistant"],
    ["  Preview Planner  ", "Preview Planner"],
    ["Main Agent", "Main Ditto"],
    ["New Chat", "Main Ditto"],
    ["", "Main Ditto"],
  ])(
    "uses Main's cached directory name %j for a generic new chat",
    (name, expected) => {
      mocks.agents = [
        { id: "main", name },
        { id: "research", name: "Research" },
      ]
      createRoot((dispose) => {
        const surfaces = useSurfaceCoordinator()
        surfaces.openNewChat()
        expect(pendingAgentThread()).toEqual({
          agentId: "main",
          agentName: expected,
        })
        surfaces.openNewChat({
          agentId: "research",
          agentName: "Explicit Research",
        })
        expect(pendingAgentThread()).toEqual({
          agentId: "research",
          agentName: "Explicit Research",
        })
        dispose()
      })
    }
  )

  it("reads the latest Main identity only when starting a generic draft", () => {
    createRoot((dispose) => {
      const surfaces = useSurfaceCoordinator()
      mocks.agents = [{ id: "research", name: "Not Main" }]
      surfaces.openNewChat()
      expect(pendingAgentThread()?.agentName).toBe("Main Ditto")
      mocks.agents = [{ id: "main", name: "Renamed Main" }]
      surfaces.openNewChat()
      expect(pendingAgentThread()?.agentName).toBe("Renamed Main")
      dispose()
    })
  })

  it("opens a verified persisted Space Main by actual identity and targets new chats there", () => {
    const kgID = "app_design_owner"
    const id = `main:${kgID}`
    mocks.kgID = kgID
    mocks.agents = [
      ChatAgentSchema.parse({
        id,
        mainThreadId: id,
        kgId: kgID,
        name: "Design assistant",
      }),
    ]
    createRoot((dispose) => {
      const surfaces = useSurfaceCoordinator()
      surfaces.openMainAgent()
      expect(mocks.setActiveThreadId).toHaveBeenLastCalledWith(id)
      expect(pendingAgentThread()).toBeNull()
      surfaces.openNewChat()
      expect(pendingAgentThread()).toEqual({
        agentId: id,
        agentName: "Design assistant",
      })
      dispose()
    })
  })

  it("starts a pending canonical child for a virtual Space Main rather than opening its nonexistent thread", () => {
    const kgID = "app_design_owner"
    const id = `main:${kgID}`
    mocks.kgID = kgID
    mocks.sessions = [
      SessionSchema.parse({
        id,
        agentId: id,
        kgID,
        threadKind: "main",
        title: "Design assistant",
        status: "active",
        createdAt: "0001-01-01T00:00:00Z",
        updatedAt: "0001-01-01T00:00:00Z",
      }),
    ]
    createRoot((dispose) => {
      const surfaces = useSurfaceCoordinator()
      surfaces.openMainAgent()
      expect(mocks.setActiveThreadId).toHaveBeenLastCalledWith(null)
      expect(mocks.requestMainAgent).not.toHaveBeenCalled()
      expect(pendingAgentThread()).toEqual({
        agentId: id,
        agentName: "Design assistant",
      })
      dispose()
    })
  })

  it("keeps an unknown Space Main as an alias for backend-resolved child creation", () => {
    mocks.kgID = "app_design_owner"
    createRoot((dispose) => {
      const surfaces = useSurfaceCoordinator()
      surfaces.openMainAgent()
      expect(pendingAgentThread()).toEqual({
        agentId: "main",
        agentName: "Main Ditto",
      })
      expect(mocks.requestMainAgent).not.toHaveBeenCalled()
      dispose()
    })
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

  it("opens a historical Search-card session as a regular conversation", () => {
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

      // The Cards surface hosts notifications now; threads never open there.
      expect(v2CardSurfaceView()).toBe("chat")
      expect(mocks.setActiveThreadId).toHaveBeenCalledWith("card-4")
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

      expect(mocks.requestSettings).toHaveBeenCalledWith("storage")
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

      expect(mocks.requestFiles).toHaveBeenCalledWith({
        workspaceId: null,
        view: "list",
        navigation: "browse",
      })
      dispose()
    })
  })

  it("routes the Temporary destination to the Temporary Chats surface", () => {
    createRoot((dispose) => {
      const surfaces = useSurfaceCoordinator()
      surfaces.openPrimary("temporary")

      expect(mocks.requestTemporaryChats).toHaveBeenCalledOnce()
      dispose()
    })
  })
  it("Settings opens its own remembered page instead of the last AI page", () => {
    createRoot((dispose) => {
      useSurfaceCoordinator().openSettings()
      expect(mocks.requestSettings).toHaveBeenCalledWith("preferences")
      dispose()
    })
  })

  it("opens first-class AI, Connections, and Archive through their owner commands", () => {
    createRoot((dispose) => {
      const surfaces = useSurfaceCoordinator()
      surfaces.openPrimary("ai")
      surfaces.openPrimary("connections")
      surfaces.openArchive()
      expect(mocks.requestAI).toHaveBeenCalledWith(undefined)
      expect(mocks.requestConnections).toHaveBeenCalledWith(undefined)
      expect(mocks.requestArchive).toHaveBeenCalledOnce()
      expect(mocks.requestSettings).not.toHaveBeenCalled()
      dispose()
    })
  })

  it.each([
    "openMainAgent",
    "openFiles",
    "openFriends",
    "openSettings",
    "openAI",
    "openConnections",
    "openArchive",
    "openMemories",
    "openAgentTasks",
    "openTemporaryChats",
  ] as const)("%s abandons an unsent agent destination", (command) => {
    createRoot((dispose) => {
      startNewAgentThread({ agentId: "research", agentName: "Research" })
      useSurfaceCoordinator()[command]()
      expect(pendingAgentThread()).toBeNull()
      dispose()
    })
  })
})

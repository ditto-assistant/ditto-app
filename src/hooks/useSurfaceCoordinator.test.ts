import { flush, runWithOwner } from "solid-js"
import { createEffect, createRoot } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { ChatAgentSchema } from "@/api/chatAgents"
import { SessionSchema } from "@/api/sessions"
import {
  clearPendingAgentThread,
  pendingAgentThread,
  pendingAgentThreadResetSeq,
  setPersonalMainIsEmpty,
  startNewAgentThread,
} from "@/hooks/usePendingAgentThread"
import {
  cardSurfaceView,
  setCardSurfaceScope,
  showCards,
} from "@/components/files/cardSurfaceState"
import { setSettingsHeld } from "@/lib/settingsHold"
import { setActivePersonalPRThreadId } from "@/lib/codeThreads"
import { surfaceNavigationRequests } from "@/lib/surfaceNavigation"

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
  requestAgentTasks: vi.fn(),
  requestArchive: vi.fn(),
  requestBrowser: vi.fn(),
  requestFiles: vi.fn(),
  requestFriends: vi.fn(),
  requestMainAgent: vi.fn(),
  requestMemories: vi.fn(),
  requestNewChat: vi.fn(),
  requestTemporaryChats: vi.fn(),
  requestSettings: vi.fn(),
  returnFromSettings: vi.fn(),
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
    data: { features: {} },
  }),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  mainSurface: () => "new-chat",
  memoriesTab: () => "map",
  requestAgentTasks: mocks.requestAgentTasks,
  requestArchive: mocks.requestArchive,
  requestBrowser: mocks.requestBrowser,
  getLastSettingsTab: () => "preferences",
  requestFiles: mocks.requestFiles,
  requestFriends: mocks.requestFriends,
  requestMainAgent: mocks.requestMainAgent,
  requestMemories: mocks.requestMemories,
  requestNewChat: mocks.requestNewChat,
  requestTemporaryChats: mocks.requestTemporaryChats,
  requestSettings: mocks.requestSettings,
  returnFromSettings: mocks.returnFromSettings,
  setMemoriesTab: mocks.setMemoriesTab,
  setMainSurface: mocks.setMainSurface,
  setSettingsSurfaceTab: mocks.setSettingsSurfaceTab,
  settingsSurfaceTab: () => "general",
}))

describe("useSurfaceCoordinator", () => {
  it("announces each navigation command, even to the current destination, but not URL syncing", () => {
    // The phone home steps aside on these (DITTO-3169).
    createRoot((dispose) => {
      const surfaces = useSurfaceCoordinator()
      const start = surfaceNavigationRequests()
      runWithOwner(null, () => surfaces.openThread("chat-1"))
      flush()
      flush()
      expect(surfaceNavigationRequests()).toBe(start + 1)
      runWithOwner(null, () => surfaces.openThread("chat-1"))
      flush()
      flush()
      expect(surfaceNavigationRequests()).toBe(start + 2)
      runWithOwner(null, () => surfaces.openSettings())
      flush()
      flush()
      expect(surfaceNavigationRequests()).toBe(start + 3)
      // The address bar being mirrored (first load, back/forward) is not a
      // command, or it would cancel the cold-start landing on home.
      runWithOwner(null, () =>
        surfaces.applyView({
          surface: "chat",
          threadId: "chat-2",
          settingsTab: null,
          memoriesTab: null,
        })
      )
      flush()
      flush()
      expect(surfaceNavigationRequests()).toBe(start + 3)
      // Initial default launch mirrors boot state rather than an explicit user
      // command, so it must not announce and dismiss the mobile Agents home.
      runWithOwner(null, () => surfaces.openMainLaunch())
      flush()
      flush()
      expect(surfaceNavigationRequests()).toBe(start + 3)
      // A Live Mode view command asks to be announced.
      runWithOwner(null, () =>
        surfaces.applyView(
          {
            surface: "chat",
            threadId: "chat-3",
            settingsTab: null,
            memoriesTab: null,
          },
          { announce: true }
        )
      )
      flush()
      flush()
      expect(surfaceNavigationRequests()).toBe(start + 4)
      dispose()
    })
  })

  it("routes the sidebar Back action through the settings return command", () => {
    createRoot((dispose) => {
      runWithOwner(null, () => {
        useSurfaceCoordinator().returnFromSettings()
      })
      flush()
      flush()
      expect(mocks.returnFromSettings).toHaveBeenCalledOnce()
      dispose()
    })
  })

  it("answers a Settings request held by setup without leaving the setup chat", () => {
    createRoot((dispose) => {
      const surfaces = useSurfaceCoordinator()
      // The setup chat is Main's unsent draft.
      runWithOwner(null, () => surfaces.openNewChat())
      flush()
      flush()
      expect(pendingAgentThread()?.agentId).toBe("main")
      runWithOwner(null, () => setSettingsHeld(true))
      flush()
      mocks.requestSettings.mockClear()
      try {
        runWithOwner(null, () => surfaces.openSettings("apps"))
        flush()
        flush()
        // Answered (the hold says when Settings opens), and the draft stays:
        // without it Home showed its dashboard instead (DITTO-2778).
        expect(mocks.requestSettings).toHaveBeenCalledWith("apps")
        expect(pendingAgentThread()?.agentId).toBe("main")
      } finally {
        runWithOwner(null, () => setSettingsHeld(false))
        flush()
      }
      // Control: not held, opening Settings leaves the draft, as it always has.
      runWithOwner(null, () => surfaces.openSettings("apps"))
      flush()
      flush()
      expect(pendingAgentThread()).toBeNull()
      dispose()
    })
  })

  it("allows explicit Billing after consent while keeping generic Cmd+, and pre-consent Billing held", () => {
    createRoot((dispose) => {
      const surfaces = useSurfaceCoordinator()
      runWithOwner(null, () => surfaces.openNewChat())
      flush()
      flush()
      expect(pendingAgentThread()?.agentId).toBe("main")

      // Pre-consent: Billing stays held and does not leave the setup chat.
      runWithOwner(null, () => setSettingsHeld(true, { awaitingConsent: true }))
      flush()
      mocks.requestSettings.mockClear()
      try {
        runWithOwner(null, () => surfaces.openSettings("usage"))
        flush()
        flush()
        expect(mocks.requestSettings).toHaveBeenCalledWith("usage")
        expect(pendingAgentThread()?.agentId).toBe("main")

        // Post-consent: generic openSettings() (Cmd+,) stays held with no tab,
        // so a remembered `usage` last-tab cannot bypass the hold.
        runWithOwner(null, () => setSettingsHeld(true))
        flush()
        mocks.requestSettings.mockClear()
        runWithOwner(null, () => surfaces.openSettings())
        flush()
        flush()
        expect(mocks.requestSettings).toHaveBeenCalledExactlyOnceWith()
        expect(pendingAgentThread()?.agentId).toBe("main")

        // Post-consent: explicit Billing ("usage") leaves the draft and opens Settings.
        mocks.requestSettings.mockClear()
        runWithOwner(null, () => surfaces.openSettings("usage"))
        flush()
        flush()
        expect(mocks.requestSettings).toHaveBeenCalledExactlyOnceWith("usage")
        expect(pendingAgentThread()).toBeNull()
      } finally {
        runWithOwner(null, () => setSettingsHeld(false))
        flush()
      }
      dispose()
    })
  })

  it("starts new chats in the chosen agent and resets a generic new chat to Main Ditto", () => {
    createRoot((dispose) => {
      const surfaces = useSurfaceCoordinator()
      runWithOwner(null, () => {
        surfaces.openNewChat({ agentId: "research", agentName: "Research" })
      })
      flush()
      flush()
      expect(pendingAgentThread()).toEqual({
        agentId: "research",
        agentName: "Research",
      })
      runWithOwner(null, () => {
        surfaces.openNewChat()
      })
      flush()
      flush()
      expect(pendingAgentThread()?.agentId).toBe("main")
      runWithOwner(null, () => {
        surfaces.openMainAgent()
      })
      flush()
      flush()
      expect(pendingAgentThread()).toBeNull()
      dispose()
    })
  })

  it("signals a fresh draft reset when opening an explicit New Thread (DITTO-2586)", () => {
    createRoot((dispose) => {
      const surfaces = useSurfaceCoordinator()
      const before = pendingAgentThreadResetSeq()
      runWithOwner(null, () => {
        surfaces.openNewChat()
      })
      flush()
      expect(pendingAgentThreadResetSeq()).toBe(before)

      runWithOwner(null, () => {
        surfaces.openNewChat({ agentId: "main", agentName: "Main Ditto" })
      })
      flush()
      expect(pendingAgentThreadResetSeq()).toBe(before + 1)

      runWithOwner(null, () => {
        surfaces.openNewChat({ agentId: "main", agentName: "Main Ditto" })
      })
      flush()
      expect(pendingAgentThreadResetSeq()).toBe(before + 2)
      dispose()
    })
  })
  afterEach(() => {
    createRoot((dispose) => {
      const surfaces = useSurfaceCoordinator()
      runWithOwner(null, () => {
        surfaces.closeFriendSearch()
      })
      flush()
      runWithOwner(null, () => {
        surfaces.clearFriendSelection()
      })
      flush()
      runWithOwner(null, () => {
        surfaces.setFriendsSearchQuery("")
      })
      flush()
      dispose()
    })
    clearPendingAgentThread()
    setPersonalMainIsEmpty(false)
    flush()
    vi.clearAllMocks()
    mocks.activeThreadID = null
    mocks.sessions = []
    mocks.agents = []
    mocks.kgID = ""
    sessionStorage.clear()
    setCardSurfaceScope(`reset:${crypto.randomUUID()}`)
    flush()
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
        runWithOwner(null, () => {
          surfaces.openNewChat()
        })
        flush()
        flush()
        expect(pendingAgentThread()).toEqual({
          agentId: "main",
          agentName: expected,
          main: true,
        })
        runWithOwner(null, () => {
          surfaces.openNewChat({
            agentId: "research",
            agentName: "Explicit Research",
          })
        })
        flush()
        flush()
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
      runWithOwner(null, () => {
        surfaces.openNewChat()
      })
      flush()
      flush()
      expect(pendingAgentThread()?.agentName).toBe("Main Ditto")
      mocks.agents = [{ id: "main", name: "Renamed Main" }]
      runWithOwner(null, () => {
        surfaces.openNewChat()
      })
      flush()
      flush()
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
      runWithOwner(null, () => {
        surfaces.openMainAgent()
      })
      flush()
      flush()
      // Named with the space whose directory resolved it (DITTO-2802).
      expect(mocks.setActiveThreadId).toHaveBeenLastCalledWith(id, {
        resolvedIn: kgID,
      })
      flush()
      expect(pendingAgentThread()).toBeNull()
      runWithOwner(null, () => {
        surfaces.openNewChat()
      })
      flush()
      flush()
      expect(pendingAgentThread()).toEqual({
        agentId: id,
        agentName: "Design assistant",
        main: true,
      })
      // A persisted Main may have history, so its draft stays a child.
      flush()
      expect(surfaces.mainDraftWritesMain()).toBe(false)
      dispose()
    })
  })

  it("starts a Main draft for a virtual Space Main rather than opening its nonexistent thread", () => {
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
      runWithOwner(null, () => {
        surfaces.openMainAgent()
      })
      flush()
      flush()
      expect(mocks.setActiveThreadId).toHaveBeenLastCalledWith(null)
      flush()
      expect(mocks.requestMainAgent).not.toHaveBeenCalled()
      flush()
      expect(pendingAgentThread()).toEqual({
        agentId: id,
        agentName: "Design assistant",
        main: true,
      })
      // The first send writes this Main instead of creating a child beside it.
      flush()
      expect(surfaces.mainDraftWritesMain()).toBe(true)
      runWithOwner(null, () => {
        surfaces.openNewChat({ agentId: id, agentName: "Design assistant" })
      })
      flush()
      flush()
      expect(surfaces.mainDraftWritesMain()).toBe(false)
      dispose()
    })
  })

  it("keeps an unknown Space Main as an alias for backend-resolved child creation", () => {
    mocks.kgID = "app_design_owner"
    createRoot((dispose) => {
      const surfaces = useSurfaceCoordinator()
      runWithOwner(null, () => {
        surfaces.openMainAgent()
      })
      flush()
      flush()
      expect(pendingAgentThread()).toEqual({
        agentId: "main",
        agentName: "Main Ditto",
        main: true,
      })
      flush()
      expect(mocks.requestMainAgent).not.toHaveBeenCalled()
      flush()
      expect(surfaces.mainDraftWritesMain()).toBe(true)
      dispose()
    })
  })

  it("opens Ditto as Main's empty Home draft that continues Main, creating nothing", () => {
    createRoot((dispose) => {
      const surfaces = useSurfaceCoordinator()
      runWithOwner(null, () => {
        surfaces.openMainChat()
      })
      flush()
      flush()
      // The new-chat screen, not Main's history and not a thread.
      expect(mocks.requestNewChat).toHaveBeenCalledOnce()
      expect(mocks.requestMainAgent).not.toHaveBeenCalled()
      expect(mocks.setActiveThreadId).toHaveBeenLastCalledWith(null)
      expect(pendingAgentThread()).toEqual({
        agentId: "main",
        agentName: "Main Ditto",
        main: true,
        continueMain: true,
      })
      // Its send goes to personal Main (the `null` alias), not a child.
      flush()
      expect(surfaces.mainDraftMainThread()).toBeNull()
      dispose()
    })
  })

  it("writes personal Main from its draft only once Main's feed settled empty", () => {
    createRoot((dispose) => {
      const surfaces = useSurfaceCoordinator()
      runWithOwner(null, () => {
        surfaces.openNewChat()
      })
      flush()
      // Unknown history keeps the child-thread draft of an established Main.
      flush()
      expect(surfaces.mainDraftWritesMain()).toBe(false)
      runWithOwner(null, () => {
        setPersonalMainIsEmpty(true)
      })
      flush()
      flush()
      expect(surfaces.mainDraftWritesMain()).toBe(true)
      // An explicit New Thread on Main Ditto always creates a child.
      runWithOwner(null, () => {
        surfaces.openNewChat({ agentId: "main", agentName: "Main Ditto" })
      })
      flush()
      flush()
      expect(surfaces.mainDraftWritesMain()).toBe(false)
      // Personal emptiness never speaks for a Space's Main.
      runWithOwner(null, () => {
        surfaces.openNewChat()
      })
      flush()
      mocks.kgID = "app_design_owner"
      mocks.agents = [
        ChatAgentSchema.parse({
          id: "main",
          mainThreadId: "main",
          kgId: "app_design_owner",
          name: "Main Ditto",
        }),
      ]
      flush()
      expect(surfaces.mainDraftWritesMain()).toBe(false)
      dispose()
    })
  })

  it("names the Main thread a Main draft falls back to", () => {
    createRoot((dispose) => {
      const surfaces = useSurfaceCoordinator()
      // No draft: nothing to place.
      flush()
      expect(surfaces.mainDraftMainThread()).toBeUndefined()
      // Personal Main is the feed with no session id.
      runWithOwner(null, () => {
        surfaces.openNewChat()
      })
      flush()
      flush()
      expect(surfaces.mainDraftMainThread()).toBeNull()
      // An explicit New Thread is not a Main draft.
      runWithOwner(null, () => {
        surfaces.openNewChat({ agentId: "main", agentName: "Main Ditto" })
      })
      flush()
      flush()
      expect(surfaces.mainDraftMainThread()).toBeUndefined()
      dispose()
    })
  })

  it("names a persisted Space Main by its id and leaves a virtual one to its first send", () => {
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
      runWithOwner(null, () => {
        surfaces.openNewChat()
      })
      flush()
      flush()
      expect(surfaces.mainDraftMainThread()).toBe(id)
      // An unknown Space Main has no row yet: its first send creates it.
      mocks.agents = []
      runWithOwner(null, () => {
        surfaces.openNewChat()
      })
      flush()
      flush()
      expect(surfaces.mainDraftMainThread()).toBeUndefined()
      dispose()
    })
  })

  it("opens a thread through one ordered command", () => {
    createRoot((dispose) => {
      const surfaces = useSurfaceCoordinator()
      runWithOwner(null, () => {
        surfaces.openThread("thread-42")
      })
      flush()

      flush()
      expect(mocks.setActiveThreadId).toHaveBeenCalledWith("thread-42")
      flush()
      expect(mocks.requestMainAgent).toHaveBeenCalledOnce()
      flush()
      expect(mocks.setActiveThreadId.mock.invocationCallOrder[0]).toBeLessThan(
        mocks.requestMainAgent.mock.invocationCallOrder[0]
      )
      dispose()
    })
  })

  it("clears the active thread on openChatDirectory without selecting Main", () => {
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
      runWithOwner(null, () => {
        surfaces.openChatDirectory()
      })
      flush()
      expect(mocks.setActiveThreadId).toHaveBeenLastCalledWith(null)
      expect(mocks.requestNewChat).toHaveBeenCalledOnce()
      expect(mocks.requestMainAgent).not.toHaveBeenCalled()
      expect(pendingAgentThread()).toBeNull()
      dispose()
    })
  })

  it("stays draft-free for a virtual Main on default launch", () => {
    mocks.kgID = "app_design_owner"
    createRoot((dispose) => {
      const surfaces = useSurfaceCoordinator()
      runWithOwner(null, () => {
        surfaces.openMainLaunch()
      })
      flush()
      expect(mocks.setActiveThreadId).toHaveBeenLastCalledWith(null)
      expect(mocks.requestNewChat).toHaveBeenCalledOnce()
      expect(mocks.requestMainAgent).not.toHaveBeenCalled()
      expect(pendingAgentThread()).toBeNull()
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
      runWithOwner(null, () => {
        surfaces.openThread("card-4")
      })
      flush()

      // The Cards surface hosts notifications now; threads never open there.
      flush()
      expect(cardSurfaceView()).toBe("chat")
      flush()
      expect(mocks.setActiveThreadId).toHaveBeenCalledWith("card-4")
      dispose()
    })
  })

  it("hydrates tabbed views without exposing ordering to the URL adapter", () => {
    createRoot((dispose) => {
      const surfaces = useSurfaceCoordinator()
      runWithOwner(null, () => {
        surfaces.applyView({
          surface: "settings",
          threadId: null,
          settingsTab: "storage",
          memoriesTab: null,
        })
      })
      flush()
      runWithOwner(null, () => {
        surfaces.applyView({
          surface: "memories",
          threadId: null,
          settingsTab: null,
          memoriesTab: "subjects",
        })
      })
      flush()

      flush()
      expect(mocks.requestSettings).toHaveBeenCalledWith("storage")
      flush()
      expect(mocks.requestSettings).toHaveBeenCalledOnce()
      flush()
      expect(mocks.setMemoriesTab).toHaveBeenCalledWith("subjects")
      flush()
      expect(mocks.requestMemories).toHaveBeenCalledOnce()
      dispose()
    })
  })

  it("maps primary Files navigation to the canonical Files command", () => {
    createRoot((dispose) => {
      const surfaces = useSurfaceCoordinator()
      runWithOwner(null, () => {
        surfaces.openPrimary("files")
      })
      flush()

      flush()
      expect(mocks.requestFiles).toHaveBeenCalledWith({
        workspaceId: null,
        view: "recents",
        navigation: "browse",
      })
      dispose()
    })
  })

  it("opens Add friend atomically over Friends and preserves the search draft", () => {
    createRoot((dispose) => {
      const surfaces = useSurfaceCoordinator()
      runWithOwner(null, () => {
        surfaces.setFriendsSearchQuery("sam")
      })
      flush()
      runWithOwner(null, () => {
        surfaces.openFriend(42)
      })
      flush()
      runWithOwner(null, () => {
        showCards({ threadId: "return-thread", surface: "chat" })
      })
      flush()
      const states: Array<[boolean, number | null, string]> = []
      createEffect(
        () =>
          [
            surfaces.friendSearchOpen(),
            surfaces.selectedFriendshipId(),
            cardSurfaceView(),
          ] as [boolean, number | null, string],
        (state) => {
          runWithOwner(null, () => {
            states.push(state)
          })
          flush()
        }
      )

      runWithOwner(null, () => {
        mocks.requestFriends.mockClear()
      })
      flush()
      runWithOwner(null, () => {
        surfaces.openFriendSearch()
      })
      flush()

      flush()
      expect(states).toEqual([
        [false, 42, "cards"],
        [true, null, "chat"],
      ])
      flush()
      expect(mocks.requestFriends).toHaveBeenCalledOnce()
      flush()
      expect(surfaces.friendsSearchQuery()).toBe("sam")
      runWithOwner(null, () => {
        surfaces.closeFriendSearch()
      })
      flush()
      flush()
      expect(surfaces.friendSearchOpen()).toBe(false)
      flush()
      expect(surfaces.friendsSearchQuery()).toBe("sam")
      flush()
      expect(mocks.requestFriends).toHaveBeenCalledOnce()
      dispose()
    })
  })

  it.each([
    "openNewChat",
    "openChatDirectory",
    "openMainAgent",
    "openFiles",
    "openFriends",
    "openSettings",
    "openArchive",
    "openMemories",
    "openAgentTasks",
    "openTemporaryChats",
  ] as const)(
    "%s dismisses Add friend without clearing its draft",
    (command) => {
      createRoot((dispose) => {
        const surfaces = useSurfaceCoordinator()
        runWithOwner(null, () => {
          surfaces.setFriendsSearchQuery("sam")
        })
        flush()
        runWithOwner(null, () => {
          surfaces.openFriendSearch()
        })
        flush()
        runWithOwner(null, () => {
          surfaces[command]()
        })
        flush()
        flush()
        expect(surfaces.friendSearchOpen()).toBe(false)
        flush()
        expect(surfaces.friendsSearchQuery()).toBe("sam")
        dispose()
      })
    }
  )

  it("dismisses Add friend when opening a thread or a selected friend", () => {
    createRoot((dispose) => {
      const surfaces = useSurfaceCoordinator()
      runWithOwner(null, () => {
        surfaces.openFriendSearch()
      })
      flush()
      runWithOwner(null, () => {
        surfaces.openThread("thread-42")
      })
      flush()
      flush()
      expect(surfaces.friendSearchOpen()).toBe(false)
      runWithOwner(null, () => {
        surfaces.openFriendSearch()
      })
      flush()
      runWithOwner(null, () => {
        surfaces.openFriend(42)
      })
      flush()
      flush()
      expect(surfaces.friendSearchOpen()).toBe(false)
      flush()
      expect(surfaces.selectedFriendshipId()).toBe(42)
      dispose()
    })
  })

  it("keeps Add friend underneath the remote browser overlay", () => {
    createRoot((dispose) => {
      const surfaces = useSurfaceCoordinator()
      runWithOwner(null, () => {
        surfaces.openFriendSearch()
      })
      flush()
      runWithOwner(null, () => {
        surfaces.openBrowser()
      })
      flush()
      flush()
      expect(mocks.requestBrowser).toHaveBeenCalledOnce()
      flush()
      expect(surfaces.friendSearchOpen()).toBe(true)
      dispose()
    })
  })

  it("routes the Temporary destination to the Temporary Chats surface", () => {
    createRoot((dispose) => {
      const surfaces = useSurfaceCoordinator()
      runWithOwner(null, () => {
        surfaces.openPrimary("temporary")
      })
      flush()

      flush()
      expect(mocks.requestTemporaryChats).toHaveBeenCalledOnce()
      dispose()
    })
  })
  it("Settings opens its remembered page", () => {
    createRoot((dispose) => {
      runWithOwner(null, () => {
        useSurfaceCoordinator().openSettings()
      })
      flush()
      flush()
      expect(mocks.requestSettings).toHaveBeenCalledWith("preferences")
      dispose()
    })
  })

  it("opens a former Customize page and Archive through their owner commands", () => {
    createRoot((dispose) => {
      const surfaces = useSurfaceCoordinator()
      runWithOwner(null, () => {
        surfaces.openSettings("agents")
      })
      flush()
      runWithOwner(null, () => {
        surfaces.openArchive()
      })
      flush()
      flush()
      expect(mocks.requestSettings).toHaveBeenCalledWith("agents")
      flush()
      expect(mocks.requestArchive).toHaveBeenCalledOnce()
      dispose()
    })
  })

  it("opens a legacy /ai view in Settings (DITTO-2472)", () => {
    createRoot((dispose) => {
      const surfaces = useSurfaceCoordinator()
      runWithOwner(null, () => {
        surfaces.applyView({
          surface: "settings",
          threadId: null,
          settingsTab: "models",
          memoriesTab: null,
        })
      })
      flush()
      flush()
      expect(mocks.requestSettings).toHaveBeenCalledWith("models")
      dispose()
    })
  })

  it.each([
    "openMainAgent",
    "openFiles",
    "openFriends",
    "openFriendSearch",
    "openSettings",
    "openArchive",
    "openMemories",
    "openAgentTasks",
    "openTemporaryChats",
  ] as const)("%s abandons an unsent agent destination", (command) => {
    createRoot((dispose) => {
      runWithOwner(null, () => {
        startNewAgentThread({ agentId: "research", agentName: "Research" })
      })
      flush()
      runWithOwner(null, () => {
        useSurfaceCoordinator()[command]()
      })
      flush()
      flush()
      expect(pendingAgentThread()).toBeNull()
      dispose()
    })
  })

  it("leaves an active personal PR thread for Main Ditto when opening Chats", () => {
    mocks.activeThreadID = "pr-thread-99"
    mocks.agents = [{ id: "main", name: "Ditto", mainThreadId: "main-1" }]
    createRoot((dispose) => {
      const surfaces = useSurfaceCoordinator()
      runWithOwner(null, () => {
        setActivePersonalPRThreadId("pr-thread-99")
      })
      flush()
      vi.clearAllMocks()
      try {
        runWithOwner(null, () => {
          surfaces.openPrimary("chats")
        })
        flush()
        flush()
        expect(mocks.setActiveThreadId).toHaveBeenCalledWith("main-1", {
          resolvedIn: "",
        })
        expect(mocks.requestMainAgent).toHaveBeenCalledOnce()
      } finally {
        runWithOwner(null, () => {
          setActivePersonalPRThreadId(null)
        })
        flush()
        dispose()
      }
    })
  })
})

describe("surface navigation transaction", () => {
  it.each([
    "thread",
    "new",
    "main",
    "files",
    "friend",
    "temporary",
    "settings",
    "settings-models",
    "settings-apps",
    "archive",
    "memories",
    "tasks",
    "primary",
    "view",
  ])(
    "leaves every previous selection intact when %s is canceled",
    async (destination) => {
      const { registerSurfaceLeaveGuard } =
        await import("@/lib/surfaceLeaveGuard")
      let resolve!: (allowed: boolean) => void
      const pending = new Promise<boolean>((done) => {
        resolve = done
      })
      const dispose = createRoot((dispose) => {
        const surfaces = useSurfaceCoordinator()
        runWithOwner(null, () => {
          surfaces.openFriendSearch()
        })
        flush()
        runWithOwner(null, () => {
          startNewAgentThread({ agentId: "unsent", agentName: "Unsent" })
        })
        flush()
        runWithOwner(null, () => {
          showCards({ threadId: "before", surface: "chat" })
        })
        flush()
        vi.clearAllMocks()
        const unregister = registerSurfaceLeaveGuard({
          shouldBlock: () => true,
          beforeLeave: () => pending,
        })
        const actions: Record<string, () => void> = {
          thread: () => surfaces.openThread("after"),
          new: () => surfaces.openNewChat(),
          main: () => surfaces.openMainAgent(),
          files: () => surfaces.openFiles({ workspaceId: "after" }),
          friend: () => surfaces.openFriend(99),
          temporary: () => surfaces.openTemporaryChats({ focus: true }),
          settings: () => surfaces.openSettings("general"),
          "settings-models": () => surfaces.openSettings("models"),
          "settings-apps": () => surfaces.openSettings("apps"),
          archive: () => surfaces.openArchive(),
          memories: () => surfaces.openMemories("subjects"),
          tasks: () => surfaces.openAgentTasks(),
          primary: () => surfaces.openPrimary("chats"),
          view: () =>
            surfaces.applyView({
              surface: "chat",
              threadId: "after",
              settingsTab: null,
              memoriesTab: null,
            }),
        }
        runWithOwner(null, () => {
          actions[destination]()
        })
        flush()
        flush()
        expect(pendingAgentThread()?.agentId).toBe("unsent")
        flush()
        expect(surfaces.friendSearchOpen()).toBe(true)
        flush()
        expect(cardSurfaceView()).toBe("cards")
        flush()
        expect(mocks.setActiveThreadId).not.toHaveBeenCalled()
        flush()
        expect(mocks.requestMainAgent).not.toHaveBeenCalled()
        return { surfaces, dispose, unregister }
      })
      try {
        resolve(false)
        await pending
        flush()
        expect(pendingAgentThread()?.agentId).toBe("unsent")
        flush()
        expect(dispose.surfaces.friendSearchOpen()).toBe(true)
        flush()
        expect(cardSurfaceView()).toBe("cards")
        flush()
        expect(mocks.setActiveThreadId).not.toHaveBeenCalled()
      } finally {
        dispose.unregister()
        dispose.dispose()
        clearPendingAgentThread()
      }
    }
  )

  it("applies only the most recent complete destination after Save allows leaving", async () => {
    const { registerSurfaceLeaveGuard } =
      await import("@/lib/surfaceLeaveGuard")
    let resolve!: (allowed: boolean) => void
    const pending = new Promise<boolean>((done) => {
      resolve = done
    })
    const root = createRoot((dispose) => ({
      surfaces: useSurfaceCoordinator(),
      dispose,
    }))
    const beforeLeave = vi.fn(() => pending)
    const unregister = registerSurfaceLeaveGuard({
      shouldBlock: () => true,
      beforeLeave,
    })
    try {
      root.surfaces.openThread("discarded")
      root.surfaces.openNewChat({ agentId: "latest", agentName: "Latest" })
      flush()
      expect(beforeLeave).toHaveBeenCalledOnce()
      flush()
      expect(mocks.setActiveThreadId).not.toHaveBeenCalled()
      resolve(true)
      await pending
      flush()
      expect(mocks.setActiveThreadId).toHaveBeenCalledWith(null)
      flush()
      expect(mocks.setActiveThreadId).not.toHaveBeenCalledWith("discarded")
      flush()
      expect(pendingAgentThread()?.agentId).toBe("latest")
    } finally {
      unregister()
      root.dispose()
      clearPendingAgentThread()
    }
  })
})

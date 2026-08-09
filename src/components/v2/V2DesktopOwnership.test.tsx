import { fireEvent, render, screen, within } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import V2FilesSurface from "./V2FilesSurface"
import V2FriendsSurface from "./V2FriendsSurface"
import V2HomeSurface from "./V2HomeSurface"
import V2SearchSurface from "./V2SearchSurface"
import V2Shell from "./V2Shell"

const mocks = vi.hoisted(() => ({
  createArtifact: vi.fn(),
  focusMainInput: vi.fn(),
  isDesktop: vi.fn(() => true),
  requestAgentTasks: vi.fn(),
  requestFiles: vi.fn(),
  requestMainAgent: vi.fn(),
  openMemories: vi.fn(),
  requestNewChat: vi.fn(),
  requestSearch: vi.fn(),
  requestSettings: vi.fn(),
  requestThreadView: vi.fn(),
  setActiveThreadId: vi.fn(),
  selectFileCategory: vi.fn(),
  setFilesSurfaceSelection: vi.fn(),
  openFileArtifact: vi.fn(),
  searchArtifacts: [] as Array<Record<string, unknown>>,
  searchQuery: "",
  searchFilter: "all",
  setMessage: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
  settingsTab: "general",
}))

vi.mock("@/components/appearance-provider", () => ({
  useAppearance: () => ({
    appearance: () => ({ theme: "dark" }),
    setAppearance: vi.fn(),
  }),
}))

vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => mocks.isDesktop,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ displayName: "Alan", email: "alan@example.com" }),
    signOut: vi.fn(),
  }),
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({
    data: { balance: 2_500_000_000, firstName: "Alan" },
    isLoading: false,
    isPending: false,
  }),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    sessions: () => [],
    setActiveThreadId: mocks.setActiveThreadId,
  }),
}))

vi.mock("@/hooks/useHippiusStorage", () => ({
  useHippiusStorage: () => ({
    data: { configured: false, enabled: false },
    isError: false,
    isLoading: false,
    isPending: false,
  }),
}))

vi.mock("@/hooks/useAgentArtifacts", () => {
  const emptyQuery = () => ({
    data: { pages: [{ items: [] }] },
    isError: false,
    isLoading: false,
    isPending: false,
  })
  const mutation = () => ({
    isPending: false,
    mutate: vi.fn(),
    mutateAsync: mocks.createArtifact,
  })
  return {
    ALL_AGENT_ARTIFACTS_ID: "all",
    useAgentArtifactRead: emptyQuery,
    useAgentArtifactShare: emptyQuery,
    useAgentArtifactsInfinite: () => ({
      ...emptyQuery(),
      data: { pages: [{ items: mocks.searchArtifacts }] },
    }),
    useAgentProjects: () => ({
      data: [],
      isError: false,
      isLoading: false,
      isPending: false,
    }),
    useCreateAgentArtifact: mutation,
    useGrantShareAccess: mutation,
    usePublishAgentArtifactShare: mutation,
    useRevokeShareAccess: mutation,
    useShareAccessList: emptyQuery,
    useUnpublishAgentArtifactShare: mutation,
    useUpdateAgentArtifactContent: mutation,
  }
})

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))

vi.mock("@/hooks/useFriends", () => {
  const emptyQuery = () => ({
    data: [],
    isError: false,
    isLoading: false,
    isPending: false,
  })
  const mutation = () => ({ isPending: false, mutate: vi.fn() })
  return {
    useAcceptFriendRequest: mutation,
    useFriendRequests: emptyQuery,
    useFriends: emptyQuery,
    useRemoveFriend: mutation,
    useSendFriendRequest: mutation,
    useUserSearch: emptyQuery,
  }
})

vi.mock("@/hooks/useHomeScreen", () => ({
  mainSurface: () => "files",
  memoriesTab: () => "subjects",
  requestAgentTasks: mocks.requestAgentTasks,
  requestFiles: mocks.requestFiles,
  requestMainAgent: mocks.requestMainAgent,
  requestNewChat: mocks.requestNewChat,
  requestSearch: mocks.requestSearch,
  requestSettings: mocks.requestSettings,
  requestThreadView: mocks.requestThreadView,
  settingsSurfaceTab: () => mocks.settingsTab,
  setSettingsSurfaceTab: (tab: string) => {
    mocks.settingsTab = tab
    mocks.setSettingsSurfaceTab(tab)
  },
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeatures: () => ({
    data: {
      features: {
        apps: true,
        companies: true,
        dedicated_graphs: true,
      },
    },
    isLoading: false,
    isPending: false,
  }),
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    friendsView: () => "contacts",
    selectedFriendshipId: () => null,
    searchQuery: () => mocks.searchQuery,
    searchFilter: () => mocks.searchFilter,
    searchFocusRequest: () => 0,
    setSearchQuery: (value: string) => {
      mocks.searchQuery = value
    },
    setSearchFilter: (value: string) => {
      mocks.searchFilter = value
    },
    openAgentTasks: mocks.requestAgentTasks,
    openFiles: mocks.requestFiles,
    clearFriendSelection: vi.fn(),
    openFriend: vi.fn(),
    openFriends: vi.fn(),
    openMainAgent: mocks.requestMainAgent,
    openMemories: mocks.openMemories,
    openNewChat: mocks.requestNewChat,
    openSearch: mocks.requestSearch,
    openSettings: mocks.requestSettings,
    openThread: mocks.requestThreadView,
  }),
}))

vi.mock("@/hooks/useWorkspaceDirectory", () => ({
  useWorkspaceDirectory: () => ({
    activeWorkspace: () => ({ alias: "main" }),
    error: () => null,
    isPending: () => false,
    selectWorkspace: vi.fn(),
    workspaces: () => [
      {
        alias: "main",
        kgID: "",
        isMain: true,
        appID: "",
        canRead: true,
        canWrite: true,
        name: "",
        owned: false,
      },
    ],
  }),
}))

vi.mock("./V2FilesDirectory", () => ({
  useV2FilesDirectory: () => ({
    view: () => "list",
    category: () => "docs",
    selectedArtifact: () => null,
    query: () => "",
    setQuery: vi.fn(),
    artifacts: () => [],
    projects: () => [],
    categoryLabel: () => "Docs",
    categoryPending: () => false,
    categoryError: () => false,
    categoryEmpty: () => true,
    openingProject: () => null,
    projectError: () => "",
    storageDetail: () => "Not connected",
    storageStatus: () => "DittoStorage not connected",
    sourceFilter: () => "all",
    sort: () => "date",
    sourceFilterLabel: () => "",
    createPending: () => false,
    showList: vi.fn(),
    showCreate: vi.fn(),
    selectCategory: mocks.selectFileCategory,
    selectSourceFilter: vi.fn(),
    selectSort: vi.fn(),
    openArtifact: mocks.openFileArtifact,
    openProject: vi.fn(),
    createDocument: vi.fn(),
    openUploadPicker: vi.fn(),
  }),
}))

vi.mock("@/contexts/ComposeContext", () => ({
  useComposeContext: () => ({
    focusMainInput: mocks.focusMainInput,
    setMessage: mocks.setMessage,
  }),
}))

vi.mock("@/hooks/useFilesSurfaceSelection", () => ({
  setFilesSurfaceSelection: mocks.setFilesSurfaceSelection,
}))

vi.mock("@/hooks/useAgentJobs", () => ({
  useRunningJobCount: () => ({ count: () => 0 }),
}))

vi.mock("./V2WorkspaceStrip", () => ({
  default: () => <div>Workspace switcher</div>,
}))

vi.mock("./V2ActivityIsland", () => ({
  default: () => <div aria-hidden="true" />,
}))

vi.mock("./V2ThreadList", () => ({
  default: () => <section aria-label="Chats">Chat directory</section>,
}))

function installMobileFolderCarouselHarness(initiallyReady = true): {
  flushAnimationFrame: () => void
  flushAnimationFrames: () => void
  pendingAnimationFrames: () => number
  restore: () => void
  scrollTo: ReturnType<typeof vi.fn>
  setLayoutReady: (ready: boolean) => void
} {
  const animationFrames = new Map<number, FrameRequestCallback>()
  let animationFrameId = 0
  let layoutReady = initiallyReady

  vi.stubGlobal(
    "requestAnimationFrame",
    vi.fn((callback: FrameRequestCallback) => {
      animationFrameId += 1
      animationFrames.set(animationFrameId, callback)
      return animationFrameId
    })
  )
  vi.stubGlobal(
    "cancelAnimationFrame",
    vi.fn((frameId: number) => animationFrames.delete(frameId))
  )
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe(): void {}
      disconnect(): void {}
    }
  )
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
  )

  const descriptors = {
    clientWidth: Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "clientWidth"
    ),
    offsetLeft: Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "offsetLeft"
    ),
    offsetWidth: Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "offsetWidth"
    ),
    onscrollend: Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "onscrollend"
    ),
    scrollTo: Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "scrollTo"
    ),
  }
  const scrollTo = vi.fn(function (
    this: HTMLElement,
    options: ScrollToOptions
  ): void {
    this.scrollLeft = options.left ?? this.scrollLeft
  })

  Object.defineProperties(HTMLElement.prototype, {
    clientWidth: {
      configurable: true,
      get(this: HTMLElement): number {
        return this.matches(".v2-storage-folder-rail") ? 360 : 0
      },
    },
    offsetLeft: {
      configurable: true,
      get(this: HTMLElement): number {
        if (!layoutReady) return 0
        const copy = Number(this.dataset.v2FolderCopy)
        const index = Number(this.dataset.v2FolderIndex)
        return Number.isFinite(copy) && Number.isFinite(index)
          ? (copy * 6 + index) * 120
          : 0
      },
    },
    offsetWidth: {
      configurable: true,
      get(this: HTMLElement): number {
        return layoutReady && this.matches("[data-v2-folder-copy]") ? 120 : 0
      },
    },
    onscrollend: {
      configurable: true,
      value: null,
      writable: true,
    },
    scrollTo: {
      configurable: true,
      value: scrollTo,
    },
  })

  const flushAnimationFrame = (): void => {
    const pending = [...animationFrames.entries()]
    animationFrames.clear()
    pending.forEach(([, callback]) => callback(performance.now()))
  }

  return {
    flushAnimationFrame,
    flushAnimationFrames: () => {
      let remaining = 120
      while (animationFrames.size > 0 && remaining > 0) {
        flushAnimationFrame()
        remaining -= 1
      }
    },
    pendingAnimationFrames: () => animationFrames.size,
    restore: () => {
      Object.entries(descriptors).forEach(([property, descriptor]) => {
        if (descriptor) {
          Object.defineProperty(HTMLElement.prototype, property, descriptor)
        } else {
          delete (HTMLElement.prototype as unknown as Record<string, unknown>)[
            property
          ]
        }
      })
      vi.unstubAllGlobals()
    },
    scrollTo,
    setLayoutReady: (ready: boolean) => {
      layoutReady = ready
    },
  }
}

describe("V2 desktop content ownership", () => {
  afterEach(() => {
    mocks.searchQuery = ""
    mocks.searchFilter = "all"
    mocks.searchArtifacts = []
    mocks.isDesktop.mockReturnValue(true)
    mocks.settingsTab = "general"
    vi.clearAllMocks()
  })

  it("keeps the Friends directory out of the desktop main pane", () => {
    render(() => <V2FriendsSurface />)

    expect(
      screen.getByRole("heading", { name: "Friend details" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("heading", { name: "Choose a friend" })
    ).toBeInTheDocument()
    expect(
      screen.getByText(/Select someone in the sidebar/)
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("searchbox", { name: "Search friends" })
    ).not.toBeInTheDocument()
  })

  it("keeps file rows out of the desktop main pane while exposing folders", () => {
    render(() => <V2Shell chatFeed={<V2FilesSurface />} />)

    expect(
      screen.getByRole("heading", { name: "Files and folders" })
    ).toBeInTheDocument()
    expect(screen.getAllByRole("button", { name: "Create" })).toHaveLength(1)
    expect(
      screen.getByRole("button", { name: "Open Images folder" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Open Recents folder" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Open Memories folder" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Open Docs folder" })
    ).toHaveAttribute("aria-pressed", "true")
    const main = screen.getByRole("main")
    expect(
      within(main).queryByRole("searchbox", { name: "Search files" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("searchbox", { name: "Search files" })
    ).not.toBeInTheDocument()
    expect(
      within(main).queryByRole("navigation", { name: "File categories" })
    ).not.toBeInTheDocument()
  })

  it("restores the real workspace selector on the mobile Files surface", async () => {
    mocks.isDesktop.mockReturnValue(false)

    const { container } = render(() => (
      <V2Shell chatFeed={<V2FilesSurface />} />
    ))

    expect(screen.getByText("Workspace switcher")).toBeInTheDocument()
    expect(screen.queryByText("DittoStorage")).not.toBeInTheDocument()
    const filterButton = screen.getByRole("button", {
      name: "Filter and sort files. Source: All files. Sort: Date",
    })
    expect(
      screen
        .getByRole("button", { name: "Add file" })
        .querySelector('[data-v2-icon="doc-plus"]')
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("navigation", { name: "Files or Memories" })
    ).not.toBeInTheDocument()
    expect(filterButton).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Open Images folder" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Open Memories folder" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Open Docs folder" })
    ).toHaveAttribute("aria-pressed", "true")
    expect(
      screen.getByRole("region", { name: "Folders carousel" })
    ).toHaveAttribute("aria-roledescription", "carousel")
    expect(container.querySelectorAll("[data-v2-folder-copy]")).toHaveLength(30)
    expect(
      screen
        .getAllByRole("button", { name: /Open .+ folder/ })
        .map((button) => button.getAttribute("aria-label"))
    ).toEqual([
      "Open Recents folder",
      "Open Memories folder",
      "Open Images folder",
      "Open Audio folder",
      "Open Docs folder",
      "Open Projects folder",
    ])
    const filesHeading = screen.getByRole("heading", { name: "Docs" })
    expect(filesHeading.closest(".v2-storage-files-tray")).toBeInTheDocument()
    expect(screen.getByText("All files")).toBeInTheDocument()

    const profileTrigger = screen.getByRole("button", {
      name: "Open sidebar",
    })
    expect(profileTrigger).toHaveAttribute("aria-haspopup", "dialog")
    await fireEvent.click(profileTrigger)

    const sidebar = await screen.findByRole("dialog", {
      name: "Account and workspace sidebar",
    })
    const sidebarQueries = within(sidebar)
    expect(
      sidebarQueries.getByRole("button", { name: "Account" })
    ).toBeInTheDocument()
    expect(
      sidebarQueries.getByRole("button", { name: "Interface" })
    ).toBeInTheDocument()
    expect(
      sidebarQueries.getByRole("button", { name: "Usage" })
    ).toBeInTheDocument()
    expect(
      sidebarQueries.getByRole("button", { name: "Memory" })
    ).toBeInTheDocument()
    expect(
      sidebarQueries.getByRole("button", { name: "Danger Zone" })
    ).toBeInTheDocument()
    expect(sidebarQueries.queryByRole("region", { name: "Chats" })).toBeNull()
    expect(
      sidebarQueries.queryByRole("navigation", { name: "Primary navigation" })
    ).toBeNull()
  })

  it("renders the Memories folder inside Files instead of opening another surface", async () => {
    mocks.isDesktop.mockReturnValue(false)
    const carousel = installMobileFolderCarouselHarness()

    try {
      const { container } = render(() => <V2FilesSurface />)
      carousel.flushAnimationFrames()

      await fireEvent.click(
        screen.getByRole("button", { name: "Open Memories folder" })
      )

      expect(
        container.querySelector('[data-main-surface="files"]')
      ).toBeTruthy()
      expect(
        screen.getByRole("heading", { name: "Memories" })
      ).toBeInTheDocument()
      const graphFile = screen.getByRole("button", {
        name: "Open Your Graph",
      })
      expect(graphFile).toBeInTheDocument()
      expect(graphFile).not.toHaveClass("v2-storage-folder")
      expect(
        graphFile.querySelector(".v2-memory-file-thumbnail")
      ).toBeInTheDocument()
      expect(
        graphFile.querySelector(".v2-storage-folder-label")
      ).not.toBeInTheDocument()
      expect(mocks.openMemories).not.toHaveBeenCalled()
    } finally {
      carousel.restore()
    }
  })

  it("renders Memories contents in the desktop Files pane", async () => {
    render(() => <V2FilesSurface />)

    await fireEvent.click(
      screen.getByRole("button", { name: "Open Memories folder" })
    )

    expect(
      screen.getByRole("heading", { name: "Memories" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Open Your Graph" })
    ).toBeInTheDocument()
    expect(mocks.openMemories).not.toHaveBeenCalled()
  })

  it("centers the folder selected from the mobile carousel", async () => {
    mocks.isDesktop.mockReturnValue(false)
    const carousel = installMobileFolderCarouselHarness()

    try {
      render(() => <V2FilesSurface />)
      carousel.flushAnimationFrames()

      const rail = screen.getByRole("region", { name: "Folders carousel" })
      expect(rail.scrollLeft).toBe(1800)

      await fireEvent.click(
        screen.getByRole("button", { name: "Open Projects folder" })
      )

      expect(mocks.selectFileCategory).toHaveBeenCalledWith("projects")
      expect(carousel.scrollTo).toHaveBeenCalledWith(
        expect.objectContaining({ left: 1920 })
      )
    } finally {
      carousel.restore()
    }
  })

  it("initializes the mobile folder carousel without requiring a touch", () => {
    mocks.isDesktop.mockReturnValue(false)
    const carousel = installMobileFolderCarouselHarness(false)

    try {
      render(() => <V2FilesSurface />)
      const rail = screen.getByRole("region", { name: "Folders carousel" })

      carousel.flushAnimationFrame()
      carousel.setLayoutReady(true)
      expect(carousel.pendingAnimationFrames()).toBeGreaterThan(0)
      carousel.flushAnimationFrame()

      expect(rail).toHaveAttribute("data-v2-folder-carousel-ready", "true")
      expect(rail.scrollLeft).toBe(1800)
      expect(
        rail.querySelectorAll('[data-v2-folder-loop-layer="front"]')
      ).toHaveLength(3)

      rail.scrollLeft = 0
      expect(carousel.pendingAnimationFrames()).toBeGreaterThan(0)
      carousel.flushAnimationFrame()
      expect(rail.scrollLeft).toBe(1800)
    } finally {
      carousel.restore()
    }
  })

  it("does not fight hard-swipe momentum and settles back onto the center axis", async () => {
    mocks.isDesktop.mockReturnValue(false)
    const carousel = installMobileFolderCarouselHarness()

    try {
      render(() => <V2FilesSurface />)
      carousel.flushAnimationFrames()

      const rail = screen.getByRole("region", { name: "Folders carousel" })
      await fireEvent.pointerDown(rail)
      rail.scrollLeft = 2460
      await fireEvent.scroll(rail)
      carousel.flushAnimationFrame()

      expect(rail.scrollLeft).toBe(2460)

      rail.dispatchEvent(new Event("scrollend"))
      carousel.flushAnimationFrames()

      expect(rail.scrollLeft).toBe(1680)
      expect(mocks.selectFileCategory).toHaveBeenCalledWith("audio")
    } finally {
      carousel.restore()
    }
  })

  it("recenters after an edge swipe when native scrollend never fires", async () => {
    mocks.isDesktop.mockReturnValue(false)
    vi.useFakeTimers()
    const carousel = installMobileFolderCarouselHarness()

    try {
      render(() => <V2FilesSurface />)
      carousel.flushAnimationFrames()

      const rail = screen.getByRole("region", { name: "Folders carousel" })
      await fireEvent.pointerDown(rail)
      rail.scrollLeft = 0
      await fireEvent.scroll(rail)
      carousel.flushAnimationFrame()

      expect(rail.scrollLeft).toBe(0)
      expect(vi.getTimerCount()).toBeGreaterThan(0)

      vi.advanceTimersByTime(150)
      // Keep this assertion before RAF flushing: the fallback itself must
      // normalize the physical edge back into the canonical loop.
      expect(rail.scrollLeft).toBe(1440)
      carousel.flushAnimationFrames()

      expect(rail.scrollLeft).toBe(1440)
      expect(
        rail.querySelectorAll('[data-v2-folder-loop-layer="front"]')
      ).toHaveLength(3)
    } finally {
      vi.useRealTimers()
      carousel.restore()
    }
  })

  it("keeps a high-velocity horizontal wheel inside the canonical cycle", () => {
    mocks.isDesktop.mockReturnValue(false)
    vi.useFakeTimers()
    const carousel = installMobileFolderCarouselHarness()

    try {
      render(() => <V2FilesSurface />)
      carousel.flushAnimationFrames()

      const rail = screen.getByRole("region", { name: "Folders carousel" })
      const wheel = new WheelEvent("wheel", {
        bubbles: true,
        cancelable: true,
        deltaX: -2400,
        deltaY: 0,
      })
      rail.dispatchEvent(wheel)

      expect(wheel.defaultPrevented).toBe(true)
      expect(rail.scrollLeft).toBe(1560)

      vi.advanceTimersByTime(200)
      carousel.flushAnimationFrames()
      expect(rail.scrollLeft).toBe(1560)
      expect(
        rail.querySelectorAll('[data-v2-folder-loop-layer="front"]')
      ).toHaveLength(3)
    } finally {
      vi.useRealTimers()
      carousel.restore()
    }
  })

  it("keeps search controls in the sidebar and results in the main pane", () => {
    render(() => <V2SearchSurface />)

    const idleSearch = screen.getByRole("region", { name: "Search Ditto" })
    expect(
      within(idleSearch).getByText(
        "Find chats, Friends, and files available in this workspace."
      )
    ).toBeInTheDocument()
    expect(
      idleSearch.querySelector('[data-v2-icon="search"]')
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("searchbox", { name: "Search Ditto" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Cancel" })
    ).not.toBeInTheDocument()
  })

  it("uses the shared icon language for the mobile Search back action", () => {
    mocks.isDesktop.mockReturnValue(false)

    render(() => <V2SearchSurface />)

    expect(
      screen
        .getByRole("button", { name: "Back to chats" })
        .querySelector('[data-v2-icon="back"]')
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull()
  })

  it("opens a V2 file result through the shared Files directory", async () => {
    mocks.searchArtifacts = [
      {
        id: "artifact-1",
        agentId: "main",
        title: "Project brief",
        path: "Project brief.md",
        artifactType: "document",
        fileType: "md",
      },
    ]
    mocks.searchQuery = "project"
    render(() => <V2SearchSurface />)

    await screen.findByText("Project brief")
    await screen.getByText("Project brief").click()

    expect(mocks.openFileArtifact).toHaveBeenCalledWith(
      expect.objectContaining({ id: "artifact-1" })
    )
    expect(mocks.setFilesSurfaceSelection).not.toHaveBeenCalled()
  })

  it("does not repeat the workspace selector on the desktop chat canvas", () => {
    render(() => <V2HomeSurface />)

    expect(screen.queryByText("Workspace switcher")).not.toBeInTheDocument()
    expect(screen.getByText("What should Ditto work on?")).toBeInTheDocument()
    expect(
      screen.queryByText("Start with the work, not setup")
    ).not.toBeInTheDocument()
  })
})

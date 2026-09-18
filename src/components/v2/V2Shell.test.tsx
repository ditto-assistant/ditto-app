import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { createSignal, Show } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { showV2Chat } from "./v2CardSurfaceState"
import V2ProfileMenu from "./V2ProfileMenu"
import V2Shell from "./V2Shell"
import { type ChatAgent, ChatAgentSchema } from "@/api/chatAgents"
import { useV2ShellNavigation } from "./V2ShellNavigationContext"
import type { MobileChatNavigationRequest } from "./v2MobileChatNavigation"
import {
  clearPendingAgentThread,
  pendingAgentThread,
  startNewAgentThread,
} from "@/hooks/usePendingAgentThread"
import {
  rightPaneTab,
  rightSidebarOpen,
  setRightPaneTab,
  setRightSidebarOpen,
} from "@/hooks/useArtifactViewer"

const mocks = vi.hoisted(() => ({
  createHotkey: vi.fn(),
  isDesktop: true,
  mainSurface: "new-chat",
  activeThreadID: null as string | null,
  sessions: [] as Array<Record<string, unknown>>,
  agents: [] as ChatAgent[],
  openMainAgent: vi.fn(),
  openNewChat: vi.fn(),
  openPrimary: vi.fn(),
  openSettings: vi.fn(),
  openTemporaryChats: vi.fn(),
  openShortcutsModal: vi.fn(),
  previewTarget: null as {
    artifactId: string
    agentId: string
    artifact: null
  } | null,
  closeFilePreview: vi.fn(),
  openFiles: vi.fn(),
  openAgentTasks: vi.fn(),
  isPWA: false,
}))

const [isDesktopSignal, setIsDesktopSignal] = createSignal(true)
const [mainSurfaceTick, setMainSurfaceTick] = createSignal(0)
const setIsDesktop = (value: boolean): void => {
  mocks.isDesktop = value
  setIsDesktopSignal(value)
}
const setMainSurface = (value: string): void => {
  mocks.mainSurface = value
  setMainSurfaceTick((tick) => tick + 1)
}

// V2Shell registers global shortcuts. @tanstack/solid-hotkeys pulls in
// solid-store, whose dist ships raw .jsx that vitest externalises and Node
// cannot load — so every test whose subject imports it mocks the module, the
// same way GraphSwitcher, SendMessage, QuickSearch, and ComposeModal do.
// The menu reaches useAuth/useUser through its preference hook; the shell
// tests only care that the header renders it.
vi.mock("@/components/v2/V2ChatsSidebarMenu", () => ({
  V2ChatsSidebarMenu: () => <button aria-label="Chats sidebar options" />,
  default: () => <button aria-label="Chats sidebar options" />,
}))

vi.mock("@tanstack/solid-hotkeys", () => ({
  createHotkey: mocks.createHotkey,
}))

vi.mock("@/lib/platform", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/platform")>()),
  getPlatformInfo: () => ({ isMac: false, isPWA: mocks.isPWA }),
}))

vi.mock("@/components/QuickSearch", () => ({
  default: (props: {
    isOpen: boolean
    presentation?: "dialog" | "surface" | "header"
    onClose: () => void
    onDismiss?: () => void
  }) => {
    return (
      <Show when={props.isOpen}>
        <div
          class="v2-quick-search"
          classList={{ "is-header": props.presentation === "header" }}
          data-modal-root={props.presentation === "header" ? undefined : "true"}
          data-testid="quick-search-palette"
          data-presentation={props.presentation ?? "dialog"}
          role={props.presentation === "header" ? "search" : "dialog"}
          aria-label="Quick search"
        >
          <input aria-label="Search Ditto" />
          <button
            type="button"
            onClick={() => (props.onDismiss ?? props.onClose)()}
          >
            Close search
          </button>
          <button type="button" onClick={props.onClose}>
            Complete search selection
          </button>
        </div>
      </Show>
    )
  },
}))

vi.mock("@/components/v2/V2ActivityIsland", () => ({
  default: () => (
    <button
      type="button"
      aria-label="No cards available"
      data-testid="card-indicator"
    >
      Cards
    </button>
  ),
}))

vi.mock("@/components/connectors/ConnectorLogo", () => ({
  default: (props: { "aria-label"?: string }) => (
    <span
      role="img"
      aria-label={props["aria-label"]}
      data-testid="connector-logo"
    />
  ),
}))

vi.mock("@/components/v2/V2MobileSidebarWave", () => ({
  default: () => (
    <div
      class="v2-mobile-sidebar-wave is-ready"
      data-testid="v2-mobile-sidebar-wave"
      data-loop-duration="8000"
      aria-hidden="true"
    >
      <canvas class="v2-mobile-sidebar-wave-canvas" />
    </div>
  ),
}))

vi.mock("@/components/v2/V2CreateSheet", () => ({
  default: () => <button type="button">Create</button>,
}))

vi.mock("@/components/v2/V2FilesDirectory", () => ({
  useV2FilesDirectory: () => ({
    hasMoreFiles: () => false,
    loadingMoreFiles: () => false,
    loadMoreFiles: () => {},
    previewTarget: () => mocks.previewTarget,
    showList: mocks.closeFilePreview,
    noteOpenedArtifact: vi.fn(),
  }),
}))

vi.mock("@/components/v2/V2FilePreview", () => ({
  default: (props: { target: { artifactId: string }; onBack: () => void }) => (
    <article aria-label="Rendered file preview">
      <span>{props.target.artifactId}</span>
      <button type="button" onClick={props.onBack}>
        Back to files
      </button>
    </article>
  ),
}))

vi.mock("@/components/agent-tasks/AgentJobsList", () => ({
  AgentJobsList: () => (
    <section aria-label="Task queue">Task queue content</section>
  ),
}))

vi.mock("@/components/v2/V2ContextRightPane", () => ({
  default: () => (
    <aside aria-label="Context pane" role="complementary">
      <button
        type="button"
        role="tab"
        aria-selected={rightPaneTab() === "files"}
        onClick={() => setRightPaneTab("files")}
      >
        Files
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={rightPaneTab() === "agent-tasks"}
        onClick={() => setRightPaneTab("agent-tasks")}
      >
        Tasks
      </button>
      <button type="button" onClick={() => setRightSidebarOpen(false)}>
        Close context pane
      </button>
      <Show when={rightPaneTab() === "files"}>
        <article aria-label="Rendered file preview">
          <span>{mocks.previewTarget?.artifactId}</span>
          <button type="button" onClick={mocks.closeFilePreview}>
            Back to files
          </button>
        </article>
      </Show>
      <Show when={rightPaneTab() === "agent-tasks"}>
        <span>Task queue content</span>
      </Show>
    </aside>
  ),
}))

vi.mock("@/components/v2/V2SettingsButton", () => ({
  default: (props: { onNavigate?: () => void }) => (
    <button
      type="button"
      onClick={() => {
        mocks.openSettings()
        props.onNavigate?.()
      }}
    >
      Settings control
    </button>
  ),
}))

vi.mock("@/components/v2/V2SidebarContext", () => ({
  default: (props: { forceDestination?: "chats"; forceSettings?: boolean }) => (
    <section
      aria-label={
        props.forceSettings || mocks.mainSurface === "settings"
          ? "Settings sections"
          : props.forceDestination === "chats"
            ? "Chats"
            : "Sidebar context"
      }
    >
      {props.forceDestination === "chats" ? "Chats context" : "Sidebar context"}
    </section>
  ),
  V2SettingsSidebarContext: (props: {
    onSelectTab?: (tab: "general") => void
  }) => (
    <section aria-label="Settings sections">
      <button type="button" onClick={() => props.onSelectTab?.("general")}>
        Account
      </button>
    </section>
  ),
}))

vi.mock("@/components/v2/V2WorkspaceStrip", () => ({
  default: (props: {
    compact?: boolean
    iconOnly?: boolean
    presentation?: "dropdown" | "header-drawer"
    drawerOpen?: boolean
    onDrawerOpenChange?: (open: boolean) => void
  }) => (
    <div
      class="v2-workspace-context"
      classList={{
        "is-compact": !!props.compact,
        "is-header-drawer": props.presentation === "header-drawer",
      }}
    >
      <button
        type="button"
        class="v2-workspace-trigger"
        aria-label="Compact memory selector"
        aria-expanded={props.drawerOpen}
        onClick={() => props.onDrawerOpenChange?.(!props.drawerOpen)}
      >
        {props.iconOnly
          ? "Memory icon"
          : props.compact
            ? "Compact memory selector"
            : "Memory selector"}
      </button>
      {props.presentation === "header-drawer" && props.drawerOpen ? (
        <div role="menu" aria-label="Choose memory">
          Header memory drawer
        </div>
      ) : null}
    </div>
  ),
}))

vi.mock("@/components/modals/Settings/Settings", () => ({
  SettingsSurfaceContent: () => <div>Account settings detail</div>,
}))

vi.mock("@/components/v2/V2ThreadList", () => ({
  default: (props: { onNavigate?: () => void }) => (
    <section aria-label="Chats">
      <button type="button" onClick={props.onNavigate}>
        Saved chat
      </button>
    </section>
  ),
}))

vi.mock("@/components/v2/V2ChatContactsSidebar", () => ({
  default: (props: {
    onNavigate?: () => void
    navigationRequest?: MobileChatNavigationRequest
    detailContactId?: string
    detailsPresentation?: "nested" | "surface"
    onOpenDetails?: (contactId: string) => void
  }) => (
    <section aria-label="Dittos and chats">
      <Show
        when={props.detailContactId}
        fallback={
          <>
            <input
              type="search"
              aria-label="Search Dittos"
              data-v2-agent-search
              value="roadmap"
            />
            <output data-testid="chat-navigation-request">
              {JSON.stringify(props.navigationRequest)}
            </output>
            <button type="button" onClick={props.onNavigate}>
              Saved chat
            </button>
            <button
              type="button"
              onClick={() => props.onOpenDetails?.("app:whatsapp")}
            >
              Open WhatsApp details
            </button>
          </>
        }
      >
        {(contactId) => (
          <section
            aria-label={`${contactId()} chats`}
            data-details-presentation={props.detailsPresentation}
          >
            <h2>{contactId()}</h2>
            <button type="button" onClick={props.onNavigate}>
              Open contact chat
            </button>
          </section>
        )}
      </Show>
    </section>
  ),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({
      uid: "user-1",
      displayName: "Alan",
      email: "alan@example.com",
    }),
  }),
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({
    data: {
      balance: 2_500_000_000,
      email: "alan@example.com",
      firstName: "Alan",
      lastName: "Gothard",
      handle: "alan",
      username: "alan",
    },
    isLoading: false,
    isPending: false,
  }),
}))

vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => () => {
    isDesktopSignal()
    return mocks.isDesktop
  },
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  clearFileSuggestionReviewRequest: vi.fn(),
  fileSuggestionReviewRequest: () => null,
  mainSurface: () => {
    mainSurfaceTick()
    return mocks.mainSurface
  },
  settingsSurfaceTab: () => "general",
  settingsReturnSurface: () => "new-chat",
  requestFiles: vi.fn(),
  requestFriends: vi.fn(),
  requestNewChat: vi.fn(),
  requestTemporaryChats: vi.fn(),
  requestSettings: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => mocks.activeThreadID,
    sessions: () => mocks.sessions,
    sidebarAgents: () => mocks.agents,
    setActiveThreadId: vi.fn(),
  }),
}))

vi.mock("@/components/v2/V2ContactSheet", () => ({
  default: (props: { contactId: string }) => (
    <div
      role="dialog"
      aria-label="Contact details"
      data-contact-id={props.contactId}
    />
  ),
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openMainAgent: mocks.openMainAgent,
    openNewChat: mocks.openNewChat,
    openChatDirectory: mocks.openNewChat,
    openFiles: mocks.openFiles,
    openAgentTasks: mocks.openAgentTasks,
    openPrimary: mocks.openPrimary,
    openSettings: mocks.openSettings,
    openTemporaryChats: mocks.openTemporaryChats,
  }),
}))

// V2Shell owns the global shortcuts TopBar used to register, so it now reaches
// for the modal store. Mocked like every other hook here to keep this a shell
// layout test rather than dragging in the real modal graph.
vi.mock("@/hooks/useModal", () => ({
  ModalId: { keyboardShortcuts: 11 },
  useModal: () => ({ createOpenHandler: () => mocks.openShortcutsModal }),
}))

const firePointer = async (
  element: Element,
  type: "pointerdown" | "pointermove" | "pointerup",
  clientX: number,
  pointerId: number
): Promise<void> => {
  const event = new Event(type, { bubbles: true })
  Object.defineProperties(event, {
    button: { value: 0 },
    clientX: { value: clientX },
    pointerId: { value: pointerId },
  })
  await fireEvent(element, event)
}

const fireTouch = async (
  element: Element,
  type: "touchstart" | "touchmove" | "touchend" | "touchcancel",
  clientX: number,
  identifier: number,
  clientY = 0
): Promise<void> => {
  const touch = { clientX, clientY, identifier }
  const ended = type === "touchend" || type === "touchcancel"
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperties(event, {
    changedTouches: { value: [touch] },
    touches: { value: ended ? [] : [touch] },
  })
  await fireEvent(element, event)
}

describe("V2Shell desktop sidebar", () => {
  const runChatSearchShortcut = (): void => {
    const chatSearchHotkey = mocks.createHotkey.mock.calls.find(([binding]) => {
      const shortcut = (
        binding as () => { key: string; mod?: boolean; shift?: boolean }
      )()
      return shortcut.key === "F" && shortcut.mod && shortcut.shift
    })

    expect(chatSearchHotkey).toBeDefined()
    const runChatSearch = chatSearchHotkey?.[1] as () => void
    runChatSearch()
  }

  const expectDesktopPrimaryNavigation = (): void => {
    const navigation = screen.getByRole("navigation", {
      name: "Primary navigation",
    })

    for (const destination of ["Chats", "Folders", "Social"]) {
      const button = within(navigation).getByRole("button", {
        name: destination,
      })
      expect(button).toBeInTheDocument()
      expect(button).toHaveAttribute("aria-label", destination)
      expect(button).toHaveAttribute("title", destination)
    }
    expect(
      within(navigation).queryByRole("button", { name: "Temporary" })
    ).toBeNull()
    expect(within(navigation).getAllByRole("button")).toHaveLength(3)
  }

  beforeEach(() => {
    clearPendingAgentThread()
    window.localStorage.removeItem("ditto.v2.desktopSidebarCollapsed")
    window.localStorage.removeItem("ditto.v2.desktopSidebarWidth")
    setIsDesktop(true)
    mocks.mainSurface = "new-chat"
    mocks.activeThreadID = null
    mocks.agents = []
    mocks.sessions = []
    mocks.previewTarget = null
    mocks.isPWA = false
    setRightPaneTab("files")
    setRightSidebarOpen(false)
    showV2Chat()
    vi.clearAllMocks()
    mocks.openPrimary.mockReset()
  })

  it("finishes an active desktop edge drag when switching to mobile and can resize again", async () => {
    const storageKey = "ditto.v2.desktopSidebarWidth"
    window.localStorage.setItem(storageKey, "360")
    render(() => <V2Shell chatFeed={<div>Chat canvas</div>} />)
    const shell = document.querySelector<HTMLElement>(".v2-product-shell")!
    const sidebar = screen.getByRole("complementary", {
      name: "Ditto navigation",
    })
    vi.spyOn(sidebar, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, 360, 900)
    )
    const handle = screen.getByRole("separator", { name: "Resize sidebar" })
    await firePointer(handle, "pointerdown", 360, 1)
    await firePointer(handle, "pointermove", 400, 1)
    expect(shell).toHaveClass("is-desktop-sidebar-resizing")
    expect(shell.style.getPropertyValue("--v2-desktop-sidebar-width")).toBe(
      "400px"
    )
    // Drag updates stay in memory until the gesture ends, including when the
    // responsive layout removes its captured pointer target before pointerup.
    expect(window.localStorage.getItem(storageKey)).toBe("360")
    setIsDesktop(false)
    expect(
      screen.queryByRole("separator", { name: "Resize sidebar" })
    ).toBeNull()
    expect(shell).not.toHaveClass("is-desktop-sidebar-resizing")
    expect(window.localStorage.getItem(storageKey)).toBe("400")

    setIsDesktop(true)
    const reopenedSidebar = screen.getByRole("complementary", {
      name: "Ditto navigation",
    })
    vi.spyOn(reopenedSidebar, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, 400, 900)
    )
    const reopenedHandle = screen.getByRole("separator", {
      name: "Resize sidebar",
    })
    expect(reopenedHandle).not.toBe(handle)
    await firePointer(reopenedHandle, "pointerdown", 400, 2)
    await firePointer(reopenedHandle, "pointermove", 432, 2)
    expect(shell).toHaveClass("is-desktop-sidebar-resizing")
    expect(shell.style.getPropertyValue("--v2-desktop-sidebar-width")).toBe(
      "432px"
    )
    await firePointer(reopenedHandle, "pointerup", 432, 2)
    expect(shell).not.toHaveClass("is-desktop-sidebar-resizing")
    expect(window.localStorage.getItem(storageKey)).toBe("432")
  })

  it("pairs one persistent global rail with Chats context", () => {
    render(() => <V2Shell chatFeed={<div>Chat canvas</div>} />)

    const sidebar = screen.getByRole("complementary", {
      name: "Ditto navigation",
    })
    expect(sidebar).toHaveAttribute("data-sidebar-state", "expanded")
    expect(
      within(sidebar).getByRole("region", { name: "Chats navigation" })
    ).toBeInTheDocument()
    expect(within(sidebar).getByText("Dittos & chats")).toBeInTheDocument()
    expect(
      within(sidebar).getByRole("region", { name: "Sidebar context" })
    ).toBeInTheDocument()
    expect(
      within(sidebar).getByRole("button", { name: "Settings" })
    ).toBeInTheDocument()
    expect(
      within(sidebar).queryByRole("region", { name: "Settings sections" })
    ).toBeNull()
    expect(
      within(sidebar).queryByRole("button", { name: "New chat" })
    ).toBeNull()
    expect(
      within(sidebar).getByRole("button", { name: "Create" })
    ).toBeInTheDocument()
    expect(
      within(sidebar)
        .getByRole("button", { name: "Create" })
        .closest(".v2-desktop-context-footer")
    ).not.toBeNull()
    expect(within(sidebar).queryByText("Memory selector")).toBeNull()
    const header = document.querySelector<HTMLElement>(".v2-shell-header")
    expect(header).not.toBeNull()
    expect(
      within(header!).getByRole("button", {
        name: "Compact memory selector",
      })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Collapse sidebar" })
    ).toHaveAttribute("aria-expanded", "true")
    expect(screen.queryByRole("button", { name: "Expand sidebar" })).toBeNull()
    expectDesktopPrimaryNavigation()
  })

  it("focuses the mobile search field during the tap before any animation frame", () => {
    setIsDesktop(false)
    const frame = vi.spyOn(window, "requestAnimationFrame").mockReturnValue(1)
    const { unmount } = render(() => (
      <V2Shell chatFeed={<div>Chat canvas</div>} />
    ))
    try {
      const header = document.querySelector<HTMLElement>(".v2-shell-header")!
      fireEvent.click(
        within(header).getByRole("button", { name: "Search everything" })
      )

      const input = within(header).getByRole("textbox", {
        name: "Search Ditto",
      })
      expect(input.isConnected).toBe(true)
      expect(input).toHaveFocus()
    } finally {
      unmount()
      frame.mockRestore()
    }
  })

  it.each([true, false])(
    "opens search in the existing header and restores its trigger on desktop=%s",
    async (desktop) => {
      setIsDesktop(desktop)
      render(() => <V2Shell chatFeed={<div>Chat canvas</div>} />)
      const header = document.querySelector<HTMLElement>(".v2-shell-header")!
      const main = screen.getByRole("main")
      const search = within(header).getByRole("button", {
        name: "Search everything",
      })
      const memory = within(header).getByRole("button", {
        name: "Compact memory selector",
      })
      const cards = within(header).getByTestId("card-indicator")
      if (desktop) {
        const sidebar = screen.getByRole("complementary", {
          name: "Ditto navigation",
        })
        expect(
          within(sidebar).queryByRole("button", { name: "Search everything" })
        ).toBeNull()
        for (const heading of header.querySelectorAll("h1")) {
          expect(heading).toHaveClass("sr-only")
        }
      } else {
        const leadingActions = search.closest(".v2-header-leading-actions")
        expect(leadingActions).not.toBeNull()
        expect(leadingActions).toContainElement(
          within(header).getByRole("button", { name: "Open app menu" })
        )
      }
      expect(screen.queryByTestId("quick-search-palette")).toBeNull()

      await fireEvent.click(search)

      const palette = within(header).getByTestId("quick-search-palette")
      expect(palette).toHaveAttribute("data-presentation", "header")
      expect(screen.getAllByTestId("quick-search-palette")).toHaveLength(1)
      expect(document.querySelector(".v2-shell-header")).toBe(header)
      expect(screen.getByRole("main")).toBe(main)
      for (const control of [search, memory, cards]) {
        expect(control.isConnected).toBe(true)
        const hiddenChrome = control.closest<HTMLElement>(
          '[aria-hidden="true"]'
        )
        expect(hiddenChrome).not.toBeNull()
        expect(hiddenChrome?.hasAttribute("inert") || hiddenChrome?.inert).toBe(
          true
        )
      }

      within(palette).getByRole("textbox").focus()
      await fireEvent.click(
        within(palette).getByRole("button", { name: "Close search" })
      )

      await waitFor(() => expect(search).toHaveFocus())
      expect(screen.queryByTestId("quick-search-palette")).toBeNull()
      expect(
        within(header).getByRole("button", { name: "Compact memory selector" })
      ).toBe(memory)
      expect(within(header).getByTestId("card-indicator")).toBe(cards)
      expect(screen.getByRole("main")).toBe(main)
    }
  )

  it.each([true, false])(
    "toggles one quick-search owner with the global shortcut on desktop=%s",
    async (desktop) => {
      setIsDesktop(desktop)
      render(() => <V2Shell chatFeed={<div>Chat canvas</div>} />)
      const header = document.querySelector<HTMLElement>(".v2-shell-header")!
      expect(screen.queryByTestId("quick-search-palette")).toBeNull()

      const quickSearchHotkey = mocks.createHotkey.mock.calls.find(
        ([binding]) => {
          const shortcut = (
            binding as () => { key: string; mod?: boolean; shift?: boolean }
          )()
          return shortcut.key === "K" && shortcut.mod && !shortcut.shift
        }
      )
      expect(quickSearchHotkey).toBeDefined()
      const toggle = quickSearchHotkey?.[1] as () => void
      toggle()
      const palette = screen.getByTestId("quick-search-palette")
      expect(palette).toBeVisible()
      expect(screen.getAllByTestId("quick-search-palette")).toHaveLength(1)
      expect(palette).toHaveAttribute("data-presentation", "header")
      expect(header.contains(palette)).toBe(true)
      toggle()
      expect(screen.queryByTestId("quick-search-palette")).toBeNull()
      await waitFor(() =>
        expect(
          within(header).getByRole("button", { name: "Search everything" })
        ).toHaveFocus()
      )
    }
  )

  it("preserves the same search field and query when resizing between desktop and mobile", async () => {
    render(() => <V2Shell chatFeed={<div>Chat canvas</div>} />)
    const header = document.querySelector<HTMLElement>(".v2-shell-header")!
    const main = screen.getByRole("main")
    await fireEvent.click(
      within(header).getByRole("button", { name: "Search everything" })
    )
    const palette = screen.getByTestId("quick-search-palette")
    const input = within(palette).getByRole("textbox")
    await fireEvent.input(input, { target: { value: "mobile parity" } })
    input.focus()

    setIsDesktop(false)

    expect(screen.getByTestId("quick-search-palette")).toBe(palette)
    expect(palette).toHaveAttribute("data-presentation", "header")
    expect(header.contains(palette)).toBe(true)
    expect(within(palette).getByRole("textbox")).toBe(input)
    expect(input).toHaveValue("mobile parity")
    expect(input).toHaveFocus()
    expect(screen.getAllByTestId("quick-search-palette")).toHaveLength(1)
    expect(screen.getByRole("main")).toBe(main)

    setIsDesktop(true)

    expect(screen.getByTestId("quick-search-palette")).toBe(palette)
    expect(palette).toHaveAttribute("data-presentation", "header")
    expect(header.contains(palette)).toBe(true)
    expect(screen.getAllByTestId("quick-search-palette")).toHaveLength(1)
    expect(within(palette).getByRole("textbox")).toBe(input)
    expect(input).toHaveValue("mobile parity")
    expect(input).toHaveFocus()
    expect(screen.getByRole("main")).toBe(main)
  })

  it("hands mobile sidebar search to the header without stealing input focus", async () => {
    setIsDesktop(false)
    // The real portal host must remain unused for header search.
    const modalRoot = document.createElement("div")
    modalRoot.id = "modal-root"
    document.body.append(modalRoot)
    const { unmount } = render(() => (
      <V2Shell chatFeed={<div>Chat canvas</div>} />
    ))
    try {
      const header = document.querySelector<HTMLElement>(".v2-shell-header")!
      const search = within(header).getByRole("button", {
        name: "Search everything",
      })
      const profile = within(header).getByRole("button", {
        name: "Open app menu",
      })
      profile.focus()
      await fireEvent.click(profile)
      const drawer = await screen.findByRole("dialog", {
        name: "App menu",
      })
      await fireEvent.click(
        within(drawer).getByRole("button", { name: "Search everything" })
      )

      const palette = screen.getByTestId("quick-search-palette")
      expect(modalRoot.contains(palette)).toBe(false)
      expect(palette).toHaveAttribute("data-presentation", "header")
      expect(header.contains(palette)).toBe(true)
      expect(screen.getAllByTestId("quick-search-palette")).toHaveLength(1)
      await waitFor(() =>
        expect(screen.queryByRole("dialog", { name: "App menu" })).toBeNull()
      )
      const input = within(palette).getByRole("textbox")
      expect(input).toHaveFocus()
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve())
      )
      expect(input).toHaveFocus()
      await fireEvent.click(
        within(palette).getByRole("button", { name: "Close search" })
      )
      expect(screen.queryByTestId("quick-search-palette")).toBeNull()
      await waitFor(() => expect(search).toHaveFocus())
    } finally {
      unmount()
      modalRoot.remove()
    }
  })

  it.each([true, false])(
    "does not steal destination focus when a result closes search on desktop=%s",
    async (desktop) => {
      setIsDesktop(desktop)
      render(() => <V2Shell chatFeed={<input aria-label="Chat composer" />} />)
      const header = document.querySelector<HTMLElement>(".v2-shell-header")!
      const main = screen.getByRole("main")
      await fireEvent.click(
        within(header).getByRole("button", { name: "Search everything" })
      )
      await fireEvent.click(
        screen.getByRole("button", { name: "Complete search selection" })
      )
      // QuickSearch's real result handler closes before it navigates and focuses
      // the composer. A deferred trigger-focus restore must not override that.
      setMainSurface("chat")
      const composer = screen.getByRole("textbox", { name: "Chat composer" })
      composer.focus()
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve())
      )

      expect(composer).toHaveFocus()
      expect(screen.queryByTestId("quick-search-palette")).toBeNull()
      expect(screen.getByRole("main")).toBe(main)
    }
  )

  it("opens and focuses chat search with its dedicated shortcut", () => {
    const { unmount } = render(() => (
      <V2Shell chatFeed={<div>Chat canvas</div>} />
    ))

    runChatSearchShortcut()
    expect(mocks.openNewChat).toHaveBeenCalledOnce()

    mocks.openNewChat.mockClear()
    const input = document.createElement("input")
    input.dataset.v2ChatSearchInput = "true"
    input.value = "roadmap"
    document.body.append(input)

    runChatSearchShortcut()
    expect(document.activeElement).toBe(input)
    expect(input.selectionStart).toBe(0)
    expect(input.selectionEnd).toBe(input.value.length)
    expect(mocks.openNewChat).not.toHaveBeenCalled()

    input.remove()
    unmount()
  })

  it("opens a desktop file preview beside chat without replacing shell owners", async () => {
    mocks.mainSurface = "chat"
    mocks.previewTarget = {
      artifactId: "artifact-from-chat",
      agentId: "agent-1",
      artifact: null,
    }

    render(() => (
      <V2Shell
        chatFeed={
          <section aria-label="Chat canvas">
            <textarea aria-label="Message Ditto" />
          </section>
        }
      />
    ))

    const sidebar = screen.getByRole("complementary", {
      name: "Ditto navigation",
    })
    const main = screen.getByRole("main")
    const chat = screen.getByRole("region", { name: "Chat canvas" })
    const composer = screen.getByRole("textbox", { name: "Message Ditto" })
    setRightSidebarOpen(true)
    await screen.findByText("artifact-from-chat")
    const preview = screen.getByRole("complementary", {
      name: "Context pane",
    })

    expect(sidebar).toBeInTheDocument()
    expect(screen.getByRole("main")).toBe(main)
    expect(main).toContainElement(chat)
    expect(main).toContainElement(composer)
    expect(preview).toHaveTextContent("artifact-from-chat")
    expect(main.closest(".v2-shell-stage")).toHaveStyle({
      gridTemplateColumns: "minmax(0, 1fr) clamp(360px, 42vw, 680px)",
    })

    await fireEvent.click(screen.getByRole("button", { name: "Back to files" }))
    expect(mocks.closeFilePreview).toHaveBeenCalledOnce()
  })

  it("moves an open file preview to the full Files surface when the viewport narrows", async () => {
    mocks.mainSurface = "chat"
    mocks.previewTarget = {
      artifactId: "artifact-from-chat",
      agentId: "agent-1",
      artifact: null,
    }

    render(() => <V2Shell chatFeed={<div>Chat canvas</div>} />)
    setRightSidebarOpen(true)
    await screen.findByRole("complementary", { name: "Context pane" })

    setIsDesktop(false)

    await waitFor(() => {
      expect(mocks.openFiles).toHaveBeenCalledOnce()
    })
    expect(
      screen.queryByRole("complementary", { name: "Context pane" })
    ).toBeNull()
    expect(mocks.closeFilePreview).not.toHaveBeenCalled()
  })

  it("closes the global desktop preview when its shell session ends", async () => {
    mocks.mainSurface = "chat"
    mocks.previewTarget = {
      artifactId: "artifact-from-chat",
      agentId: "agent-1",
      artifact: null,
    }

    const { unmount } = render(() => (
      <V2Shell chatFeed={<div>Chat canvas</div>} />
    ))
    setRightPaneTab("files")
    setRightSidebarOpen(true)
    // The preview now lives in the Files tab of the shared context pane.
    await screen.findByRole("complementary", { name: "Context pane" })

    unmount()

    expect(rightSidebarOpen()).toBe(false)
  })

  it("opens Tasks as the second context tab without remounting chat or focus", async () => {
    mocks.mainSurface = "chat"

    render(() => (
      <V2Shell
        chatFeed={
          <section aria-label="Chat canvas">
            <textarea aria-label="Message Ditto" />
          </section>
        }
      />
    ))

    const main = screen.getByRole("main")
    const chat = screen.getByRole("region", { name: "Chat canvas" })
    const composer = screen.getByRole("textbox", { name: "Message Ditto" })
    await fireEvent.input(composer, { target: { value: "Keep this draft" } })
    composer.focus()

    setRightPaneTab("agent-tasks")
    setRightSidebarOpen(true)

    await screen.findByText("Task queue content")
    const pane = screen.getByRole("complementary", {
      name: "Context pane",
    })
    expect(screen.getByRole("main")).toBe(main)
    expect(main).toContainElement(chat)
    expect(main).toContainElement(composer)
    expect(composer).toHaveFocus()
    expect(composer).toHaveValue("Keep this draft")

    const tabs = within(pane).getAllByRole("tab")
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Files", "Tasks"])
    expect(tabs[0]).toHaveAttribute("aria-selected", "false")
    expect(tabs[1]).toHaveAttribute("aria-selected", "true")

    await fireEvent.click(tabs[0])
    expect(screen.getByRole("main")).toBe(main)
    expect(composer).toHaveFocus()
    expect(tabs[0]).toHaveAttribute("aria-selected", "true")

    await fireEvent.click(
      within(pane).getByRole("button", { name: "Close context pane" })
    )
    expect(
      screen.queryByRole("complementary", { name: "Context pane" })
    ).toBeNull()
    expect(screen.getByRole("main")).toBe(main)
  })

  it("moves an open Tasks pane to the full Tasks surface when the viewport narrows", async () => {
    mocks.mainSurface = "chat"
    render(() => <V2Shell chatFeed={<div>Chat canvas</div>} />)

    setRightPaneTab("agent-tasks")
    setRightSidebarOpen(true)
    await screen.findByText("Task queue content")

    setIsDesktop(false)

    await waitFor(() => {
      expect(mocks.openAgentTasks).toHaveBeenCalledOnce()
    })
    expect(
      screen.queryByRole("complementary", { name: "Context pane" })
    ).toBeNull()
    expect(mocks.openFiles).not.toHaveBeenCalled()
  })

  it("closes a contextual Tasks pane before showing the canonical full Tasks surface", async () => {
    mocks.mainSurface = "chat"
    render(() => <V2Shell chatFeed={<div>Full Tasks surface</div>} />)

    setRightPaneTab("agent-tasks")
    setRightSidebarOpen(true)
    await screen.findByRole("complementary", { name: "Context pane" })

    setMainSurface("agent-tasks")

    await waitFor(() => {
      expect(rightSidebarOpen()).toBe(false)
    })
    expect(
      screen.queryByRole("complementary", { name: "Context pane" })
    ).toBeNull()
    expect(screen.getByRole("main")).toHaveTextContent("Full Tasks surface")
  })

  it("reveals Load older messages from the desktop header card", async () => {
    mocks.mainSurface = "chat"
    const activate = vi.fn()

    render(() => (
      <V2Shell
        chatFeed={<div>Chat canvas</div>}
        loadOlderMessagesControl={{
          visible: true,
          isLoading: false,
          label: "Load older messages",
          description: "Keep the current reading position.",
          activate,
        }}
      />
    ))

    const header = document.querySelector<HTMLElement>(".v2-shell-header")
    expect(header).not.toBeNull()
    expect(header!).toHaveAttribute("data-device", "desktop")
    expect(header!).toHaveAttribute("data-history-layout", "history")
    expect(
      within(header!).getByRole("button", {
        name: "Compact memory selector",
      })
    ).toBeInTheDocument()
    const title = within(header!).queryByRole("heading", { name: "Chats" })
    if (title) expect(title).toHaveClass("sr-only")

    const loadOlder = within(header!).getByRole("button", {
      name: "Load older messages",
    })
    expect(loadOlder.closest(".v2-header-history-deck")).not.toBeNull()

    await fireEvent.click(loadOlder)
    expect(activate).toHaveBeenCalledTimes(1)
  })

  it("gives the header drawer to Memory instead of Load older messages", async () => {
    mocks.mainSurface = "chat"

    render(() => (
      <V2Shell
        chatFeed={<div>Chat canvas</div>}
        loadOlderMessagesControl={{
          visible: true,
          isLoading: false,
          label: "Load older messages",
          description: "Keep the current reading position.",
          activate: vi.fn(),
        }}
      />
    ))

    const header = document.querySelector<HTMLElement>(".v2-shell-header")
    expect(header).not.toBeNull()
    const memoryTrigger = within(header!).getByRole("button", {
      name: "Compact memory selector",
    })

    await fireEvent.click(memoryTrigger)

    expect(header!).toHaveAttribute("data-header-drawer-layout", "memory")
    expect(header!).toHaveAttribute("data-history-layout", "idle")
    expect(
      within(header!).getByRole("menu", { name: "Choose memory" })
    ).toBeVisible()
    const loadOlder = within(header!).getByTestId("header-load-older-messages")
    expect(loadOlder).toBeDisabled()
    expect(loadOlder).toHaveAttribute("tabindex", "-1")
  })

  it("uses the full header card as the Memory drawer on mobile", async () => {
    setIsDesktop(false)
    mocks.mainSurface = "chat"

    render(() => <V2Shell chatFeed={<div>Chat canvas</div>} />)

    const header = document.querySelector<HTMLElement>(".v2-shell-header")
    expect(header).not.toBeNull()
    expect(header!).toHaveAttribute("data-device", "mobile")
    expect(
      header!.querySelector(".v2-workspace-context.is-header-drawer")
    ).not.toBeNull()

    await fireEvent.click(
      within(header!).getByRole("button", {
        name: "Compact memory selector",
      })
    )

    expect(header!).toHaveAttribute("data-header-drawer-layout", "memory")
    expect(
      within(header!).getByRole("menu", { name: "Choose memory" })
    ).toBeVisible()
  })

  it("keeps Friends contextual and removes generic account commands", () => {
    mocks.mainSurface = "friends"

    render(() => <V2Shell chatFeed={<div>Friends canvas</div>} />)

    expect(
      screen.getByRole("region", { name: "Social navigation" })
    ).toBeInTheDocument()
    expect(screen.getByText("People and shared context")).toBeInTheDocument()
    expect(screen.queryByText("Memory selector")).toBeNull()
    expect(screen.queryByRole("button", { name: "New chat" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Create" })).toBeNull()
    expect(screen.getByRole("button", { name: "Settings" })).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /Open usage\. Balance/ })
    ).toBeNull()
    expectDesktopPrimaryNavigation()
  })

  it("gives Settings a dedicated directory without workspace duplication", () => {
    mocks.mainSurface = "settings"

    render(() => <V2Shell chatFeed={<div>Settings canvas</div>} />)

    expect(
      screen.getByRole("region", { name: "Settings sections" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("region", { name: "Settings navigation" })
    ).toBeInTheDocument()
    expect(screen.queryByText("Memory selector")).toBeNull()
    expect(screen.queryByText("Compact memory selector")).toBeNull()
    expect(screen.queryByRole("button", { name: "New chat" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Create" })).toBeNull()
    expect(
      screen.getByRole("button", { name: "Back to Chats" })
    ).toHaveAttribute("aria-current", "page")
    expect(
      screen.queryByRole("button", { name: /Open usage\. Balance/ })
    ).toBeNull()
    expectDesktopPrimaryNavigation()
  })

  it.each(["memories", "agent-tasks"])(
    "keeps the Folders context pane open on %s",
    (surface) => {
      mocks.mainSurface = surface

      render(() => <V2Shell chatFeed={<div>{surface} canvas</div>} />)

      const sidebar = screen.getByRole("complementary", {
        name: "Ditto navigation",
      })
      expect(sidebar).toHaveAttribute("data-sidebar-state", "expanded")
      expect(
        within(sidebar).getByRole("region", { name: "Folders navigation" })
      ).toBeInTheDocument()
      expect(within(sidebar).getByText("Browse by folder")).toBeInTheDocument()
      expect(
        within(sidebar).getByRole("button", { name: "Collapse sidebar" })
      ).toHaveAttribute("aria-expanded", "true")
      expectDesktopPrimaryNavigation()
    }
  )

  it("gives desktop Files its folder context without duplicate creation", () => {
    mocks.mainSurface = "files"

    render(() => <V2Shell chatFeed={<div>Files canvas</div>} />)

    const sidebar = screen.getByRole("complementary", {
      name: "Ditto navigation",
    })
    expect(
      within(sidebar).getByRole("region", { name: "Folders navigation" })
    ).toBeInTheDocument()
    expect(within(sidebar).queryByText("Memory selector")).toBeNull()
    const header = document.querySelector<HTMLElement>(".v2-shell-header")
    expect(header).not.toBeNull()
    expect(
      within(header!).getByRole("button", {
        name: "Compact memory selector",
      })
    ).toBeInTheDocument()
    expectDesktopPrimaryNavigation()
  })

  it.each([
    "new-chat",
    "friends",
    "files",
    "temporary",
    "memories",
    "agent-tasks",
  ])(
    "routes the desktop %s rail to Settings without remounting main",
    async (surface) => {
      mocks.mainSurface = surface

      render(() => <V2Shell chatFeed={<div>{surface} canvas</div>} />)

      const sidebar = screen.getByRole("complementary", {
        name: "Ditto navigation",
      })
      const main = screen.getByRole("main")
      await fireEvent.click(
        within(sidebar).getByRole("button", { name: "Settings" })
      )

      expect(mocks.openSettings).toHaveBeenCalledTimes(1)
      expect(screen.getByRole("main")).toBe(main)
    }
  )

  it("leaves mobile create actions with their owning surface", () => {
    setIsDesktop(false)
    mocks.mainSurface = "friends"

    render(() => <V2Shell chatFeed={<div>Friends canvas</div>} />)

    // The shell chrome itself stays clear of Create; it belongs to the sidebar
    // command area and to the surface that owns the thing being created.
    expect(screen.queryByRole("button", { name: "Create" })).toBeNull()
  })

  it.each(["new-chat", "chat", "files", "friends", "settings"])(
    "offers primary destinations and chat access from every mobile surface: %s",
    async (surface) => {
      setIsDesktop(false)
      mocks.mainSurface = surface
      render(() => <V2Shell chatFeed={<div>Surface content</div>} />)
      const main = screen.getByRole("main")
      const header = screen.getByRole("banner")
      const memory = within(header).getByRole("button", {
        name: "Compact memory selector",
      })
      const opener = screen.getByRole("button", {
        name: "Open app menu",
      })
      await fireEvent.click(opener)
      const menu = await screen.findByRole("dialog", { name: "App menu" })
      expect(
        within(menu).getByRole("heading", { name: "App menu" })
      ).toBeVisible()
      expect(within(menu).queryByRole("region", { name: "Spaces" })).toBeNull()
      expect(menu.querySelector(".v2-workspace-context")).toBeNull()
      expect(header).toContainElement(memory)
      expect(
        within(menu).getByRole("button", { name: "Account settings" })
      ).toHaveTextContent("Alan")
      expect(
        within(menu).getByRole("button", { name: "Settings" })
      ).toBeVisible()
      expect(within(menu).getByRole("region", { name: "Chats" })).toBeVisible()
      expect(
        within(menu).getByRole("navigation", { name: "Primary navigation" })
      ).toBeVisible()
      expect(
        within(menu).queryByRole("region", {
          name: /Sidebar context|Settings sections/,
        })
      ).toBeNull()
      expect(
        within(menu).queryByRole("button", { name: "Chats sidebar options" })
      ).toBeNull()
      expect(document.getElementById("main-content")).toBe(main)
      expect(main.closest(".v2-shell-stage")).toHaveAttribute(
        "aria-hidden",
        "true"
      )
      await fireEvent.click(
        within(menu).getByRole("button", { name: "Close app menu" })
      )
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
      expect(document.getElementById("main-content")).toBe(main)
      expect(
        within(header).getByRole("button", { name: "Compact memory selector" })
      ).toBe(memory)
      await fireEvent.click(memory)
      expect(
        within(header).getByRole("menu", { name: "Choose memory" })
      ).toBeVisible()
    }
  )

  it("keeps account and Settings without a duplicate footer Create", async () => {
    setIsDesktop(false)
    mocks.mainSurface = "new-chat"

    render(() => <V2Shell chatFeed={<div>Chat canvas</div>} />)
    await fireEvent.click(screen.getByRole("button", { name: "Open app menu" }))

    const drawer = await screen.findByRole("dialog", {
      name: "App menu",
    })
    expect(within(drawer).queryByRole("region", { name: "Spaces" })).toBeNull()
    expect(
      within(drawer).queryByRole("button", { name: "New chat" })
    ).toBeNull()
    const header = drawer.querySelector(".v2-mobile-app-menu__header")!
    expect(
      within(header as HTMLElement)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label"))
    ).toEqual(["Search everything", "Close app menu"])
    expect(
      within(header as HTMLElement).queryByRole("button", { name: "Create" })
    ).toBeNull()
    const footer = drawer.querySelector<HTMLElement>(
      ".v2-mobile-app-menu__footer"
    )!
    expect(within(footer).queryByRole("button", { name: "Create" })).toBeNull()
    expect(within(footer).getAllByRole("button")).toHaveLength(5)
    expect(
      within(footer).getByRole("button", { name: "Account settings" })
    ).toBeVisible()
    expect(
      within(footer).getByRole("button", { name: "Settings" })
    ).toBeVisible()
  })

  it("uses the primary navigation names and icons inside the drawer", async () => {
    setIsDesktop(false)
    mocks.mainSurface = "new-chat"

    render(() => <V2Shell chatFeed={<div>Chat canvas</div>} />)
    expect(
      screen.queryByRole("navigation", { name: "Primary tabs" })
    ).toBeNull()
    await fireEvent.click(screen.getByRole("button", { name: "Open app menu" }))

    const expectedDestinations = [
      ["Folders", "files", "files-folder-stack"],
      ["Social", "friends", "friends-sparkle"],
    ] as const

    for (const [label, destination, providedIcon] of expectedDestinations) {
      const icon = screen
        .getByRole("button", { name: label })
        .querySelector(`[data-v2-navigation-icon="${destination}"]`)
      expect(icon).toHaveAttribute("data-v2-icon-source", "provided")
      expect(icon).toHaveAttribute("data-v2-provided-icon", providedIcon)
      expect(icon).not.toHaveAttribute("data-hugeicon-icon")
    }
    expect(screen.queryByRole("button", { name: "Chats" })).toBeNull()
    expect(screen.getByRole("button", { name: "Temporary" })).toBeVisible()
  })

  it("reaches primary navigation from Files without a bottom dock", async () => {
    setIsDesktop(false)
    mocks.mainSurface = "files"

    render(() => (
      <V2Shell
        chatFeed={
          <>
            <div class="v2-files-surface">
              <div class="v2-file-actions">File actions</div>
              <div class="v2-editor-header">Editor header</div>
            </div>
          </>
        }
      />
    ))

    expect(
      screen.queryByRole("navigation", { name: "Primary tabs" })
    ).toBeNull()
    expect(screen.getByText("File actions")).toBeInTheDocument()
    expect(screen.getByText("Editor header")).toBeInTheDocument()
    await fireEvent.click(screen.getByRole("button", { name: "Open app menu" }))
    const navigation = screen.getByRole("navigation", {
      name: "Primary navigation",
    })
    expect(
      within(navigation).getByRole("button", { name: "Folders" })
    ).toHaveAttribute("aria-current", "page")
    await fireEvent.click(
      within(navigation).getByRole("button", { name: "Social" })
    )
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "App menu" })).toBeNull()
    )
    expect(screen.getByText("File actions")).toBeInTheDocument()
  })

  it("uses the mobile profile and card controls without a Live-mode action", () => {
    setIsDesktop(false)
    mocks.mainSurface = "new-chat"

    render(() => <V2Shell chatFeed={<div>Chat canvas</div>} />)

    const header = screen.getByRole("banner")
    expect(
      within(header).getByRole("button", { name: "Open app menu" })
    ).toBeInTheDocument()
    expect(
      within(header).getByRole("button", {
        name: "Compact memory selector",
      })
    ).toBeInTheDocument()
    expect(
      within(header).getByRole("button", { name: "No cards available" })
    ).toHaveAttribute("data-testid", "card-indicator")
    expect(screen.queryByRole("button", { name: "Start live mode" })).toBeNull()
    expect(screen.queryByText("@ditto")).toBeNull()
  })

  it("keeps memory selection and the owning agent screen independently reachable", async () => {
    setIsDesktop(false)
    mocks.mainSurface = "chat"

    render(() => <V2Shell chatFeed={<div>Chat canvas</div>} />)

    const header = screen.getByRole("banner")
    const memory = within(header).getByRole("button", {
      name: "Compact memory selector",
    })
    expect(memory).toHaveTextContent("Compact memory selector")
    expect(
      within(header).getByRole("button", {
        name: "Back to Main Ditto chats",
      })
    ).toBeInTheDocument()

    fireEvent.click(memory)
    expect(memory).toHaveAttribute("aria-expanded", "true")
    expect(
      within(header).getByRole("menu", { name: "Choose memory" })
    ).toBeInTheDocument()
    expect(
      document.querySelector('[data-main-surface="chat-contact"]')
    ).toBeNull()

    fireEvent.click(memory)
    expect(memory).toHaveAttribute("aria-expanded", "false")
    fireEvent.click(
      within(header).getByRole("button", {
        name: "Back to Main Ditto chats",
      })
    )
    expect(
      document.querySelector('[data-main-surface="chat-contact"]')
    ).toBeInTheDocument()
    expect(
      screen.getByRole("region", { name: "ditto:main chats" })
    ).toHaveAttribute("data-details-presentation", "surface")
  })

  it("keeps shared-source details selected across the navigation into its owning chat", async () => {
    setIsDesktop(false)
    mocks.agents = [
      ChatAgentSchema.parse({
        id: "research",
        name: "Research",
        mainThreadId: "research-main",
        connections: [
          {
            id: "shared-link",
            agentId: "research",
            kind: "mcp_key",
            refId: "shared-key",
            name: "Shared tools",
            isWriteOwner: true,
            createdAt: "2026-09-15T00:00:00Z",
          },
        ],
      }),
    ]
    const FromSource = () => {
      const navigation = useV2ShellNavigation()
      return (
        <button
          onClick={() => {
            navigation.setContactContext?.({
              contactId: "connection:mcp_key:shared-key",
              threadId: "research-main",
            })
            mocks.activeThreadID = "research-main"
            setMainSurface("chat")
          }}
        >
          Open source chat
        </button>
      )
    }
    render(() => <V2Shell chatFeed={<FromSource />} />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Open source chat" })
    )
    await fireEvent.click(
      screen.getByRole("button", { name: "Back to Shared tools chats" })
    )
    expect(
      screen.getByRole("region", {
        name: "connection:mcp_key:shared-key chats",
      })
    ).toHaveAttribute("data-details-presentation", "surface")
  })

  it("keeps mobile shell controls without redundant connector identity", () => {
    setIsDesktop(false)
    mocks.mainSurface = "chat"
    mocks.activeThreadID = "external:slack-launch"
    mocks.sessions = [
      {
        id: "external:slack-launch",
        type: "external",
        title: "#launch-week",
        metadata: {
          connector: "Slack",
          provider: "slack",
          logoKey: "slack",
        },
      },
    ]

    render(() => <V2Shell chatFeed={<div>Connector transcript</div>} />)

    const header = screen.getByRole("banner")
    expect(header).toHaveAttribute("data-mobile-thread-layout", "connector")
    expect(
      within(header).getByRole("button", { name: "Open app menu" })
    ).toBeInTheDocument()
    expect(
      within(header).getByRole("button", { name: "Back to Slack chats" })
    ).toBeInTheDocument()
    expect(
      within(header).getByRole("heading", { name: "#launch-week" })
    ).toHaveClass("v2-header-title")
    expect(header.querySelector(".v2-header-connector-identity")).toBeNull()
    expect(within(header).queryByTestId("connector-logo")).toBeNull()
    expect(
      within(header).getByRole("button", { name: "Compact memory selector" })
    ).toHaveTextContent("Compact memory selector")
    expect(
      within(header).getByRole("button", { name: "No cards available" })
    ).toBeInTheDocument()
  })

  it("opens a utility drawer without duplicating the current chat surface", async () => {
    setIsDesktop(false)
    mocks.mainSurface = "new-chat"

    render(() => <V2Shell chatFeed={<div>Chat canvas</div>} />)

    const profileTrigger = screen.getByRole("button", {
      name: "Open app menu",
    })
    const shellWave = document.querySelector(".v2-shell-brand-wave")
    expect(shellWave).toHaveAttribute("aria-hidden", "true")
    expect(shellWave?.querySelector(".v2-mobile-sidebar-wave")).toBeTruthy()
    expect(profileTrigger).toHaveAttribute("aria-haspopup", "dialog")
    expect(profileTrigger).toHaveAttribute("aria-expanded", "false")
    expect(profileTrigger).toHaveAttribute("aria-controls", "v2-mobile-sidebar")
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(
      document.querySelector(".v2-sidebar-overlay .v2-mobile-sidebar-wave")
    ).toBeNull()

    const main = screen.getByRole("main")
    const stage = main.closest(".v2-shell-stage")
    const shell = main.closest(".v2-product-shell")

    await fireEvent.click(profileTrigger)

    const drawer = await screen.findByRole("dialog", {
      name: "App menu",
    })
    const drawerQueries = within(drawer)
    expect(
      within(drawer).getByTestId("v2-mobile-sidebar-wave")
    ).toHaveAttribute("aria-hidden", "true")
    expect(drawerQueries.queryByRole("region", { name: "Spaces" })).toBeNull()
    expect(
      drawerQueries.queryByRole("region", { name: "Settings sections" })
    ).toBeNull()
    expect(drawerQueries.queryByRole("button", { name: "New chat" })).toBeNull()
    expect(
      drawerQueries.getByRole("button", { name: "Settings" })
    ).toBeVisible()
    expect(drawer.querySelector(".v2-workspace-context")).toBeNull()
    expect(drawer).toHaveAttribute("data-sidebar-state", "app-menu")
    expect(drawer).toHaveAttribute("id", "v2-mobile-sidebar")
    expect(drawerQueries.getByRole("img", { name: "Ditto" })).toHaveAttribute(
      "data-v2-app-mark",
      "sculptural-d"
    )
    expect(profileTrigger).toHaveAttribute("aria-expanded", "true")
    expect(shell).toHaveClass("is-mobile-sidebar-open")
    expect((stage as HTMLElement & { inert: boolean }).inert).toBe(true)
    expect(stage).toHaveAttribute("aria-hidden", "true")
    expect(screen.getByRole("main", { hidden: true })).toBe(main)
    expect(screen.getByText("Chat canvas")).toBeInTheDocument()
    expect(
      drawerQueries.getByRole("navigation", { name: "Primary navigation" })
    ).toBeVisible()

    await fireEvent.click(
      drawerQueries.getByRole("button", { name: "Close app menu" })
    )
    expect(shell).not.toHaveClass("is-mobile-sidebar-open")
    expect(drawer).toBeInTheDocument()
    expect(drawer.closest(".v2-sidebar-overlay")).toHaveClass("is-closing")
    expect(screen.getByRole("main", { hidden: true })).toBe(main)
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(
      document.querySelector(".v2-sidebar-overlay .v2-mobile-sidebar-wave")
    ).toBeNull()
    expect(screen.getByRole("main")).toBe(main)
    expect(profileTrigger).toHaveAttribute("aria-expanded", "false")
  })

  it("opens a selected mobile contact as the foreground surface, not inside the app menu", async () => {
    setIsDesktop(false)
    mocks.mainSurface = "chat"

    const { container } = render(() => (
      <V2Shell
        chatFeed={<textarea aria-label="Draft" data-draft="keep-me" />}
      />
    ))
    const main = screen.getByRole("main")
    const draft = screen.getByRole("textbox", { name: "Draft" })

    await fireEvent.click(screen.getByRole("button", { name: "Open app menu" }))
    const drawer = await screen.findByRole("dialog", { name: "App menu" })
    await fireEvent.click(
      within(drawer).getByRole("button", { name: "Open WhatsApp details" })
    )

    expect(drawer.closest(".v2-sidebar-overlay")).toHaveClass("is-closing")
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "App menu" })).toBeNull()
    )
    const surface = container.querySelector<HTMLElement>(
      '[data-main-surface="chat-contact"]'
    )!
    expect(surface).toBeInTheDocument()
    expect(
      within(surface).getByRole("region", { name: "app:whatsapp chats" })
    ).toHaveAttribute("data-details-presentation", "surface")
    expect(screen.getByRole("main", { hidden: true })).toBe(main)
    expect(main.querySelector("textarea")).toBe(draft)
    expect(draft).toHaveAttribute("data-draft", "keep-me")
    expect(main.querySelector(".v2-shell-main-layer")).toHaveAttribute(
      "aria-hidden",
      "true"
    )
  })

  it("opens full Settings directly without a drawer submenu", async () => {
    setIsDesktop(false)
    mocks.mainSurface = "new-chat"
    render(() => <V2Shell chatFeed={<div>Chat canvas</div>} />)
    await fireEvent.click(screen.getByRole("button", { name: "Open app menu" }))
    const drawer = await screen.findByRole("dialog", { name: "App menu" })
    await fireEvent.click(
      within(drawer).getByRole("button", { name: "Settings" })
    )
    expect(mocks.openSettings).toHaveBeenCalledWith()
    expect(
      within(drawer).queryByRole("region", { name: "Settings sections" })
    ).toBeNull()
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })

  it("focuses chat search inside the drawer without changing the selected chat", async () => {
    setIsDesktop(false)
    mocks.mainSurface = "chat"
    mocks.activeThreadID = "chat-1"

    const { unmount } = render(() => (
      <V2Shell chatFeed={<V2ProfileMenu label="Open conversation menu" />} />
    ))
    const main = screen.getByRole("main")

    await fireEvent.click(
      screen.getByRole("button", { name: "Open conversation menu" })
    )
    const drawer = await screen.findByRole("dialog", {
      name: "App menu",
    })
    const input = within(drawer).getByRole("searchbox", {
      name: "Search Dittos",
    }) as HTMLInputElement

    runChatSearchShortcut()

    expect(mocks.openNewChat).not.toHaveBeenCalled()
    expect(mocks.activeThreadID).toBe("chat-1")
    expect(drawer.closest(".v2-sidebar-overlay")).not.toHaveClass("is-closing")
    await waitFor(() => expect(document.activeElement).toBe(input))
    expect(input.selectionStart).toBe(0)
    expect(input.selectionEnd).toBe(input.value.length)

    expect(screen.getByRole("main", { hidden: true })).toBe(main)
    expect(
      within(drawer).getByTestId("chat-navigation-request")
    ).toHaveTextContent('"kind":"search"')
    unmount()
  })

  it.each(["named-child", "main-child", "external:slack-launch"])(
    "opens the root chat directory for %s without replacing the underlying chat",
    async (id) => {
      setIsDesktop(false)
      mocks.mainSurface = "chat"
      mocks.activeThreadID = id
      const { container } = render(() => (
        <V2Shell chatFeed={<textarea aria-label="Draft" value="Keep me" />} />
      ))
      const main = container.querySelector("#main-content")
      const draft = screen.getByRole("textbox", {
        name: "Draft",
      }) as HTMLTextAreaElement
      await fireEvent.input(draft, { target: { value: "Keep me" } })
      const menuButton = screen.getByRole("button", { name: "Open app menu" })
      const url = window.location.href
      // jsdom has no layout; the real restore guard requires a visible target.
      vi.spyOn(menuButton, "getBoundingClientRect").mockReturnValue({
        x: 44,
        y: 0,
        top: 0,
        left: 44,
        right: 88,
        bottom: 44,
        width: 44,
        height: 44,
        toJSON: () => ({}),
      })
      menuButton.focus()
      await fireEvent.click(menuButton)
      const drawer = await screen.findByRole("dialog", { name: "App menu" })
      expect(
        within(drawer).getByTestId("chat-navigation-request")
      ).toHaveTextContent("")
      expect(mocks.openNewChat).not.toHaveBeenCalled()
      expect(mocks.activeThreadID).toBe(id)
      expect(container.querySelector("#main-content")).toBe(main)
      expect(container.querySelector("textarea")).toBe(draft)
      expect(draft).toHaveValue("Keep me")
      expect(window.location.href).toBe(url)
      await fireEvent.keyDown(drawer, { key: "Escape" })
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
      await waitFor(() => expect(document.activeElement).toBe(menuButton))
    }
  )

  it.each([
    { agentId: "main", agentName: "Main Ditto" },
    { agentId: "research", agentName: "Research" },
  ])(
    "uses only the app menu for a pending $agentName draft without clearing it",
    async (target) => {
      setIsDesktop(false)
      startNewAgentThread(target)
      const { container } = render(() => (
        <V2Shell
          chatFeed={<textarea aria-label="Draft" value="Unsent draft" />}
        />
      ))
      const main = screen.getByRole("main")
      const draft = screen.getByRole("textbox", { name: "Draft" })
      await fireEvent.input(draft, { target: { value: "Unsent draft" } })
      const pending = pendingAgentThread()
      const url = window.location.href
      if (target.agentId === "main") {
        expect(
          screen.getByRole("button", {
            name: "Back to Main Ditto chats",
          })
        ).toBeVisible()
      }
      await fireEvent.click(
        screen.getByRole("button", { name: "Open app menu" })
      )
      expect(screen.getByTestId("chat-navigation-request")).toHaveTextContent(
        ""
      )
      expect(mocks.openNewChat).not.toHaveBeenCalled()
      expect(pendingAgentThread()).toBe(pending)
      expect(container.querySelector("#main-content")).toBe(main)
      expect(container.querySelector("textarea")).toBe(draft)
      expect(draft).toHaveValue("Unsent draft")
      expect(window.location.href).toBe(url)
      clearPendingAgentThread()
    }
  )

  it("keeps the app menu separate from contextual chat Back without replacing the draft", async () => {
    setIsDesktop(false)
    const { container } = render(() => (
      <V2Shell chatFeed={<textarea aria-label="Draft" value="Keep me" />} />
    ))
    const main = screen.getByRole("main")
    const draft = screen.getByRole("textbox", { name: "Draft" })
    await fireEvent.input(draft, { target: { value: "Keep me" } })
    const expectNavigation = (backLabel?: string) => {
      const navigation = container.querySelector<HTMLElement>(
        ".v2-header-navigation"
      )!
      expect(
        within(navigation).getByRole("button", { name: "Open app menu" })
      ).toBeVisible()
      if (backLabel) {
        expect(
          within(navigation).getByRole("button", { name: backLabel })
        ).toBeVisible()
        expect(within(navigation).getAllByRole("button")).toHaveLength(2)
      } else {
        expect(
          within(navigation).queryByRole("button", { name: /Back to .* chats/ })
        ).toBeNull()
        expect(within(navigation).getAllByRole("button")).toHaveLength(1)
      }
      expect(container.querySelector("#main-content")).toBe(main)
      expect(container.querySelector("textarea")).toBe(draft)
      expect(draft).toHaveValue("Keep me")
    }
    expectNavigation()
    startNewAgentThread({ agentId: "main", agentName: "Main Ditto" })
    expectNavigation("Back to Main Ditto chats")
    setMainSurface("settings")
    expectNavigation()
    setMainSurface("chat")
    expectNavigation("Back to Main Ditto chats")
    setIsDesktop(true)
    expect(container.querySelector(".v2-header-navigation")).toBeNull()
    expect(
      screen.getByRole("complementary", { name: "Ditto navigation" })
    ).toBeVisible()
    expect(container.querySelector("#main-content")).toBe(main)
  })

  it.each(["Escape", "Close app menu"])(
    "returns focus to the pending Main menu button after %s even when touch did not focus the trigger",
    async (close) => {
      setIsDesktop(false)
      startNewAgentThread({ agentId: "main", agentName: "Main Ditto" })
      render(() => <V2Shell chatFeed={<textarea aria-label="Draft" />} />)
      const draft = screen.getByRole("textbox", { name: "Draft" })
      const menuButton = screen.getByRole("button", { name: "Open app menu" })
      for (const element of [draft, menuButton]) {
        vi.spyOn(element, "getBoundingClientRect").mockReturnValue({
          x: 0,
          y: 0,
          top: 0,
          left: 0,
          right: 44,
          bottom: 44,
          width: 44,
          height: 44,
          toJSON: () => ({}),
        })
      }
      await fireEvent.input(draft, { target: { value: "Keep this draft" } })
      draft.focus()
      expect(draft).toHaveFocus()
      // Mobile Safari can deliver click without moving focus onto the button.
      await fireEvent.click(menuButton)
      const drawer = await screen.findByRole("dialog", { name: "App menu" })
      if (close === "Escape") await fireEvent.keyDown(drawer, { key: "Escape" })
      else
        await fireEvent.click(
          within(drawer).getByRole("button", { name: close })
        )
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
      await waitFor(() => expect(menuButton).toHaveFocus())
      expect(
        screen.getByRole("button", { name: "Back to Main Ditto chats" })
      ).toBeVisible()
      expect(screen.getByRole("textbox", { name: "Draft" })).toBe(draft)
      expect(draft).toHaveValue("Keep this draft")
    }
  )

  it("opens account settings on the full surface and closes the app menu", async () => {
    setIsDesktop(false)
    mocks.mainSurface = "new-chat"

    render(() => <V2Shell chatFeed={<div>Chat canvas</div>} />)

    const openDrawer = async () => {
      await fireEvent.click(
        screen.getByRole("button", { name: "Open app menu" })
      )
      return screen.findByRole("dialog", {
        name: "App menu",
      })
    }

    const drawer = await openDrawer()
    await fireEvent.click(
      within(drawer).getByRole("button", { name: "Account settings" })
    )

    expect(mocks.openSettings).toHaveBeenCalledWith("general")
    expect(drawer.closest(".v2-sidebar-overlay")).toHaveClass("is-closing")
    expect(within(drawer).queryByText("Account settings detail")).toBeNull()
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(screen.getByText("Chat canvas")).toBeInTheDocument()
  })

  it("opens the same app menu from Settings with a deliberate right swipe", async () => {
    setIsDesktop(false)
    mocks.mainSurface = "settings"

    render(() => <V2Shell chatFeed={<div>Settings canvas</div>} />)

    const main = screen.getByRole("main")
    const shell = main.closest(".v2-product-shell")
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()

    await fireTouch(shell!, "touchstart", 12, 3, 220)
    await fireTouch(shell!, "touchmove", 34, 3, 222)
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()

    await fireTouch(shell!, "touchend", 72, 3, 224)

    expect(shell).toHaveClass("is-mobile-sidebar-open")
    expect(screen.getByRole("dialog", { name: "App menu" })).toBeInTheDocument()
  })

  it("accepts an inset edge swipe in an installed PWA", async () => {
    setIsDesktop(false)
    mocks.isPWA = true
    mocks.mainSurface = "new-chat"

    render(() => <V2Shell chatFeed={<div>Chat canvas</div>} />)

    const shell = screen
      .getByRole("main")
      .closest(".v2-product-shell") as HTMLElement
    await fireTouch(shell, "touchstart", 44, 8, 220)
    await fireTouch(shell, "touchmove", 70, 8, 221)
    await fireTouch(shell, "touchend", 102, 8, 222)

    expect(shell).toHaveClass("is-mobile-sidebar-open")
    expect(screen.getByRole("dialog", { name: "App menu" })).toBeInTheDocument()
  })

  it("leaves vertical scrolling, short swipes, and off-edge drags alone", async () => {
    setIsDesktop(false)
    mocks.mainSurface = "new-chat"

    render(() => <V2Shell chatFeed={<div>Chat canvas</div>} />)

    const shell = screen
      .getByRole("main")
      .closest(".v2-product-shell") as HTMLElement

    await fireTouch(shell, "touchstart", 12, 4, 120)
    await fireTouch(shell, "touchmove", 18, 4, 168)
    await fireTouch(shell, "touchend", 84, 4, 190)
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()

    await fireTouch(shell, "touchstart", 48, 5, 120)
    await fireTouch(shell, "touchmove", 120, 5, 122)
    await fireTouch(shell, "touchend", 120, 5, 122)
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()

    await fireTouch(shell, "touchstart", 12, 6, 120)
    await fireTouch(shell, "touchmove", 36, 6, 121)
    await fireTouch(shell, "touchend", 42, 6, 121)
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()

    await fireTouch(shell, "touchstart", 12, 7, 120)
    await fireTouch(shell, "touchmove", 40, 7, 121)
    await fireTouch(shell, "touchcancel", 40, 7, 121)
    await fireTouch(shell, "touchend", 82, 7, 122)
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  })

  it("lets the exposed foreground edge follow a left swipe to close", async () => {
    setIsDesktop(false)
    mocks.mainSurface = "new-chat"

    render(() => <V2Shell chatFeed={<div>Chat canvas</div>} />)
    await fireEvent.click(screen.getByRole("button", { name: "Open app menu" }))

    const main = screen.getByRole("main", { hidden: true })
    const shell = main.closest(".v2-product-shell")
    const drawer = screen.getByRole("dialog", {
      name: "App menu",
    })
    const stageDismiss = screen.getByTestId("v2-sidebar-stage-dismiss")

    await firePointer(stageDismiss, "pointerdown", 380, 1)
    await firePointer(stageDismiss, "pointermove", 320, 1)
    expect(shell).toHaveClass("is-mobile-sidebar-dragging")
    expect(shell).toHaveStyle("--v2-mobile-sidebar-drag-offset: -60px")

    await firePointer(stageDismiss, "pointerup", 320, 1)
    expect(shell).not.toHaveClass("is-mobile-sidebar-open")
    expect(shell).not.toHaveClass("is-mobile-sidebar-dragging")
    expect(drawer).toBeInTheDocument()
    expect(drawer.closest(".v2-sidebar-overlay")).toHaveClass("is-closing")
    expect(screen.getByRole("main", { hidden: true })).toBe(main)
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(screen.getByRole("main")).toBe(main)
  })

  it("settles the foreground sheet open after a short edge drag", async () => {
    setIsDesktop(false)
    mocks.mainSurface = "new-chat"

    render(() => <V2Shell chatFeed={<div>Chat canvas</div>} />)
    await fireEvent.click(screen.getByRole("button", { name: "Open app menu" }))

    const shell = screen
      .getByRole("main", { hidden: true })
      .closest(".v2-product-shell")
    const stageDismiss = screen.getByTestId("v2-sidebar-stage-dismiss")
    await firePointer(stageDismiss, "pointerdown", 380, 2)
    await firePointer(stageDismiss, "pointermove", 360, 2)
    await firePointer(stageDismiss, "pointerup", 360, 2)

    expect(shell).toHaveClass("is-mobile-sidebar-open")
    expect(shell).not.toHaveClass("is-mobile-sidebar-dragging")
    expect(shell).toHaveStyle("--v2-mobile-sidebar-drag-offset: 0px")
    expect(
      screen.getByRole("dialog", {
        name: "App menu",
      })
    ).toBeInTheDocument()
  })

  it("uses the same unified sidebar outside Chats", async () => {
    setIsDesktop(false)
    mocks.mainSurface = "friends"

    render(() => (
      <V2Shell chatFeed={<V2ProfileMenu label="Open surface profile menu" />} />
    ))

    await fireEvent.click(
      screen.getByRole("button", { name: "Open surface profile menu" })
    )
    const drawer = await screen.findByRole("dialog", {
      name: "App menu",
    })
    expect(drawer).toHaveAttribute("data-sidebar-state", "app-menu")
    expect(within(drawer).queryByRole("region", { name: "Spaces" })).toBeNull()
    expect(
      within(drawer).getByRole("navigation", { name: "Primary navigation" })
    ).toBeVisible()
    expect(
      within(drawer).queryByRole("region", { name: "Settings sections" })
    ).toBeNull()
  })

  it("keeps the app menu independent of the current Settings page", async () => {
    setIsDesktop(false)
    mocks.mainSurface = "settings"

    render(() => (
      <V2Shell chatFeed={<V2ProfileMenu label="Open settings navigation" />} />
    ))

    await fireEvent.click(
      screen.getByRole("button", { name: "Open settings navigation" })
    )
    const drawer = await screen.findByRole("dialog", {
      name: "App menu",
    })
    const drawerQueries = within(drawer)

    expect(drawer).toHaveAttribute("data-sidebar-state", "app-menu")
    expect(drawerQueries.queryByRole("region", { name: "Spaces" })).toBeNull()
    expect(
      drawerQueries.getByRole("navigation", { name: "Primary navigation" })
    ).toBeVisible()
    expect(drawerQueries.getByRole("region", { name: "Chats" })).toBeVisible()
  })

  // The settings directory in the left pane is a NARROW-view affordance: on a
  // phone the drawer is the only route into settings. On desktop the pane
  // follows the active destination, so a wide Chats view must show the thread
  // list. #2226 unified the two sidebars and dragged the mobile behavior onto
  // desktop, listing Account/Billing/Connections while Chats was active.
  it("keeps the desktop left pane on the destination, not Settings", () => {
    setIsDesktop(true)

    for (const surface of ["new-chat", "chat"] as const) {
      mocks.mainSurface = surface
      const { unmount } = render(() => (
        <V2Shell chatFeed={<div>Chat canvas</div>} />
      ))
      const sidebar = screen.getByRole("complementary", {
        name: "Ditto navigation",
      })
      expect(
        within(sidebar).getByRole("region", { name: "Sidebar context" })
      ).toBeInTheDocument()
      expect(
        within(sidebar).queryByRole("region", { name: "Settings sections" })
      ).toBeNull()
      unmount()
    }
  })

  it("toggles the desktop Settings control back to chats", () => {
    setIsDesktop(true)
    render(() => <V2Shell chatFeed={<div>Chat canvas</div>} />)
    const sidebar = screen.getByRole("complementary", {
      name: "Ditto navigation",
    })

    const settings = within(sidebar).getByRole("button", { name: "Settings" })
    const settingsGraphic = settings.querySelector("svg")!.innerHTML
    expect(settingsGraphic).not.toBe("")
    fireEvent.click(settings)
    expect(mocks.openSettings).toHaveBeenCalledOnce()

    setMainSurface("settings")
    const back = within(sidebar).getByRole("button", {
      name: "Back to Chats",
    })
    expect(back).toHaveAttribute("title", "Back to Chats")
    expect(back.querySelector("svg")!.innerHTML).not.toBe(settingsGraphic)
    fireEvent.click(back)
    expect(mocks.openPrimary).toHaveBeenCalledWith("chats")
    expect(mocks.openSettings).toHaveBeenCalledOnce()

    setMainSurface("chat")
    expect(
      within(sidebar)
        .getByRole("button", { name: "Settings" })
        .querySelector("svg")!.innerHTML
    ).toBe(settingsGraphic)
  })

  it("still shows the Settings directory in the desktop pane on Settings", () => {
    window.localStorage.removeItem("ditto.v2.desktopSidebarCollapsed")
    setIsDesktop(true)
    mocks.mainSurface = "settings"

    render(() => <V2Shell chatFeed={<div>Settings canvas</div>} />)

    const sidebar = screen.getByRole("complementary", {
      name: "Ditto navigation",
    })
    expect(
      within(sidebar).getByRole("region", { name: "Settings sections" })
    ).toBeInTheDocument()
  })

  it("keeps the shared mobile header on every surface", () => {
    setIsDesktop(false)
    const surfaces = [
      ["new-chat", "Chats"],
      ["chat", "Chats"],
      ["friends", "Social"],
      ["files", "Folders"],
      ["temporary", "Temporary chat"],
      ["settings", "Settings"],
      ["agent-tasks", "Tasks"],
      ["memories", "Memories"],
    ] as const

    for (const [surface, title] of surfaces) {
      mocks.mainSurface = surface
      const { unmount } = render(() => (
        <V2Shell chatFeed={<div>{surface} canvas</div>} />
      ))
      const header = screen.getByRole("banner")

      expect(
        within(header).getByRole("button", {
          name: "Compact memory selector",
        })
      ).toBeInTheDocument()
      expect(
        within(header).getByRole("button", { name: "No cards available" })
      ).toHaveAttribute("data-testid", "card-indicator")
      expect(
        within(header).getByRole("heading", { name: title })
      ).toBeInTheDocument()
      expect(
        within(header).getByRole("button", {
          name: "Open app menu",
        })
      ).toBeInTheDocument()
      if (surface === "chat") {
        expect(
          within(header).getByRole("button", {
            name: "Back to Main Ditto chats",
          })
        ).toBeInTheDocument()
      } else {
        expect(
          within(header).queryByRole("button", {
            name: /Back to .* chats/,
          })
        ).toBeNull()
      }

      unmount()
    }
  })
})

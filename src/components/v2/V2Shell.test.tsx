import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import V2MobileNavigation from "./V2MobileNavigation"
import V2ProfileMenu from "./V2ProfileMenu"
import V2Shell from "./V2Shell"

const mocks = vi.hoisted(() => ({
  isDesktop: true,
  mainSurface: "new-chat",
  openMainAgent: vi.fn(),
  openNewChat: vi.fn(),
  openPrimary: vi.fn(),
  openSettings: vi.fn(),
  openSearch: vi.fn(),
  openShortcutsModal: vi.fn(),
}))

// V2Shell registers global shortcuts. @tanstack/solid-hotkeys pulls in
// solid-store, whose dist ships raw .jsx that vitest externalises and Node
// cannot load — so every test whose subject imports it mocks the module, the
// same way GraphSwitcher, SendMessage, QuickSearch, and ComposeModal do.
vi.mock("@tanstack/solid-hotkeys", () => ({ createHotkey: vi.fn() }))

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

vi.mock("@/components/v2/V2CreateSheet", () => ({
  default: () => <button type="button">Create</button>,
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
  default: (props: { forceSettings?: boolean }) => (
    <section
      aria-label={
        props.forceSettings || mocks.mainSurface === "settings"
          ? "Settings sections"
          : "Sidebar context"
      }
    >
      Sidebar context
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
  default: (props: { compact?: boolean }) => (
    <div
      class="v2-workspace-context"
      classList={{ "is-compact": !!props.compact }}
    >
      <button type="button" class="v2-workspace-trigger">
        {props.compact ? "Compact memory selector" : "Memory selector"}
      </button>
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

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ displayName: "Alan", email: "alan@example.com" }),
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
  useMediaQuery: () => () => mocks.isDesktop,
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  mainSurface: () => mocks.mainSurface,
  settingsReturnSurface: () => "new-chat",
  requestFiles: vi.fn(),
  requestFriends: vi.fn(),
  requestNewChat: vi.fn(),
  requestSearch: vi.fn(),
  requestSettings: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => null,
    sessions: () => [],
    setActiveThreadId: vi.fn(),
  }),
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openMainAgent: mocks.openMainAgent,
    openNewChat: mocks.openNewChat,
    openPrimary: mocks.openPrimary,
    openSettings: mocks.openSettings,
    openSearch: mocks.openSearch,
  }),
}))

// V2Shell owns the global shortcuts TopBar used to register, so it now reaches
// for the modal store. Mocked like every other hook here to keep this a shell
// layout test rather than dragging in the real modal graph.
vi.mock("@/hooks/useModal", () => ({
  ModalId: { keyboardShortcuts: 11 },
  useModal: () => ({ createOpenHandler: () => mocks.openShortcutsModal }),
}))

describe("V2Shell desktop sidebar", () => {
  const expectDesktopPrimaryNavigation = (): void => {
    const navigation = screen.getByRole("navigation", {
      name: "Primary navigation",
    })

    for (const destination of ["Chats", "Folders", "Social", "Search"]) {
      const button = within(navigation).getByRole("button", {
        name: destination,
      })
      expect(button).toBeInTheDocument()
      expect(button).toHaveAttribute("aria-label", destination)
      expect(button).toHaveAttribute("title", destination)
    }
    expect(within(navigation).getAllByRole("button")).toHaveLength(4)
  }

  beforeEach(() => {
    mocks.isDesktop = true
    mocks.mainSurface = "new-chat"
    vi.clearAllMocks()
  })

  it("keeps one persistent desktop sidebar state", () => {
    render(() => <V2Shell chatFeed={<div>Chat canvas</div>} />)

    const sidebar = screen.getByRole("complementary", {
      name: "Ditto navigation",
    })
    expect(sidebar).toHaveAttribute("data-sidebar-state", "unified")
    expect(within(sidebar).getByText("Menu")).toBeInTheDocument()
    expect(within(sidebar).getByText("Memory selector")).toBeInTheDocument()
    // Desktop's left pane belongs to the active destination (Chats -> thread
    // list), not to Settings. The inline settings directory is the narrow-view
    // affordance only; surfacing it on a wide Chats view was the #2226
    // regression.
    expect(
      within(sidebar).getByRole("region", { name: "Sidebar context" })
    ).toBeInTheDocument()
    expect(
      within(sidebar).getByRole("button", { name: "Show settings" })
    ).toBeInTheDocument()
    expect(
      within(sidebar).queryByRole("region", { name: "Settings sections" })
    ).toBeNull()
    expect(
      within(sidebar).getByRole("button", { name: "Create" })
    ).toBeVisible()
    expect(screen.queryByText("Compact memory selector")).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Collapse sidebar" })
    ).toBeNull()
    expect(screen.queryByRole("button", { name: "Expand sidebar" })).toBeNull()
    expectDesktopPrimaryNavigation()
  })

  it("keeps Friends contextual and removes generic account commands", () => {
    mocks.mainSurface = "friends"

    render(() => <V2Shell chatFeed={<div>Friends canvas</div>} />)

    expect(screen.getByText("Memory selector")).toBeInTheDocument()
    expect(screen.getByText("Menu")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "New chat" })).toBeNull()
    expect(screen.getByRole("button", { name: "Create" })).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Show settings" })
    ).toBeInTheDocument()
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
    expect(screen.queryByText("Memory selector")).toBeNull()
    expect(screen.queryByText("Compact memory selector")).toBeNull()
    expect(screen.queryByRole("button", { name: "New chat" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Create" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Show settings" })).toBeNull()
    expect(
      screen.queryByRole("button", { name: /Open usage\. Balance/ })
    ).toBeNull()
    expectDesktopPrimaryNavigation()
  })

  it.each(["search", "memories", "agent-tasks"])(
    "uses the same full sidebar on %s without rail states",
    (surface) => {
      mocks.mainSurface = surface

      render(() => <V2Shell chatFeed={<div>{surface} canvas</div>} />)

      expect(screen.getByText("Memory selector")).toBeInTheDocument()
      expect(screen.getByText("Menu")).toBeInTheDocument()
      expect(screen.queryByText("Compact memory selector")).toBeNull()
      expect(screen.queryByRole("button", { name: "New chat" })).toBeNull()
      expect(screen.getByRole("button", { name: "Create" })).toBeInTheDocument()
      expect(
        screen.getByRole("button", { name: "Show settings" })
      ).toBeInTheDocument()
      expect(
        screen.queryByRole("button", { name: /Open usage\. Balance/ })
      ).toBeNull()
      expect(
        screen.queryByRole("button", { name: "Expand sidebar" })
      ).toBeNull()
      expectDesktopPrimaryNavigation()
    }
  )

  it("gives desktop Files its folder header and settings control", () => {
    mocks.mainSurface = "files"

    render(() => <V2Shell chatFeed={<div>Files canvas</div>} />)

    const sidebar = screen.getByRole("complementary", {
      name: "Ditto navigation",
    })
    expect(
      sidebar.querySelector(".v2-mobile-utility-header > span")
    ).toHaveTextContent("Files")
    expect(
      within(sidebar).getByRole("button", { name: "Show settings" })
    ).toBeInTheDocument()
    expect(within(sidebar).getByText("Memory selector")).toBeInTheDocument()
    expectDesktopPrimaryNavigation()
  })

  it.each([
    "new-chat",
    "friends",
    "files",
    "search",
    "memories",
    "agent-tasks",
  ])(
    "swaps the desktop %s sidebar to Settings without remounting main",
    async (surface) => {
      mocks.mainSurface = surface

      render(() => <V2Shell chatFeed={<div>{surface} canvas</div>} />)

      const sidebar = screen.getByRole("complementary", {
        name: "Ditto navigation",
      })
      const main = screen.getByRole("main")
      await fireEvent.click(
        within(sidebar).getByRole("button", { name: "Show settings" })
      )

      expect(
        within(sidebar).getByRole("region", { name: "Settings sections" })
      ).toBeInTheDocument()
      expect(screen.getByRole("main")).toBe(main)
      expect(
        within(sidebar).getByRole("button", {
          name: surface === "files" ? "Back to Files" : "Back to Menu",
        })
      ).toBeInTheDocument()
    }
  )

  it("leaves mobile create actions with their owning surface", () => {
    mocks.isDesktop = false
    mocks.mainSurface = "friends"

    render(() => <V2Shell chatFeed={<div>Friends canvas</div>} />)

    // The shell chrome itself stays clear of Create; it belongs to the sidebar
    // command area and to the surface that owns the thing being created.
    expect(screen.queryByRole("button", { name: "Create" })).toBeNull()
  })

  it("keeps Create reachable in the mobile utility drawer", async () => {
    // Desktop sidebars now use contextual actions, while the utility drawer
    // remains the mobile entry point for creation that has no owning surface.
    mocks.isDesktop = false
    mocks.mainSurface = "new-chat"

    render(() => <V2Shell chatFeed={<div>Chat canvas</div>} />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Open profile menu" })
    )

    const drawer = await screen.findByRole("dialog", {
      name: "Account and workspace sidebar",
    })
    expect(
      within(drawer).getByRole("button", { name: "Create" })
    ).toBeInTheDocument()
  })

  it("uses the board navigation names and icons on the shared mobile dock", () => {
    mocks.isDesktop = false
    mocks.mainSurface = "new-chat"

    render(() => (
      <V2Shell
        chatFeed={
          <div class="v2-mobile-command-region">
            <div>Chat canvas</div>
            <V2MobileNavigation />
          </div>
        }
      />
    ))

    const expectedDestinations = [
      ["Chats", "chats", "chats-double-bubble"],
      ["Folders", "files", "files-folder-stack"],
      ["Social", "friends", "friends-sparkle"],
      ["Search", "search", "search-sparkle"],
    ] as const

    for (const [label, destination, providedIcon] of expectedDestinations) {
      const icon = screen
        .getByRole("button", { name: label })
        .querySelector(`[data-v2-navigation-icon="${destination}"]`)
      expect(icon).toHaveAttribute("data-v2-icon-source", "provided")
      expect(icon).toHaveAttribute("data-v2-provided-icon", providedIcon)
      expect(icon).not.toHaveAttribute("data-hugeicon-icon")
    }
  })

  it("keeps the shared mobile dock beside Files contextual controls", () => {
    mocks.isDesktop = false
    mocks.mainSurface = "files"

    render(() => (
      <V2Shell
        chatFeed={
          <>
            <div class="v2-files-surface">
              <div class="v2-file-actions">File actions</div>
              <div class="v2-editor-header">Editor header</div>
            </div>
            <div class="v2-mobile-command-region">
              <V2MobileNavigation />
            </div>
          </>
        }
      />
    ))

    expect(screen.getByRole("navigation", { name: "Primary" })).toBeVisible()
    expect(screen.getByRole("button", { name: "Folders" })).toBeInTheDocument()
    expect(screen.getByText("File actions")).toBeInTheDocument()
    expect(screen.getByText("Editor header")).toBeInTheDocument()
  })

  it("uses the mobile profile and card controls without a Live-mode action", () => {
    mocks.isDesktop = false
    mocks.mainSurface = "new-chat"

    render(() => <V2Shell chatFeed={<div>Chat canvas</div>} />)

    const header = screen.getByRole("banner")
    expect(
      within(header).getByRole("button", { name: "Open profile menu" })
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

  it("opens a utility drawer without duplicating the current chat surface", async () => {
    mocks.isDesktop = false
    mocks.mainSurface = "new-chat"

    render(() => <V2Shell chatFeed={<div>Chat canvas</div>} />)

    const profileTrigger = screen.getByRole("button", {
      name: "Open profile menu",
    })
    expect(profileTrigger).toHaveAttribute("aria-haspopup", "dialog")
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()

    await fireEvent.click(profileTrigger)

    const drawer = await screen.findByRole("dialog", {
      name: "Account and workspace sidebar",
    })
    const drawerQueries = within(drawer)
    expect(drawerQueries.getByText("Menu")).toBeInTheDocument()
    expect(drawerQueries.getByText("Memory selector")).toBeInTheDocument()
    expect(
      drawerQueries.getByRole("region", { name: "Settings sections" })
    ).toBeInTheDocument()
    expect(drawer).toHaveAttribute("data-sidebar-state", "unified")
    expect(drawerQueries.queryByRole("region", { name: "Chats" })).toBeNull()
    expect(screen.getByText("Chat canvas")).toBeInTheDocument()
    expect(
      drawerQueries.queryByRole("navigation", { name: "Primary navigation" })
    ).toBeNull()

    await fireEvent.click(
      drawerQueries.getByRole("button", { name: "Close sidebar" })
    )
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })

  it("opens scoped settings inside the utility drawer", async () => {
    mocks.isDesktop = false
    mocks.mainSurface = "new-chat"

    render(() => <V2Shell chatFeed={<div>Chat canvas</div>} />)

    const openDrawer = async () => {
      await fireEvent.click(
        screen.getByRole("button", { name: "Open profile menu" })
      )
      return screen.findByRole("dialog", {
        name: "Account and workspace sidebar",
      })
    }

    const drawer = await openDrawer()
    await fireEvent.click(
      within(drawer).getByRole("button", { name: "Account" })
    )
    expect(
      await within(drawer).findByText("Account settings detail")
    ).toBeVisible()
    expect(screen.getByText("Chat canvas")).toBeInTheDocument()
  })

  it("uses the same unified sidebar outside Chats", async () => {
    mocks.isDesktop = false
    mocks.mainSurface = "friends"

    render(() => (
      <V2Shell chatFeed={<V2ProfileMenu label="Open surface profile menu" />} />
    ))

    await fireEvent.click(
      screen.getByRole("button", { name: "Open surface profile menu" })
    )
    const drawer = await screen.findByRole("dialog", {
      name: "Account and workspace sidebar",
    })
    expect(drawer).toHaveAttribute("data-sidebar-state", "unified")
    expect(
      within(drawer).getByRole("region", { name: "Settings sections" })
    ).toBeInTheDocument()
    expect(
      within(drawer).queryByRole("navigation", { name: "Primary navigation" })
    ).toBeNull()
    expect(within(drawer).queryByRole("region", { name: "Chats" })).toBeNull()
  })

  it("shows contextual Settings sections instead of chats in the mobile drawer", async () => {
    mocks.isDesktop = false
    mocks.mainSurface = "settings"

    render(() => (
      <V2Shell chatFeed={<V2ProfileMenu label="Open settings navigation" />} />
    ))

    await fireEvent.click(
      screen.getByRole("button", { name: "Open settings navigation" })
    )
    const drawer = await screen.findByRole("dialog", {
      name: "Settings navigation",
    })
    const drawerQueries = within(drawer)

    expect(drawer).toHaveAttribute("data-sidebar-state", "unified")
    expect(
      drawerQueries.getByRole("region", { name: "Settings sections" })
    ).toBeInTheDocument()
    expect(
      drawerQueries.queryByRole("navigation", { name: "Primary navigation" })
    ).toBeNull()
    expect(drawerQueries.queryByRole("region", { name: "Chats" })).toBeNull()
  })

  // The settings directory in the left pane is a NARROW-view affordance: on a
  // phone the drawer is the only route into settings. On desktop the pane
  // follows the active destination, so a wide Chats view must show the thread
  // list. #2226 unified the two sidebars and dragged the mobile behavior onto
  // desktop, listing Account/Billing/Connections while Chats was active.
  it("keeps the desktop left pane on the destination, not Settings", () => {
    mocks.isDesktop = true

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

  it("still shows the Settings directory in the desktop pane on Settings", () => {
    mocks.isDesktop = true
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
    mocks.isDesktop = false
    const surfaces = [
      ["new-chat", "Chats"],
      ["chat", "Chats"],
      ["friends", "Social"],
      ["files", "Folders"],
      ["search", "Search"],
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
          name: surface === "chat" ? "Back to chats" : "Open profile menu",
        })
      ).toBeInTheDocument()

      unmount()
    }
  })
})

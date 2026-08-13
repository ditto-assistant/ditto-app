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
  startLiveMode: vi.fn(),
  stopLiveMode: vi.fn(),
  liveActive: false,
}))

vi.mock("@/components/v2/V2ActivityIsland", () => ({
  default: () => (
    <button type="button" aria-label="Open Ditto activity">
      @ditto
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
  default: () => (
    <section
      aria-label={
        mocks.mainSurface === "settings"
          ? "Settings sections"
          : "Sidebar context"
      }
    >
      Sidebar context
    </section>
  ),
}))

vi.mock("@/components/v2/V2WorkspaceStrip", () => ({
  default: () => <div>Life and Work workspace selector</div>,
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

vi.mock("@/contexts/LiveModeContext", () => ({
  useLiveMode: () => ({
    isActive: () => mocks.liveActive,
    startLiveMode: mocks.startLiveMode,
    stopLiveMode: mocks.stopLiveMode,
  }),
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
  }),
}))

describe("V2Shell desktop sidebar", () => {
  beforeEach(() => {
    mocks.isDesktop = true
    mocks.mainSurface = "new-chat"
    mocks.liveActive = false
    vi.clearAllMocks()
  })

  it("collapses the master sidebar into the global rail", async () => {
    render(() => <V2Shell chatFeed={<div>Chat canvas</div>} />)

    expect(
      screen.getByText("Life and Work workspace selector")
    ).toBeInTheDocument()
    expect(screen.getByText("Settings control")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Open Account settings" })
    ).toHaveClass("v2-profile-expanded")
    expect(screen.getByText("@alan")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Open usage. Balance $2.50" })
    ).toBeInTheDocument()

    await fireEvent.click(
      screen.getByRole("button", { name: "Collapse sidebar" })
    )

    // Collapsing swaps in the rail rather than emptying the column: workspace
    // and settings stay reachable, and only the expanded identity is dropped.
    expect(document.querySelector(".v2-desktop-sidebar")).toBeNull()
    expect(document.querySelector(".v2-desktop-global-rail")).not.toBeNull()
    expect(
      screen.getByText("Life and Work workspace selector")
    ).toBeInTheDocument()
    expect(screen.getByText("Settings control")).toBeInTheDocument()
    expect(screen.queryByText("@alan")).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Expand sidebar" })
    ).toBeInTheDocument()
  })

  it("uses the rail on surfaces that own their own directory", () => {
    // Files carries its directory in the main pane, so a second list in a
    // master sidebar would just compete with it.
    mocks.mainSurface = "files"

    render(() => <V2Shell chatFeed={<div>Files canvas</div>} />)

    expect(document.querySelector(".v2-desktop-sidebar")).toBeNull()
    expect(document.querySelector(".v2-desktop-global-rail")).not.toBeNull()
    expect(document.querySelector(".v2-product-shell")).toHaveClass(
      "has-desktop-global-rail"
    )
    // Nothing to expand into on this surface, so the affordance stays hidden.
    expect(screen.queryByRole("button", { name: "Expand sidebar" })).toBeNull()
  })

  it("keeps the master sidebar on chat, friends, and settings", () => {
    for (const surface of ["new-chat", "chat", "friends", "settings"]) {
      mocks.mainSurface = surface
      const view = render(() => <V2Shell chatFeed={<div>Canvas</div>} />)
      expect(document.querySelector(".v2-desktop-sidebar")).not.toBeNull()
      expect(document.querySelector(".v2-desktop-global-rail")).toBeNull()
      view.unmount()
    }
  })

  it("leaves mobile create actions with their owning surface", () => {
    mocks.isDesktop = false
    mocks.mainSurface = "friends"

    render(() => <V2Shell chatFeed={<div>Friends canvas</div>} />)

    // The shell chrome itself stays clear of Create; it belongs to the sidebar
    // command area and to the surface that owns the thing being created.
    expect(screen.queryByRole("button", { name: "Create" })).toBeNull()
  })

  it("carries Create in the mobile drawer, like the desktop sidebar", async () => {
    // Create used to be gated on the sidebar being persistent, so the drawer —
    // the same component, same command area — dropped it, and New agent had no
    // entry point anywhere on a phone.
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
      ["Chats", "chats"],
      ["Files", "files"],
      ["Friends", "friends"],
      ["Search", "search"],
    ] as const

    for (const [label, destination] of expectedDestinations) {
      expect(
        screen
          .getByRole("button", { name: label })
          .querySelector(`[data-v2-navigation-icon="${destination}"]`)
      ).not.toBeNull()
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
    expect(screen.getByRole("button", { name: "Files" })).toBeInTheDocument()
    expect(screen.getByText("File actions")).toBeInTheDocument()
    expect(screen.getByText("Editor header")).toBeInTheDocument()
  })

  it("uses the preferred mobile Ditto header and a real Live-mode action", async () => {
    mocks.isDesktop = false
    mocks.mainSurface = "new-chat"

    render(() => <V2Shell chatFeed={<div>Chat canvas</div>} />)

    expect(screen.getByText("@ditto")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Open profile menu" })
    ).toBeInTheDocument()
    await fireEvent.click(
      screen.getByRole("button", { name: "Start live mode" })
    )
    expect(mocks.startLiveMode).toHaveBeenCalledOnce()
    expect(
      screen.getAllByRole("button", { name: "Open Ditto activity" })
    ).toHaveLength(1)
  })

  it("opens one real navigation drawer from the mobile profile circle", async () => {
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
    expect(drawerQueries.getByText("Alan")).toBeInTheDocument()
    expect(drawerQueries.getByText("@alan")).toBeInTheDocument()
    expect(
      drawerQueries.getByRole("region", { name: "Chats" })
    ).toBeInTheDocument()
    expect(
      drawerQueries.getByRole("button", { name: "Search Ditto" })
    ).toBeInTheDocument()
    expect(
      drawerQueries.getByRole("button", { name: "Open Account settings" })
    ).toBeInTheDocument()
    expect(drawerQueries.getByText("Settings control")).toBeInTheDocument()

    for (const destination of ["Chats", "Files", "Friends", "Search"]) {
      expect(
        drawerQueries.getByRole("button", { name: destination })
      ).toBeInTheDocument()
    }

    await fireEvent.click(
      drawerQueries.getByRole("button", { name: "Search Ditto" })
    )
    expect(mocks.openPrimary).toHaveBeenCalledWith("search")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })

  it("routes Account and Settings from the drawer and closes it", async () => {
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

    let drawer = await openDrawer()
    await fireEvent.click(
      within(drawer).getByRole("button", { name: "Open Account settings" })
    )
    expect(mocks.openSettings).toHaveBeenCalledWith("general")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())

    drawer = await openDrawer()
    await fireEvent.click(within(drawer).getByText("Settings control"))
    expect(mocks.openSettings).toHaveBeenCalledWith()
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })

  it("keeps the mobile drawer on the real chat directory outside Chats", async () => {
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
    expect(
      within(drawer).getByRole("region", { name: "Chats" })
    ).toBeInTheDocument()
    expect(within(drawer).queryByText("Sidebar context")).toBeNull()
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
      name: "Account and workspace sidebar",
    })
    const drawerQueries = within(drawer)

    expect(
      drawerQueries.getByRole("region", { name: "Settings sections" })
    ).toBeInTheDocument()
    expect(drawerQueries.queryByRole("region", { name: "Chats" })).toBeNull()
    expect(
      drawerQueries.queryByRole("button", { name: "Search Ditto" })
    ).toBeNull()
  })

  it("renders one shared Ditto activity control on non-chat mobile surfaces", () => {
    mocks.isDesktop = false
    mocks.mainSurface = "files"

    render(() => <V2Shell chatFeed={<div>Files canvas</div>} />)

    expect(
      screen.getAllByRole("button", { name: "Open Ditto activity" })
    ).toHaveLength(1)
  })
})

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
import {
  setV2CardAttentionCount,
  showV2Chat,
  v2CardSurfaceView,
} from "./v2CardSurfaceState"
import {
  enqueueActivityIslandNotification,
  resetActivityIslandNotificationsForTests,
} from "@/lib/activityIslandNotifications"

const mocks = vi.hoisted(() => ({
  isDesktop: true,
  mainSurface: "new-chat",
  openMainAgent: vi.fn(),
  openNewChat: vi.fn(),
  openPrimary: vi.fn(),
  openSettings: vi.fn(),
  openSearch: vi.fn(),
  openShortcutsModal: vi.fn(),
  startLiveMode: vi.fn(),
  stopLiveMode: vi.fn(),
  liveActive: false,
  genUIEnabled: true,
  presentationMode: "software" as
    | "software"
    | "physical"
    | "notch"
    | "resolving",
}))

// V2Shell registers global shortcuts. @tanstack/solid-hotkeys pulls in
// solid-store, whose dist ships raw .jsx that vitest externalises and Node
// cannot load — so every test whose subject imports it mocks the module, the
// same way GraphSwitcher, SendMessage, QuickSearch, and ComposeModal do.
vi.mock("@tanstack/solid-hotkeys", () => ({ createHotkey: vi.fn() }))

vi.mock("@/components/v2/V2ActivityIsland", () => ({
  default: () => (
    <button type="button" aria-label="Open Ditto activity">
      @ditto
    </button>
  ),
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => () => mocks.genUIEnabled,
}))

vi.mock("@/lib/activityIslandDevice", () => ({
  activityIslandPresentationMode: () => mocks.presentationMode,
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
    <div>{props.compact ? "Compact memory selector" : "Memory selector"}</div>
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
  beforeEach(() => {
    mocks.isDesktop = true
    mocks.mainSurface = "new-chat"
    mocks.liveActive = false
    mocks.genUIEnabled = true
    mocks.presentationMode = "software"
    setV2CardAttentionCount(0)
    showV2Chat()
    resetActivityIslandNotificationsForTests()
    vi.clearAllMocks()
  })

  it("keeps the compact global controls when the master sidebar collapses", async () => {
    render(() => <V2Shell chatFeed={<div>Chat canvas</div>} />)

    expect(screen.getByText("Memory selector")).toBeInTheDocument()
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

    expect(screen.queryByText("Memory selector")).not.toBeInTheDocument()
    expect(screen.getByText("Compact memory selector")).toBeInTheDocument()
    expect(screen.getByText("Settings control")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Open Account settings" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Expand sidebar" })
    ).toBeInTheDocument()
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

  it("marks the persistent island as notch-attached on a notched iPhone", () => {
    mocks.isDesktop = false
    mocks.mainSurface = "new-chat"
    mocks.presentationMode = "notch"

    const { container } = render(() => (
      <V2Shell chatFeed={<div>Chat canvas</div>} />
    ))

    expect(container.querySelector(".v2-persistent-island")).toHaveClass(
      "is-notch-attached"
    )
  })

  it("moves GenUI attention into the header on physical-island phones", async () => {
    mocks.isDesktop = false
    mocks.mainSurface = "new-chat"
    mocks.presentationMode = "physical"
    setV2CardAttentionCount(3)

    render(() => <V2Shell chatFeed={<div>Chat canvas</div>} />)

    const attention = screen.getByRole("button", {
      name: "Show 3 cards needing attention",
    })
    expect(attention).toBeInTheDocument()
    await fireEvent.click(attention)
    expect(v2CardSurfaceView()).toBe("cards")
    expect(attention).toHaveAccessibleName("Show chat")
  })

  it("temporarily clears the physical header badge for a liquid alert", () => {
    mocks.isDesktop = false
    mocks.mainSurface = "new-chat"
    mocks.presentationMode = "physical"
    setV2CardAttentionCount(2)
    enqueueActivityIslandNotification({
      id: "shell-notification",
      kind: "file_shared",
      eyebrow: "Files",
      title: "Ada shared a file",
      body: "Project notes",
    })

    render(() => <V2Shell chatFeed={<div>Chat canvas</div>} />)

    expect(
      screen.queryByRole("button", { name: "Show 2 cards needing attention" })
    ).toBeNull()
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
    expect(drawerQueries.queryByRole("region", { name: "Chats" })).toBeNull()
    expect(screen.getByText("Chat canvas")).toBeInTheDocument()
    for (const destination of ["Chats", "Files", "Friends", "Search"]) {
      expect(
        drawerQueries.queryByRole("button", { name: destination })
      ).not.toBeInTheDocument()
    }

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

  it("keeps the mobile drawer utility-only outside Chats", async () => {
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
      within(drawer).getByRole("region", { name: "Settings sections" })
    ).toBeInTheDocument()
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

    expect(
      drawerQueries.getByRole("region", { name: "Settings sections" })
    ).toBeInTheDocument()
    expect(drawerQueries.queryByRole("region", { name: "Chats" })).toBeNull()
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

import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { For } from "solid-js"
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
  V2SettingsSidebarContext: (props: {
    onSelectTab?: (tab: string) => void
  }) => (
    <section aria-label="Settings sections">
      <For each={["Account", "Interface"]}>
        {(tab) => (
          <button type="button" onClick={() => props.onSelectTab?.(tab)}>
            {tab}
          </button>
        )}
      </For>
    </section>
  ),
}))

vi.mock("@/components/modals/Settings/Settings", () => ({
  SettingsSurfaceContent: () => <div>Settings surface</div>,
}))

vi.mock("@/components/modals/Settings/settingsNav", () => ({
  settingsNavTitleForTab: (tab: string) => `${tab} settings`,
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

  it("uses the mobile workspace selector and removes its controls when collapsed", async () => {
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

    expect(
      screen.queryByText("Life and Work workspace selector")
    ).not.toBeInTheDocument()
    expect(screen.queryByText("Settings control")).not.toBeInTheDocument()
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

  it("opens the Menu drawer from the mobile profile circle", async () => {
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
    // Menu: the workspace switcher over the settings directory.
    expect(drawerQueries.getByText("Menu")).toBeInTheDocument()
    expect(
      drawerQueries.getByText("Life and Work workspace selector")
    ).toBeInTheDocument()
    expect(
      drawerQueries.getByRole("region", { name: "Settings sections" })
    ).toBeInTheDocument()
    // Create stays: the drawer is a phone's only path to a new agent.
    expect(
      drawerQueries.getByRole("button", { name: "Create" })
    ).toBeInTheDocument()
    // Navigation belongs to the dock now, not a second list inside the drawer.
    expect(drawerQueries.queryByRole("region", { name: "Chats" })).toBeNull()
  })

  it("drills into a settings tab without navigating the shell", async () => {
    mocks.isDesktop = false
    mocks.mainSurface = "new-chat"

    render(() => <V2Shell chatFeed={<div>Chat canvas</div>} />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Open profile menu" })
    )
    const drawer = await screen.findByRole("dialog", {
      name: "Account and workspace sidebar",
    })

    await fireEvent.click(within(drawer).getByText("Interface"))

    // The tab opens inside the drawer, so dismissing it returns the user to
    // the surface they started on rather than stranding them in Settings.
    await waitFor(() =>
      expect(within(drawer).getByText("Settings surface")).toBeInTheDocument()
    )
    expect(mocks.openSettings).not.toHaveBeenCalled()
    expect(within(drawer).queryByText("Menu")).toBeNull()

    await fireEvent.click(
      within(drawer).getByRole("button", { name: "Back to menu" })
    )
    await waitFor(() =>
      expect(within(drawer).getByText("Menu")).toBeInTheDocument()
    )
  })

  it("shows the same Menu drawer on every non-settings surface", async () => {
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
    expect(within(drawer).getByText("Menu")).toBeInTheDocument()
    expect(within(drawer).queryByRole("region", { name: "Chats" })).toBeNull()
  })

  it("is the plain section directory on the Settings surface", async () => {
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

    expect(drawerQueries.getByText("Settings")).toBeInTheDocument()
    expect(
      drawerQueries.getByRole("region", { name: "Settings sections" })
    ).toBeInTheDocument()
    // No Menu chrome here: the surface behind it is already Settings.
    expect(drawerQueries.queryByText("Menu")).toBeNull()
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

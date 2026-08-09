import { fireEvent, render, screen, within } from "@solidjs/testing-library"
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
  setAppearance: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
  settingsTab: "general",
  startLiveMode: vi.fn(),
  stopLiveMode: vi.fn(),
  liveActive: false,
  theme: "dark",
}))

vi.mock("@/components/appearance-provider", () => ({
  useAppearance: () => ({
    appearance: () => ({ theme: mocks.theme }),
    setAppearance: mocks.setAppearance,
  }),
}))

vi.mock("@/components/v2/V2ActivityIsland", () => ({
  default: () => (
    <button type="button" aria-label="Open Ditto activity">
      @ditto
    </button>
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
      <button type="button" onClick={() => props.onSelectTab?.("general")}>
        Account
      </button>
      <button type="button" onClick={() => props.onSelectTab?.("preferences")}>
        Interface
      </button>
      <button type="button" onClick={() => props.onSelectTab?.("usage")}>
        Usage
      </button>
      <button type="button" onClick={() => props.onSelectTab?.("memory")}>
        Memory
      </button>
      <button type="button" onClick={() => props.onSelectTab?.("danger")}>
        Danger Zone
      </button>
    </section>
  ),
}))

vi.mock("@/components/modals/Settings/Settings", () => ({
  SettingsSurfaceContent: (props: { activeTab?: () => string }) => (
    <div>Rendered settings: {props.activeTab?.() ?? mocks.settingsTab}</div>
  ),
}))

vi.mock("@/components/v2/V2WorkspaceStrip", () => ({
  default: () => <div>Life and Work workspace selector</div>,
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
  settingsSurfaceTab: () => mocks.settingsTab,
  setSettingsSurfaceTab: (tab: string) => {
    mocks.settingsTab = tab
    mocks.setSettingsSurfaceTab(tab)
  },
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
    mocks.theme = "dark"
    mocks.settingsTab = "general"
    vi.clearAllMocks()
  })

  it("collapses a master sidebar into the persistent global rail", async () => {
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
      screen.getByText("Life and Work workspace selector")
    ).toBeInTheDocument()
    expect(screen.getByText("Settings control")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Open Account settings" })
    ).toHaveClass("v2-avatar-button")
    expect(
      screen.queryByRole("button", { name: "Open usage. Balance $2.50" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("navigation", { name: "Primary navigation" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Expand sidebar" })
    ).toBeInTheDocument()
  })

  it.each(["files", "search", "memories", "agent-tasks"])(
    "gives the %s browser surface a global rail instead of a duplicate master sidebar",
    (surface) => {
      mocks.mainSurface = surface

      render(() => <V2Shell chatFeed={<div>Browser canvas</div>} />)

      expect(document.querySelector(".v2-desktop-global-rail")).not.toBeNull()
      expect(screen.queryByText("Sidebar context")).not.toBeInTheDocument()
      expect(
        screen.queryByRole("button", { name: "Open usage. Balance $2.50" })
      ).not.toBeInTheDocument()
      expect(
        screen.getByRole("navigation", { name: "Primary navigation" })
      ).toBeInTheDocument()
      expect(
        screen.queryByRole("button", { name: "Expand sidebar" })
      ).not.toBeInTheDocument()
    }
  )

  it("leaves mobile create actions with their owning surface", () => {
    mocks.isDesktop = false
    mocks.mainSurface = "friends"

    render(() => <V2Shell chatFeed={<div>Friends canvas</div>} />)

    expect(screen.queryByRole("button", { name: "Create" })).toBeNull()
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
      screen.getByRole("button", { name: "Open sidebar" })
    ).toBeInTheDocument()
    expect(
      screen
        .getByRole("button", { name: "Open sidebar" })
        .querySelector('[data-v2-icon="sidebar"]')
    ).not.toBeNull()
    await fireEvent.click(
      screen.getByRole("button", { name: "Start live mode" })
    )
    expect(mocks.startLiveMode).toHaveBeenCalledOnce()
    expect(
      screen.getAllByRole("button", { name: "Open Ditto activity" })
    ).toHaveLength(1)
  })

  it("opens a functional sidebar from the mobile sidebar button", async () => {
    mocks.isDesktop = false
    mocks.mainSurface = "new-chat"

    render(() => <V2Shell chatFeed={<div>Chat canvas</div>} />)

    const profileTrigger = screen.getByRole("button", {
      name: "Open sidebar",
    })
    expect(profileTrigger).toHaveAttribute("aria-haspopup", "dialog")
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()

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

    await fireEvent.click(
      sidebarQueries.getByRole("button", { name: "Interface" })
    )

    expect(mocks.setSettingsSurfaceTab).not.toHaveBeenCalled()
    expect(mocks.openSettings).not.toHaveBeenCalled()
    expect(screen.getByText("Chat canvas")).toBeInTheDocument()
    expect(
      screen.getByRole("dialog", { name: "Account and workspace sidebar" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("region", { name: "Interface settings" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Back to menu" })
    ).toBeInTheDocument()

    expect(
      await screen.findByText("Rendered settings: preferences")
    ).toBeVisible()

    await fireEvent.click(screen.getByRole("button", { name: "Back to menu" }))
    await fireEvent.click(screen.getByRole("button", { name: "Memory" }))
    expect(await screen.findByText("Rendered settings: memory")).toBeVisible()
    expect(
      screen.getByRole("region", { name: "Memory settings" })
    ).toHaveTextContent("Rendered settings: memory")
    expect(mocks.setSettingsSurfaceTab).not.toHaveBeenCalled()
    expect(mocks.openSettings).not.toHaveBeenCalled()
    expect(screen.getByText("Chat canvas")).toBeInTheDocument()
  })

  it("keeps the current screen mounted while drilling into drawer settings", async () => {
    mocks.isDesktop = false
    mocks.mainSurface = "new-chat"

    render(() => <V2Shell chatFeed={<div>Stable chat canvas</div>} />)

    const originalCanvas = screen.getByText("Stable chat canvas")
    await fireEvent.click(screen.getByRole("button", { name: "Open sidebar" }))
    await fireEvent.click(screen.getByRole("button", { name: "Interface" }))

    expect(
      await screen.findByText("Rendered settings: preferences")
    ).toBeVisible()
    expect(screen.getByText("Stable chat canvas")).toBe(originalCanvas)
    expect(mocks.setSettingsSurfaceTab).not.toHaveBeenCalled()
    expect(mocks.openSettings).not.toHaveBeenCalled()
  })

  it("opens the same global sidebar from surface profile triggers", async () => {
    mocks.isDesktop = false
    mocks.mainSurface = "friends"

    render(() => (
      <V2Shell chatFeed={<V2ProfileMenu label="Open surface profile menu" />} />
    ))

    await fireEvent.click(
      screen.getByRole("button", { name: "Open surface profile menu" })
    )
    expect(
      await screen.findByRole("dialog", {
        name: "Account and workspace sidebar",
      })
    ).toBeInTheDocument()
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
    expect(
      drawerQueries.queryByRole("navigation", { name: "Primary navigation" })
    ).toBeNull()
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

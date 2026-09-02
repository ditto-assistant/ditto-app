import { fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import V2AccountSurface from "./V2AccountSurface"
import { V2ShellNavigationContext } from "./V2ShellNavigationContext"

const mocks = vi.hoisted(() => ({
  requestSettings: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
  settingsTab: "storage",
  openSidebar: vi.fn(),
  returnFromSettings: vi.fn(),
  openFiles: vi.fn(),
  openArtifact: vi.fn(),
  selectSourceFilter: vi.fn(),
  profileData: {
    balance: 2_500_000_000,
    firstName: "Rowan",
    lastName: "Ellis",
    handle: "rowan",
    profileDescription: "Building useful tools.",
    profileLinks: [{ title: "Website", url: "https://example.com" }],
  } as {
    balance: number
    firstName: string
    handle: string
    lastName: string
    planTier?: number
    profileDescription: string
    profileLinks: Array<{ title: string; url: string }>
    subscriptionStatus?: string
  },
  storageStatus: {
    configured: true,
    enabled: true,
    bucket: "private-files",
    credentialState: "ready",
  } as Record<string, unknown>,
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  returnFromSettings: mocks.returnFromSettings,
  settingsReturnSurface: () => "files",
  settingsSurfaceTab: () => mocks.settingsTab,
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openSettings: (tab?: string) => {
      if (tab) mocks.setSettingsSurfaceTab(tab)
      mocks.requestSettings()
    },
    openFiles: mocks.openFiles,
  }),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({
      uid: "user-1",
      email: "person@example.com",
      displayName: "Person",
      photoURL: null,
    }),
    signOut: vi.fn(),
  }),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ sessions: () => [] }),
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({
    get data() {
      return mocks.profileData
    },
    isLoading: false,
    isPending: false,
  }),
}))

vi.mock("@/hooks/useHippiusStorage", () => ({
  useHippiusStorage: () => ({
    get data() {
      return mocks.storageStatus
    },
    isError: false,
    isLoading: false,
    isPending: false,
  }),
}))

vi.mock("@/hooks/useGoogleApps", () => ({
  useGoogleStatus: () => ({
    data: {
      isConnected: true,
      accounts: [{ email: "person@gmail.com" }],
    },
    isLoading: false,
    isPending: false,
  }),
}))

vi.mock("@/hooks/useSlack", () => ({
  useSlackStatus: () => ({
    data: {
      connected: true,
      installs: [{ teamName: "Aurora Labs" }],
    },
    isLoading: false,
    isPending: false,
  }),
}))

vi.mock("@/hooks/useAgentAccounts", () => ({
  getAgentDisplayName: (agent: { agentCaller?: string }) =>
    agent.agentCaller || "Agent",
  useAgentAccountsList: () => ({
    data: {
      agents: [
        {
          id: "agent-1",
          agentCaller: "Claude",
          agentUserID: "claude",
          status: "active",
        },
      ],
    },
    isLoading: false,
    isPending: false,
  }),
}))

vi.mock("@/hooks/useAgentArtifacts", () => ({
  ALL_AGENT_ARTIFACTS_ID: "all",
  useAgentArtifactsInfinite: () => ({
    data: {
      pages: [
        {
          items: [
            {
              id: "shared-1",
              userId: "friend-1",
              title: "Shared roadmap",
              path: "roadmap.md",
            },
          ],
        },
      ],
    },
    isLoading: false,
    isPending: false,
  }),
}))

vi.mock("@/components/v2/V2FilesDirectory", () => ({
  useV2FilesDirectory: () => ({
    openArtifact: mocks.openArtifact,
    selectSourceFilter: mocks.selectSourceFilter,
  }),
}))

describe("V2AccountSurface", () => {
  afterEach(() => {
    mocks.settingsTab = "storage"
    mocks.profileData = {
      balance: 2_500_000_000,
      firstName: "Rowan",
      lastName: "Ellis",
      handle: "rowan",
      profileDescription: "Building useful tools.",
      profileLinks: [{ title: "Website", url: "https://example.com" }],
    }
    mocks.storageStatus = {
      configured: true,
      enabled: true,
      bucket: "private-files",
      credentialState: "ready",
    }
    vi.clearAllMocks()
  })

  it("gives nested Settings screens a visible route back to Account", async () => {
    render(() => (
      <V2ShellNavigationContext.Provider
        value={{
          openSidebar: mocks.openSidebar,
          sidebarOpen: () => false,
          openQuickSearch: vi.fn(),
        }}
      >
        <V2AccountSurface settingsSurface={<div>Storage settings</div>} />
      </V2ShellNavigationContext.Provider>
    ))

    expect(
      screen.getByRole("heading", { name: "Private Storage" })
    ).toHaveClass("v2-settings-depth-title")
    await fireEvent.click(
      screen.getByRole("button", { name: "Open settings navigation" })
    )
    expect(mocks.openSidebar).toHaveBeenCalledOnce()

    await fireEvent.click(
      screen.getByRole("button", { name: "Back to Account" })
    )

    expect(mocks.setSettingsSurfaceTab).toHaveBeenCalledWith("general")
    expect(mocks.requestSettings).toHaveBeenCalledOnce()
  })

  it("renders truthful usage summaries without inventing missing totals", () => {
    mocks.settingsTab = "usage"

    render(() => (
      <V2ShellNavigationContext.Provider
        value={{
          openSidebar: mocks.openSidebar,
          sidebarOpen: () => false,
          openQuickSearch: vi.fn(),
        }}
      >
        <V2AccountSurface settingsSurface={<div>Billing controls</div>} />
      </V2ShellNavigationContext.Provider>
    ))

    expect(
      screen.getByRole("heading", { name: "Usage overview" })
    ).toBeInTheDocument()
    expect(screen.getAllByText("$2.50").length).toBeGreaterThan(0)
    expect(screen.getByText("private-files")).toBeInTheDocument()
    expect(
      screen.getByText("Detailed usage history isn’t available yet.")
    ).toBeInTheDocument()
    expect(screen.getByText("Billing controls")).toBeInTheDocument()
  })

  it("surfaces storage credentials that must be reconnected", () => {
    mocks.settingsTab = "usage"
    mocks.storageStatus = {
      configured: true,
      enabled: true,
      bucket: "private-files",
      credentialState: "reconnect_required",
    }

    render(() => (
      <V2ShellNavigationContext.Provider
        value={{
          openSidebar: mocks.openSidebar,
          sidebarOpen: () => false,
          openQuickSearch: vi.fn(),
        }}
      >
        <V2AccountSurface settingsSurface={<div>Billing controls</div>} />
      </V2ShellNavigationContext.Provider>
    ))

    expect(screen.getByText("Reconnect required")).toBeInTheDocument()
  })

  it("shows disabled storage as paused even when its credentials are stale", () => {
    mocks.settingsTab = "usage"
    mocks.storageStatus = {
      configured: true,
      enabled: false,
      bucket: "private-files",
      credentialState: "reconnect_required",
    }

    render(() => (
      <V2ShellNavigationContext.Provider
        value={{
          openSidebar: mocks.openSidebar,
          sidebarOpen: () => false,
          openQuickSearch: vi.fn(),
        }}
      >
        <V2AccountSurface settingsSurface={<div>Billing controls</div>} />
      </V2ShellNavigationContext.Provider>
    ))

    expect(screen.getByText("Connected · Paused")).toBeInTheDocument()
    expect(screen.queryByText("Reconnect required")).not.toBeInTheDocument()
  })

  it("returns Account to the surface that opened Settings", async () => {
    mocks.settingsTab = "general"

    render(() => (
      <V2ShellNavigationContext.Provider
        value={{
          openSidebar: mocks.openSidebar,
          sidebarOpen: () => false,
          openQuickSearch: vi.fn(),
        }}
      >
        <V2AccountSurface settingsSurface={<div>Account settings</div>} />
      </V2ShellNavigationContext.Provider>
    ))

    const back = screen.getByRole("button", { name: "Back to Files" })
    expect(back).toHaveTextContent("Files")

    await fireEvent.click(back)
    expect(mocks.returnFromSettings).toHaveBeenCalledOnce()
    expect(mocks.requestSettings).not.toHaveBeenCalled()
  })

  it("renders the real profile, connections, agents, and shared objects directly", () => {
    mocks.settingsTab = "general"

    render(() => (
      <V2ShellNavigationContext.Provider
        value={{
          openSidebar: mocks.openSidebar,
          sidebarOpen: () => false,
          openQuickSearch: vi.fn(),
        }}
      >
        <V2AccountSurface settingsSurface={<div>Account settings</div>} />
      </V2ShellNavigationContext.Provider>
    ))

    expect(
      screen.getByRole("heading", { name: "Rowan Ellis" })
    ).toBeInTheDocument()
    expect(screen.getByText("@rowan")).toBeInTheDocument()
    expect(screen.getByText("Building useful tools.")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Website" })).toHaveAttribute(
      "href",
      "https://example.com"
    )
    expect(screen.getByText("Aurora Labs")).toBeInTheDocument()
    expect(screen.getByText("1 account")).toBeInTheDocument()
    expect(screen.getByText("Claude")).toBeInTheDocument()
    expect(screen.getByText("Shared roadmap")).toBeInTheDocument()
    expect(screen.queryByText(/view public profile/i)).not.toBeInTheDocument()
  })

  it.each([
    { planTier: 1, planName: "Flex" },
    { planTier: 2, planName: "Plus" },
    { planTier: 3, planName: "Pro" },
  ])("names active plan tier $planTier $planName", ({ planTier, planName }) => {
    mocks.settingsTab = "general"
    mocks.profileData = {
      ...mocks.profileData,
      planTier,
      subscriptionStatus: "active",
    }

    render(() => (
      <V2ShellNavigationContext.Provider
        value={{
          openSidebar: mocks.openSidebar,
          sidebarOpen: () => false,
          openQuickSearch: vi.fn(),
        }}
      >
        <V2AccountSurface settingsSurface={<div>Account settings</div>} />
      </V2ShellNavigationContext.Provider>
    ))

    expect(screen.getByText(`${planName} · Active`)).toBeInTheDocument()
    expect(screen.queryByText(`Plan tier ${planTier} · Active`)).toBeNull()
  })

  it("keeps connection and shared-object actions on their real routes", async () => {
    mocks.settingsTab = "general"

    render(() => (
      <V2ShellNavigationContext.Provider
        value={{
          openSidebar: mocks.openSidebar,
          sidebarOpen: () => false,
          openQuickSearch: vi.fn(),
        }}
      >
        <V2AccountSurface settingsSurface={<div>Account settings</div>} />
      </V2ShellNavigationContext.Provider>
    ))

    await fireEvent.click(screen.getByRole("button", { name: /Slack/ }))
    expect(mocks.setSettingsSurfaceTab).toHaveBeenCalledWith("apps")

    await fireEvent.click(
      screen.getByRole("button", { name: /Shared roadmap/ })
    )
    expect(mocks.openArtifact).toHaveBeenCalledWith(
      expect.objectContaining({ id: "shared-1" })
    )
  })
})

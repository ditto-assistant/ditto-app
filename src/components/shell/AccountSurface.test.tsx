import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import { TranslationProvider } from "solid-translate"
import { createMemo, createSignal, flush, Loading } from "solid-js"
import { SettingsSurfaceContent } from "@/components/modals/Settings/Settings"
import { preloadSettingsPage } from "@/components/modals/Settings/settingsPages"
import { runSettingsEscapeStep } from "@/lib/settingsEscapeStep"
import AccountSurface from "./AccountSurface"
import { ShellNavigationContext } from "./ShellNavigationContext"

async function press(element: HTMLElement) {
  await fireEvent.pointerDown(element, { pointerType: "mouse", button: 0 })
  await fireEvent.pointerUp(element, { pointerType: "mouse", button: 0 })
  await fireEvent.click(element)
}

const mocks = vi.hoisted(() => ({
  // Accounts outside the versioned plans report "legacy" billing.
  billing: { status: "legacy" } as Record<string, unknown> | undefined,
  requestSettings: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
  settingsTab: "storage",
  settingsTabRead: undefined as (() => string) | undefined,
  profileRevisionRead: undefined as (() => number) | undefined,
  cacheRevisionRead: undefined as (() => number) | undefined,
  profilePending: false,
  profileError: false,
  profileMissing: false,
  authUIDRead: undefined as (() => string) | undefined,
  preferencesPending: undefined as Promise<string> | undefined,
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
  isDesktop: true,
  featureFlags: {} as Record<string, boolean>,
  addAccount: vi.fn(),
  switchAccount: vi.fn(),
  accountSessions: [
    {
      id: "default",
      uid: "user-1",
      email: "person@example.com",
      displayName: "Person",
      photoURL: null,
      lastActiveAt: 2,
    },
    {
      id: "work",
      uid: "user-2",
      email: "work@example.com",
      displayName: "Work account",
      photoURL: null,
      lastActiveAt: 1,
    },
  ],
  activeAccountID: "default",
  googleLegacyConnected: true,
  slackInstalled: true,
  chatConnections: [] as Array<{
    id: string
    provider: string
    name: string
    displayName: string
    status: "active" | "error" | "disconnected" | "pending"
    logoKey: string
    needsReconnect?: boolean
  }>,
  composioGoogleApps: [] as Array<{
    slug: string
    connectionStatus: "connected" | "not_connected" | "needs_attention"
    email?: string
  }>,
  storageStatus: {
    configured: true,
    enabled: true,
    bucket: "private-files",
    credentialState: "ready",
  } as Record<string, unknown>,
}))

vi.mock("@tanstack/solid-query", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/solid-query")>()),
  useQueryClient: () => ({
    getQueryData: () => ({ features: mocks.featureFlags }),
  }),
}))
vi.mock("@/lib/untrackedQueryData", async (original) => ({
  ...(await original<typeof import("@/lib/untrackedQueryData")>()),
  useQueryCacheRevision: () => () => mocks.cacheRevisionRead?.() ?? 0,
}))
vi.mock("@/hooks/useFeatures", () => ({
  useCachedFeature: () => () => false,
  useFeature: () => () => false,
  useFeatures: () => ({ dataUpdatedAt: 1, isPending: false }),
}))
// Settings now lists Workflows (DITTO-2472); its suggestion count has its own
// tests and reads data this suite does not set up.
vi.mock("@/components/workflows/WorkflowsNavCount", () => ({
  SettingsNavCount: () => null,
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  returnFromSettings: mocks.returnFromSettings,
  settingsReturnSurface: () => "files",
  settingsSurfaceTab: () => mocks.settingsTabRead?.() ?? mocks.settingsTab,
  setSettingsSurfaceTab: mocks.setSettingsSurfaceTab,
  requestSettings: (tab?: string) => {
    if (tab) mocks.setSettingsSurfaceTab(tab)
    mocks.requestSettings()
  },
}))

vi.mock("@solidjs/router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@solidjs/router")>()),
  useNavigate: () => vi.fn(),
}))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: vi.fn() }),
}))
vi.mock("@/simulator/useSimulatorGate", () => ({
  useSimulatorGate: () => ({ gate: vi.fn(), isSimulator: false }),
}))
// Covered by ProfileIdentitiesSection.test.tsx. It needs a query client.
vi.mock("@/components/modals/Settings/ProfileIdentitiesSection", () => ({
  ProfileIdentitiesSection: () => null,
}))
vi.mock("@/components/modals/Settings/PreferencesTabContent", () => ({
  default: () => {
    const ready = createMemo(
      () => mocks.preferencesPending ?? Promise.resolve("ready")
    )
    return <div>Personalization {ready()}</div>
  },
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
      uid: mocks.authUIDRead?.() ?? "user-1",
      email: "person@example.com",
      displayName: "Person",
      photoURL: null,
    }),
    accountSessions: () => mocks.accountSessions,
    activeAccountID: () => mocks.activeAccountID,
    addAccount: mocks.addAccount,
    switchAccount: mocks.switchAccount,
    signOut: vi.fn(),
  }),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ sessions: () => [] }),
}))

vi.mock("@/hooks/useResourceBilling", () => ({
  useResourceBilling: () => ({
    snapshot: () => mocks.billing,
    query: { isError: false },
  }),
}))

vi.mock("@/hooks/useUser", () => ({
  userQueryKey: (uid: string | undefined) => ["user", uid],
  useUser: () => ({
    get data() {
      mocks.profileRevisionRead?.()
      if (mocks.profilePending) throw new Error("Pending profile data read")
      return mocks.profileMissing ? undefined : mocks.profileData
    },
    get dataUpdatedAt() {
      return mocks.profileRevisionRead?.() ?? 1
    },
    get isSuccess() {
      return !mocks.profilePending && !mocks.profileError
    },
    isRefetchError: false,
    isLoading: false,
    get isError() {
      mocks.profileRevisionRead?.()
      return mocks.profileError
    },
    get isPending() {
      mocks.profileRevisionRead?.()
      return mocks.profilePending
    },
  }),
}))

vi.mock("@/hooks/useUserAvatar", () => ({
  useUserAvatar: () => () => null,
}))
vi.mock("@/hooks/usePersistentAvatarSrc", () => ({
  usePersistentAvatarSrc: (source: () => string | null) => source,
}))

vi.mock("@/hooks/useSovereignMemory", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useSovereignMemory")>()),
  useSovereignStatus: () => ({ isSuccess: true, data: { enrolled: false } }),
}))

vi.mock("@/hooks/useHippiusStorage", () => ({
  useHippiusStorage: () => ({
    get data() {
      return mocks.storageStatus
    },
    isError: false,
    isLoading: false,
    isPending: false,
    isSuccess: true,
    isRefetchError: false,
  }),
}))

vi.mock("@/hooks/useGoogleApps", () => ({
  useGoogleStatus: () => ({
    get data() {
      return mocks.googleLegacyConnected
        ? { isConnected: true, accounts: [{ email: "person@gmail.com" }] }
        : { isConnected: false, accounts: [] }
    },
    isLoading: false,
    isPending: false,
    isSuccess: true,
    isRefetchError: false,
  }),
}))

// The same catalog query the Manage (Connectors) view reads for its Google
// Workspace row. Only the hook is mocked: the real bundle summary runs.
vi.mock("@/hooks/useComposioApps", () => ({
  useComposioApps: () => ({
    get data() {
      return {
        pages: [
          {
            apps: mocks.composioGoogleApps.map((app) => ({
              slug: app.slug,
              name: app.slug,
              connectionStatus: app.connectionStatus,
              connections:
                app.connectionStatus === "connected"
                  ? [
                      {
                        id: `conn-${app.slug}`,
                        status: "ACTIVE",
                        alias: "",
                        identity: { email: app.email ?? "", name: "" },
                      },
                    ]
                  : [],
            })),
          },
        ],
      }
    },
    isError: false,
    isLoading: false,
    isPending: false,
    isSuccess: true,
    refetch: vi.fn(),
  }),
  useConnectComposioApp: () => ({ mutateAsync: vi.fn() }),
}))

vi.mock("@/hooks/useSlack", () => ({
  useSlackStatus: () => ({
    get data() {
      return mocks.slackInstalled
        ? { connected: true, installs: [{ teamName: "Aurora Labs" }] }
        : { connected: false, installs: [] }
    },
    isLoading: false,
    isPending: false,
    isSuccess: true,
    isRefetchError: false,
  }),
}))

// The user's connected chat apps (GET /connections), shared with Chats.
vi.mock("@/hooks/useConnectorMessages", () => ({
  useConnectorConnections: () => ({
    get data() {
      return mocks.chatConnections
    },
    isError: false,
    isLoading: false,
    isPending: false,
    isSuccess: true,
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
    isSuccess: true,
    isRefetchError: false,
  }),
}))

vi.mock("@/hooks/useAgentArtifacts", () => ({
  ALL_AGENT_ARTIFACTS_ID: "all",
  useRecentArtifactsInfinite: () => ({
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
    isSuccess: true,
    isRefetchError: false,
  }),
}))

vi.mock("@/lib/brand-icons", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/brand-icons")>()),
  SiGoogleColor: () => <span aria-hidden="true">Google</span>,
  SiSlackColor: () => <span aria-hidden="true">Slack</span>,
}))

vi.mock("@/components/files/FilesDirectory", () => ({
  useFilesDirectory: () => ({
    hasMoreFiles: () => false,
    loadingMoreFiles: () => false,
    loadMoreFiles: () => {},
    openArtifact: mocks.openArtifact,
    selectSourceFilter: mocks.selectSourceFilter,
  }),
}))

function renderAccountLanding() {
  mocks.settingsTab = "general"
  return render(() => (
    <TranslationProvider
      translations={{
        sourceLocale: "en",
        locales: ["en", "es", "ja"],
        loaders: {},
      }}
      sourceLocale="en"
      persistLocale={{ key: "ditto:locale" }}
    >
      <ShellNavigationContext
        value={{
          openSidebar: mocks.openSidebar,
          sidebarOpen: () => false,
          openQuickSearch: vi.fn(),
        }}
      >
        <AccountSurface
          settingsSurface={
            <div data-testid="account-settings-hub">
              Account settings content
            </div>
          }
        />
      </ShellNavigationContext>
    </TranslationProvider>
  ))
}

// The app loads pages while idle, so by the time one is opened it is ready.
beforeAll(async () => {
  await Promise.all(
    (["general", "preferences"] as const).map(preloadSettingsPage)
  )
})

describe("AccountSurface", () => {
  it.each([true, false])(
    "edits profile inline without stealing focus and resets changes (desktop=%s)",
    async (desktop) => {
      mocks.isDesktop = desktop
      renderAccountLanding()
      const firstName = screen.getByRole("textbox", { name: "First name" })
      expect(firstName).toHaveValue("Rowan")
      expect(firstName).not.toHaveFocus()
      expect(screen.queryByRole("button", { name: "Edit profile" })).toBeNull()
      expect(
        screen.queryByTestId("account-settings-hub")
      ).not.toBeInTheDocument()
      await fireEvent.input(firstName, { target: { value: "Draft name" } })
      await fireEvent.click(
        screen.getByRole("button", { name: "Reset changes" })
      )
      expect(screen.getByRole("textbox", { name: "First name" })).toHaveValue(
        "Rowan"
      )
      expect(screen.getByText("Connected services")).toBeVisible()
    }
  )

  it.each([true, false])(
    "keeps account controls under Account settings (desktop=%s)",
    async (desktop) => {
      mocks.isDesktop = desktop
      renderAccountLanding()
      await fireEvent.click(
        screen.getByRole("button", { name: "Account settings" })
      )
      expect(screen.getByTestId("account-settings-hub")).toBeVisible()
      expect(
        screen.getByRole("heading", { name: "Account settings" })
      ).toBeVisible()
      expect(
        screen.queryByRole("textbox", { name: "First name" })
      ).not.toBeInTheDocument()
      await fireEvent.click(
        screen.getByRole("button", { name: "Back to account" })
      )
      expect(
        screen.queryByTestId("account-settings-hub")
      ).not.toBeInTheDocument()
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Account settings" })
        ).toHaveFocus()
      )
    }
  )

  it.each([true, false])(
    "backs out of Account settings on Escape before leaving Settings (desktop=%s)",
    async (desktop) => {
      mocks.isDesktop = desktop
      const { unmount } = renderAccountLanding()
      expect(runSettingsEscapeStep()).toBe(false)
      const openDetail = () =>
        fireEvent.click(
          screen.getByRole("button", { name: "Account settings" })
        )
      await openDetail()
      expect(screen.getByTestId("account-settings-hub")).toBeVisible()
      expect(runSettingsEscapeStep()).toBe(true)
      flush()
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Account settings" })
        ).toHaveFocus()
      )
      expect(runSettingsEscapeStep()).toBe(false)

      await openDetail()
      unmount()
      expect(runSettingsEscapeStep()).toBe(false)
    }
  )

  beforeEach(() => {
    mocks.billing = { status: "legacy" }
    mocks.profileRevisionRead = undefined
    mocks.cacheRevisionRead = undefined
    mocks.profilePending = false
    mocks.profileError = false
    mocks.profileMissing = false
    mocks.authUIDRead = undefined
    mocks.settingsTabRead = undefined
    mocks.preferencesPending = undefined
    mocks.setSettingsSurfaceTab.mockReset()
    mocks.isDesktop = true
    vi.stubGlobal(
      "matchMedia",
      vi.fn((query: string) => ({
        matches: mocks.isDesktop,
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }))
    )
  })

  afterEach(() => {
    window.history.replaceState({}, "", "/")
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
    mocks.googleLegacyConnected = true
    mocks.slackInstalled = true
    mocks.chatConnections = []
    mocks.composioGoogleApps = []
    vi.unstubAllGlobals()
    mocks.activeAccountID = "default"
    mocks.addAccount.mockReset()
    mocks.addAccount.mockResolvedValue(undefined)
    mocks.switchAccount.mockReset()
    mocks.switchAccount.mockResolvedValue(undefined)
    localStorage.removeItem("ditto:locale")
    vi.clearAllMocks()
  })

  it("lets the desktop shell own the Settings detail title and back control", () => {
    render(() => (
      <ShellNavigationContext
        value={{
          openSidebar: mocks.openSidebar,
          sidebarOpen: () => false,
          openQuickSearch: vi.fn(),
        }}
      >
        <AccountSurface settingsSurface={<div>Storage settings</div>} />
      </ShellNavigationContext>
    ))

    expect(screen.getByText("Storage settings")).toBeInTheDocument()
    expect(
      screen.queryByRole("heading", { name: "Private storage" })
    ).toBeNull()
    expect(screen.queryByRole("button", { name: "Back to account" })).toBeNull()
  })

  it("shows an unavailable plan after an initial profile request settles without data", () => {
    mocks.profileMissing = true
    mocks.settingsTab = "general"
    renderAccountLanding()
    expect(screen.getByText("Plan unavailable")).toBeInTheDocument()
    expect(screen.queryByText("Loading plan…")).not.toBeInTheDocument()
    expect(screen.queryByText("Free plan")).not.toBeInTheDocument()
  })

  it("wraps the full saved handle in the profile header", () => {
    const handle = "W".repeat(20)
    mocks.profileData = { ...mocks.profileData, handle }
    renderAccountLanding()
    expect(
      screen.getByText(`@${handle}`, { selector: ".profile-handle" })
    ).toHaveClass("[overflow-wrap:anywhere]")
  })

  it("adopts successive profile cache revisions with an unchanged query timestamp", async () => {
    const [revision, setRevision] = createSignal(0)
    mocks.cacheRevisionRead = revision
    renderAccountLanding()
    expect(screen.getByText("Rowan Ellis")).toBeInTheDocument()
    mocks.profileData = { ...mocks.profileData, firstName: "Newer" }
    setRevision(1)
    await screen.findByText("Newer Ellis")
    mocks.profileData = { ...mocks.profileData, firstName: "Newest" }
    setRevision(2)
    await screen.findByText("Newest Ellis")
  })

  it("retains the identity above an open profile draft during an idle-pending query reset", async () => {
    mocks.settingsTab = "general"
    mocks.profileData.planTier = 2
    mocks.profileData.subscriptionStatus = "active"
    const [revision, setRevision] = createSignal(1)
    mocks.profileRevisionRead = revision
    const { container } = render(() => (
      <AccountSurface settingsSurface={<div>Settings detail</div>} />
    ))
    const input = screen.getByRole("textbox", { name: "First name" })
    await fireEvent.input(input, { target: { value: "Unsaved draft" } })
    input.focus()
    const identity = container.querySelector(".profile-identity")!
    const identityText = identity.textContent
    const link = within(identity as HTMLElement).getByRole("link", {
      name: "Website",
    })
    const plan = screen.getByRole("button", { name: /Manage plan/ })
    const planText = plan.textContent

    mocks.profilePending = true
    setRevision(2)
    await waitFor(() => {
      expect(identity.textContent).toBe(identityText)
      expect(link).toBeInTheDocument()
      expect(plan.textContent).toBe(planText)
      expect(input).toHaveFocus()
      expect(input).toHaveValue("Unsaved draft")
    })

    mocks.profilePending = false
    mocks.profileData = {
      ...mocks.profileData,
      profileDescription: "A refreshed profile.",
    }
    setRevision(3)
    await waitFor(() => {
      expect(
        within(identity as HTMLElement).getByText("A refreshed profile.")
      ).toBeVisible()
      expect(input).toHaveFocus()
      expect(input).toHaveValue("Unsaved draft")
    })
  })

  it("retains same-account identity after reset fails and adopts subsequent recovery", async () => {
    mocks.settingsTab = "general"
    mocks.profileData.planTier = 2
    mocks.profileData.subscriptionStatus = "active"
    const [revision, setRevision] = createSignal(1)
    const [uid, setUID] = createSignal("user-1")
    mocks.authUIDRead = uid
    mocks.profileRevisionRead = revision
    const { container } = render(() => (
      <AccountSurface settingsSurface={<div>Settings detail</div>} />
    ))
    const identity = container.querySelector(".profile-identity")!
    const before = identity.textContent
    expect(
      screen.getByRole("button", { name: /Manage plan/ })
    ).toBeInTheDocument()
    mocks.profilePending = true
    mocks.profileMissing = true
    setRevision(2)
    await waitFor(() => expect(identity.textContent).toBe(before))
    mocks.profilePending = false
    mocks.profileError = true
    setRevision(3)
    await waitFor(() => {
      expect(identity.textContent).toBe(before)
      const plan = screen.getByRole("button", { name: /Plan unavailable/ })
      expect(plan).toHaveTextContent("Plan unavailable")
      expect(within(plan).queryByText("Manage plan")).toBeNull()
      expect(
        within(plan).queryByText("More storage and managed inference")
      ).toBeNull()
    })
    mocks.profileError = false
    mocks.profileMissing = false
    mocks.profileData = { ...mocks.profileData, firstName: "Recovered" }
    setRevision(4)
    await waitFor(() =>
      expect(identity.textContent).toContain("Recovered Ellis")
    )
    expect(
      screen.getByRole("button", { name: /Manage plan/ })
    ).toBeInTheDocument()
    mocks.profileMissing = true
    mocks.profileError = true
    setUID("different-user")
    setRevision(5)
    await waitFor(() =>
      expect(identity.textContent).not.toContain("Recovered Ellis")
    )
  })

  it("does not retain the previous account's identity when another user's profile is pending", async () => {
    mocks.settingsTab = "general"
    const [revision, setRevision] = createSignal(1)
    const [uid, setUID] = createSignal("user-1")
    mocks.profileRevisionRead = revision
    mocks.authUIDRead = uid
    const { container } = render(() => (
      <AccountSurface settingsSurface={<div>Settings detail</div>} />
    ))
    const identity = container.querySelector(".profile-identity")!
    expect(identity).toHaveTextContent("Rowan Ellis")
    mocks.profilePending = true
    setRevision(2)
    setUID("user-2")
    await waitFor(() => {
      expect(identity).not.toHaveTextContent("Rowan Ellis")
      expect(identity).not.toHaveTextContent("Building useful tools.")
      expect(
        within(identity as HTMLElement).queryByRole("link", { name: "Website" })
      ).toBeNull()
    })
  })

  it.each(["pointer", "keyboard"])(
    "retains the real mobile picker across Account/detail and cold content (%s)",
    async (input) => {
      mocks.isDesktop = false
      const [tab, setTab] = createSignal("general")
      mocks.settingsTabRead = tab
      mocks.setSettingsSurfaceTab.mockImplementation(setTab)
      let resolve!: (value: string) => void
      mocks.preferencesPending = new Promise((done) => {
        resolve = done
      })
      const { container } = render(() => (
        <Loading fallback={<div>Outer loading</div>}>
          <main id="main-content">
            <textarea aria-label="Preserved draft" value="unsent draft" />
            <div
              data-testid="preserved-scroll"
              style={{ overflow: "auto", height: "100px" }}
            >
              <AccountSurface
                settingsSurface={
                  <SettingsSurfaceContent showDesktopSidebar={false} />
                }
              />
            </div>
          </main>
        </Loading>
      ))
      const main = container.querySelector("#main-content")!
      const draft = screen.getByRole("textbox", { name: "Preserved draft" })
      await fireEvent.input(draft, { target: { value: "unsent draft" } })
      let mainRemovals = 0
      const observer = new MutationObserver((records) => {
        for (const record of records) {
          for (const node of record.removedNodes) {
            if (node === main || node.contains(main)) mainRemovals++
          }
        }
      })
      observer.observe(container, { childList: true, subtree: true })
      const scroll = screen.getByTestId("preserved-scroll")
      scroll.scrollTop = 120
      const trigger = screen.getByRole("button", { name: "Settings section" })
      for (const [label, value] of [
        ["General", "preferences"],
        ["Account", "general"],
      ]) {
        trigger.focus()
        if (input === "pointer") await press(trigger)
        else await fireEvent.keyDown(trigger, { key: "ArrowDown" })
        const option = await screen.findByRole("menuitemradio", { name: label })
        const menu = screen.getByRole("menu", { name: "Settings section" })
        await waitFor(() =>
          expect(menu.contains(document.activeElement)).toBe(true)
        )
        if (input === "pointer") await press(option)
        else {
          await waitFor(() =>
            expect(document.activeElement?.getAttribute("role")).toBe(
              "menuitemradio"
            )
          )
          // Home lands on General, the first page; typeahead reaches Account.
          await fireEvent.keyDown(document.activeElement!, { key: "Home" })
          if (value === "general")
            await fireEvent.keyDown(document.activeElement!, { key: "a" })
          await waitFor(() => expect(option).toHaveFocus())
          await fireEvent.keyDown(option, { key: "Enter" })
        }
        expect(tab()).toBe(value)
        await waitFor(() =>
          expect(
            screen.queryByRole("menu", { name: "Settings section" })
          ).toBeNull()
        )
        expect(trigger.isConnected).toBe(true)
        expect(
          screen.getAllByRole("button", { name: "Settings section" })
        ).toEqual([trigger])
        await waitFor(() => expect(trigger).toHaveFocus())
        expect(main.isConnected).toBe(true)
        expect(container.querySelector("#main-content")).toBe(main)
        expect(draft).toHaveValue("unsent draft")
        expect(scroll.scrollTop).toBe(120)
        expect(screen.queryByText("Outer loading")).toBeNull()
        if (value === "preferences") {
          expect(
            screen.getByRole("status", { name: "Loading settings" })
          ).toBeVisible()
          resolve("ready")
          await screen.findByText("Personalization ready")
          expect(trigger).toHaveFocus()
        }
      }
      await fireEvent.keyDown(trigger, { key: "ArrowDown" })
      await screen.findByRole("menu")
      await fireEvent.keyDown(document.activeElement!, { key: "Escape" })
      await waitFor(() => expect(trigger).toHaveFocus())
      expect(tab()).toBe("general")
      expect(mainRemovals).toBe(0)
      observer.disconnect()
    }
  )

  it("keeps personal Settings sections reachable from mobile Account", async () => {
    mocks.isDesktop = false
    mocks.settingsTab = "general"
    render(() => (
      <AccountSurface settingsSurface={<div>Settings detail</div>} />
    ))
    const selector = screen.getByRole("button", { name: "Settings section" })
    expect(selector).toHaveTextContent("Account")
    // Account is a single-tab page: its landing names the page and has no
    // tab strip. Delete account is a quiet tab of it, opened from the links.
    expect(
      document.querySelector(".mobile-account-settings-owner h1")
    ).toHaveTextContent("Account")
    expect(
      document.querySelector(".mobile-account-settings-owner h1")
    ).toHaveClass("settings-page-title")
    expect(screen.queryByRole("tablist", { name: "Account" })).toBeNull()
    expect(screen.queryByRole("tab", { name: "Privacy & account" })).toBeNull()
    const deleteAccount = screen.getByRole("button", {
      name: "Merge or delete account",
    })
    expect(deleteAccount).toHaveClass("account-link-danger")
    // It is the last account link.
    expect(deleteAccount.parentElement?.lastElementChild).toBe(deleteAccount)
    await fireEvent.click(deleteAccount)
    expect(mocks.setSettingsSurfaceTab).toHaveBeenLastCalledWith("danger")
    for (const [value, label] of [
      ["passport", "Data controls"],
      ["security", "Privacy & security"],
      ["preferences", "General"],
      ["usage", "Billing"],
    ]) {
      await press(selector)
      // Friends and Archive are pages of their own.
      for (const elsewhere of ["Friends", "Archived"]) {
        expect(
          screen.queryByRole("menuitemradio", { name: elsewhere })
        ).toBeNull()
      }
      // The former Customize pages are Settings pages now (DITTO-2472).
      for (const name of [
        "Connectors",
        "Models",
        "Workflows",
        "Spaces & sharing",
        "Instructions & style",
      ]) {
        expect(screen.getByRole("menuitemradio", { name })).toBeInTheDocument()
      }
      // One row per page: grouped tabs are reached through the page's strip.
      for (const name of [
        "Agents",
        "Ditto Code",
        "Teleport",
        "Custom tools (MCP)",
        "Use Ditto in other apps",
        "Admin consoles",
      ]) {
        expect(screen.queryByRole("menuitemradio", { name })).toBeNull()
      }
      await press(await screen.findByRole("menuitemradio", { name: label }))
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
      expect(mocks.setSettingsSurfaceTab).toHaveBeenLastCalledWith(value)
    }
    expect(mocks.openSidebar).not.toHaveBeenCalled()
  })

  it.each([false, true])(
    "routes Account's settings-navigation action to its local mobile picker or desktop sidebar (desktop=%s)",
    async (desktop) => {
      mocks.isDesktop = desktop
      mocks.settingsTab = "general"
      render(() => (
        <ShellNavigationContext
          value={{
            openSidebar: mocks.openSidebar,
            sidebarOpen: () => false,
            openQuickSearch: vi.fn(),
          }}
        >
          <AccountSurface settingsSurface={<div>Settings detail</div>} />
        </ShellNavigationContext>
      ))
      if (desktop) {
        await fireEvent.click(
          screen.getByRole("button", { name: "Open settings navigation" })
        )
        expect(mocks.openSidebar).toHaveBeenCalledOnce()
        expect(
          screen.queryByRole("button", { name: "Settings section" })
        ).toBeNull()
      } else {
        expect(
          screen.getByRole("button", { name: "Settings section" })
        ).toBeInTheDocument()
        expect(
          screen.queryByRole("button", { name: "Open settings navigation" })
        ).toBeNull()
        expect(mocks.openSidebar).not.toHaveBeenCalled()
      }
    }
  )

  it("shows only the settings page's own header on mobile", () => {
    mocks.isDesktop = false

    render(() => (
      <ShellNavigationContext
        value={{
          openSidebar: mocks.openSidebar,
          sidebarOpen: () => false,
          openQuickSearch: vi.fn(),
        }}
      >
        <AccountSurface settingsSurface={<div>Storage settings</div>} />
      </ShellNavigationContext>
    ))

    expect(screen.getByText("Storage settings")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Back to Settings" })
    ).toBeNull()
    expect(
      screen.queryByRole("heading", { name: "Private storage" })
    ).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Open settings navigation" })
    ).toBeNull()
    expect(mocks.openSidebar).not.toHaveBeenCalled()
    expect(mocks.setSettingsSurfaceTab).not.toHaveBeenCalled()
    expect(mocks.requestSettings).not.toHaveBeenCalled()
  })

  it("keeps usage controls in one scroll area without an extra overview", () => {
    mocks.settingsTab = "usage"

    render(() => (
      <ShellNavigationContext
        value={{
          openSidebar: mocks.openSidebar,
          sidebarOpen: () => false,
          openQuickSearch: vi.fn(),
        }}
      >
        <AccountSurface settingsSurface={<div>Billing controls</div>} />
      </ShellNavigationContext>
    ))

    expect(document.querySelectorAll(".usage-page")).toHaveLength(1)
    expect(screen.getByText("Billing controls")).toBeInTheDocument()
    expect(screen.queryByText("private-files")).not.toBeInTheDocument()
  })

  it("returns Account to the surface that opened Settings", async () => {
    mocks.settingsTab = "general"

    render(() => (
      <ShellNavigationContext
        value={{
          openSidebar: mocks.openSidebar,
          sidebarOpen: () => false,
          openQuickSearch: vi.fn(),
        }}
      >
        <AccountSurface settingsSurface={<div>Account settings</div>} />
      </ShellNavigationContext>
    ))

    const back = screen.getByRole("button", { name: "Back to Files" })
    expect(back).toHaveTextContent("Files")

    await fireEvent.click(back)
    expect(mocks.returnFromSettings).toHaveBeenCalledOnce()
    expect(mocks.requestSettings).not.toHaveBeenCalled()
  })

  // ditto-app#3200: Manage listed Gmail and Calendar (connected through the
  // Composio-backed Google Workspace bundle) while the profile read only the
  // legacy Google status and said "No connected services".
  it("lists the Google services Manage shows as connected", () => {
    mocks.settingsTab = "general"
    mocks.googleLegacyConnected = false
    mocks.storageStatus = { configured: false }
    mocks.composioGoogleApps = [
      {
        slug: "gmail",
        connectionStatus: "connected",
        email: "person@gmail.com",
      },
      {
        slug: "googlecalendar",
        connectionStatus: "connected",
        email: "person@gmail.com",
      },
      { slug: "googledrive", connectionStatus: "not_connected" },
    ]

    render(() => (
      <ShellNavigationContext
        value={{
          openSidebar: mocks.openSidebar,
          sidebarOpen: () => false,
          openQuickSearch: vi.fn(),
        }}
      >
        <AccountSurface settingsSurface={<div>Account settings</div>} />
      </ShellNavigationContext>
    ))

    const section = screen
      .getByRole("heading", { name: "Connected services" })
      .closest("section")!
    expect(
      within(section).getByText("Google", { selector: "strong" })
    ).toBeInTheDocument()
    // The same line the Manage row prints for this bundle.
    expect(
      within(section).getByText("2 of 3 services · person@gmail.com")
    ).toBeInTheDocument()
  })

  // ditto-app#2761: the account's apps were personal chat connections
  // (Telegram, Slack) that Chats lists, but the profile read only the Slack
  // bot install, Google and storage, and said "No connected services".
  it("lists the chat apps the account has connected", () => {
    mocks.settingsTab = "general"
    mocks.googleLegacyConnected = false
    mocks.slackInstalled = false
    mocks.storageStatus = { configured: false }
    mocks.chatConnections = [
      {
        id: "tg-1",
        provider: "telegram",
        name: "Telegram",
        displayName: "Rowan Ellis",
        status: "active",
        logoKey: "telegram",
      },
      {
        id: "slack-1",
        provider: "slack",
        // Older rows carry the workspace slug here; the row still reads as
        // the app, the way Chats names it.
        name: "aurora-labs",
        displayName: "Aurora Labs",
        status: "error",
        logoKey: "slack",
      },
      {
        id: "wa-1",
        provider: "whatsapp",
        name: "WhatsApp",
        displayName: "Old phone",
        status: "disconnected",
        logoKey: "whatsapp",
      },
      {
        id: "rcs-1",
        provider: "google-messages",
        name: "+15550100",
        displayName: "",
        status: "active",
        logoKey: "googlemessages",
      },
    ]

    render(() => (
      <ShellNavigationContext
        value={{
          openSidebar: mocks.openSidebar,
          sidebarOpen: () => false,
          openQuickSearch: vi.fn(),
        }}
      >
        <AccountSurface settingsSurface={<div>Account settings</div>} />
      </ShellNavigationContext>
    ))

    const section = screen
      .getByRole("heading", { name: "Connected services" })
      .closest("section")!
    expect(
      within(section).queryByText("No connected services.")
    ).not.toBeInTheDocument()
    expect(within(section).getByText("Telegram")).toBeInTheDocument()
    expect(within(section).getByText("Rowan Ellis")).toBeInTheDocument()
    expect(within(section).getByText("Slack (personal)")).toBeInTheDocument()
    expect(within(section).getByText("Needs attention")).toBeInTheDocument()
    // The brand SVG's hidden <title> repeats the name; match the row label.
    expect(
      within(section).getByText("Google Messages", {
        ignore: "script, style, title",
      })
    ).toBeInTheDocument()
    // A disconnected app is not a connected service.
    expect(within(section).queryByText("WhatsApp")).not.toBeInTheDocument()
  })

  it("says there are no connected services only when nothing is connected", () => {
    mocks.settingsTab = "general"
    mocks.googleLegacyConnected = false
    mocks.slackInstalled = false
    mocks.storageStatus = { configured: false }
    mocks.chatConnections = [
      {
        id: "wa-1",
        provider: "whatsapp",
        name: "WhatsApp",
        displayName: "Old phone",
        status: "disconnected",
        logoKey: "whatsapp",
      },
    ]

    render(() => (
      <ShellNavigationContext
        value={{
          openSidebar: mocks.openSidebar,
          sidebarOpen: () => false,
          openQuickSearch: vi.fn(),
        }}
      >
        <AccountSurface settingsSurface={<div>Account settings</div>} />
      </ShellNavigationContext>
    ))

    const section = screen
      .getByRole("heading", { name: "Connected services" })
      .closest("section")!
    expect(
      within(section).getByText("No connected services.")
    ).toBeInTheDocument()
  })

  it("lists the older Google connection as Google, as Manage does", () => {
    mocks.settingsTab = "general"
    render(() => (
      <ShellNavigationContext
        value={{
          openSidebar: mocks.openSidebar,
          sidebarOpen: () => false,
          openQuickSearch: vi.fn(),
        }}
      >
        <AccountSurface settingsSurface={<div>Account settings</div>} />
      </ShellNavigationContext>
    ))
    const section = screen
      .getByRole("heading", { name: "Connected services" })
      .closest("section")!
    expect(
      within(section).getAllByText("Google", { selector: "strong" })
    ).toHaveLength(1)
  })

  it("renders the real profile, connections, agents, and shared objects directly", () => {
    mocks.settingsTab = "general"

    render(() => (
      <ShellNavigationContext
        value={{
          openSidebar: mocks.openSidebar,
          sidebarOpen: () => false,
          openQuickSearch: vi.fn(),
        }}
      >
        <AccountSurface settingsSurface={<div>Account settings</div>} />
      </ShellNavigationContext>
    ))

    expect(
      screen.getByRole("heading", { name: "Rowan Ellis" })
    ).toBeInTheDocument()
    expect(
      within(document.querySelector(".profile-card")!).getByText("@rowan")
    ).toBeInTheDocument()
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
      <ShellNavigationContext
        value={{
          openSidebar: mocks.openSidebar,
          sidebarOpen: () => false,
          openQuickSearch: vi.fn(),
        }}
      >
        <AccountSurface settingsSurface={<div>Account settings</div>} />
      </ShellNavigationContext>
    ))

    expect(screen.getByText(`${planName} · Active`)).toBeInTheDocument()
    expect(screen.queryByText(`Plan tier ${planTier} · Active`)).toBeNull()
  })

  it("treats a trialing store subscription as a paid plan, not the free upsell", () => {
    mocks.settingsTab = "general"
    mocks.profileData = {
      ...mocks.profileData,
      planTier: 0,
      subscriptionStatus: "trialing",
    }

    render(() => (
      <ShellNavigationContext
        value={{
          openSidebar: mocks.openSidebar,
          sidebarOpen: () => false,
          openQuickSearch: vi.fn(),
        }}
      >
        <AccountSurface settingsSurface={<div>Account settings</div>} />
      </ShellNavigationContext>
    ))

    expect(screen.queryByText("Free plan")).toBeNull()
    expect(screen.getByText(/· Active$/)).toBeInTheDocument()
  })

  // QA on DITTO-694: Pro bought on a legacy Strong account (tier 2) read
  // "Plus · Active" here while Plans & usage said Pro.
  it("names the versioned plan over the legacy profile tier", () => {
    mocks.settingsTab = "general"
    mocks.profileData = {
      ...mocks.profileData,
      planTier: 2,
      subscriptionStatus: "active",
    }
    mocks.billing = {
      status: "active",
      billingModel: "flexible_credits",
      planKey: "pro",
      planName: "Pro",
    }

    render(() => (
      <ShellNavigationContext
        value={{
          openSidebar: mocks.openSidebar,
          sidebarOpen: () => false,
          openQuickSearch: vi.fn(),
        }}
      >
        <AccountSurface settingsSurface={<div>Account settings</div>} />
      </ShellNavigationContext>
    ))

    expect(screen.getByText("Pro · Active")).toBeInTheDocument()
    expect(screen.queryByText("Plus · Active")).toBeNull()
    expect(screen.getByText("Manage plan")).toBeInTheDocument()
  })

  it.each([
    {
      planKey: "free",
      planName: "Free",
      label: "Compare Pay as you go, Plus and Pro",
    },
    { planKey: "payg", planName: "Flex", label: "Pay as you go" },
  ])("names the $planKey plan Pay as you go", ({ label, ...plan }) => {
    mocks.settingsTab = "general"
    mocks.billing = {
      status: "active",
      billingModel: "flexible_credits",
      ...plan,
    }

    render(() => (
      <ShellNavigationContext
        value={{
          openSidebar: mocks.openSidebar,
          sidebarOpen: () => false,
          openQuickSearch: vi.fn(),
        }}
      >
        <AccountSurface settingsSurface={<div>Account settings</div>} />
      </ShellNavigationContext>
    ))

    expect(screen.getByText(label)).toBeInTheDocument()
    expect(screen.queryByText(/\bFree\b/)).toBeNull()
    expect(screen.queryByText(/Flex/)).toBeNull()
  })

  it("switches between saved Ditto accounts from the visible Account page", async () => {
    mocks.settingsTab = "general"

    render(() => (
      <ShellNavigationContext
        value={{
          openSidebar: mocks.openSidebar,
          sidebarOpen: () => false,
          openQuickSearch: vi.fn(),
        }}
      >
        <AccountSurface settingsSurface={<div>Account settings</div>} />
      </ShellNavigationContext>
    ))

    const trigger = screen.getByRole("button", { name: /switch account/i })
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    expect(trigger).toHaveAttribute("aria-haspopup", "menu")
    expect(trigger).toHaveTextContent("person@example.com")

    await fireEvent.click(trigger)
    await Promise.resolve()

    expect(trigger).toHaveAttribute("aria-expanded", "true")
    expect(screen.getAllByText("person@example.com")).toHaveLength(2)
    const accountMenu = screen.getByRole("menu", {
      name: "Signed in accounts",
    })
    let workAccount = screen.getByRole("menuitem", {
      name: /switch to work account/i,
    })
    const addAccount = screen.getByRole("menuitem", {
      name: "Add another account",
    })
    expect(workAccount).toHaveFocus()

    const checkEnter = (button: HTMLElement) => {
      const held = { key: "Enter", repeat: true }
      expect(fireEvent.keyDown(button, held)).toBe(false)
      expect(fireEvent.keyDown(button, { ...held, keyCode: 229 })).toBe(true)
      fireEvent.keyUp(button, { key: "Enter" })
      expect(fireEvent.keyDown(button, { key: "Enter" })).toBe(true)
      fireEvent.keyUp(button, { key: "Enter" })
    }
    checkEnter(workAccount)
    await fireEvent.keyDown(accountMenu, { key: "ArrowDown" })
    expect(addAccount).toHaveFocus()
    checkEnter(addAccount)
    await fireEvent.keyDown(accountMenu, { key: "ArrowUp" })
    expect(workAccount).toHaveFocus()

    await fireEvent.keyDown(accountMenu, { key: "Escape" })
    await Promise.resolve()
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    expect(trigger).toHaveFocus()
    checkEnter(trigger)

    await fireEvent.click(trigger)
    workAccount = screen.getByRole("menuitem", {
      name: /switch to work account/i,
    })
    expect(workAccount).toHaveTextContent("work@example.com")

    await fireEvent.click(workAccount)
    await Promise.resolve()

    expect(mocks.switchAccount).toHaveBeenCalledWith("work")
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    expect(trigger).toHaveFocus()
  })

  it("keeps the account chooser open and reports switch failures", async () => {
    mocks.settingsTab = "general"
    mocks.switchAccount.mockRejectedValueOnce(new Error("offline"))
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {})

    render(() => (
      <ShellNavigationContext
        value={{
          openSidebar: mocks.openSidebar,
          sidebarOpen: () => false,
          openQuickSearch: vi.fn(),
        }}
      >
        <AccountSurface settingsSurface={<div>Account settings</div>} />
      </ShellNavigationContext>
    ))

    const trigger = screen.getByRole("button", { name: /switch account/i })
    await fireEvent.click(trigger)
    await fireEvent.click(
      screen.getByRole("menuitem", { name: /switch to work account/i })
    )

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn’t switch accounts. Please try again."
    )
    expect(trigger).toHaveAttribute("aria-expanded", "true")
    consoleError.mockRestore()
  })

  it("reports a late switch failure after the account chooser closes", async () => {
    const pending = Promise.withResolvers<void>()
    mocks.switchAccount.mockReturnValueOnce(pending.promise)
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      renderAccountLanding()
      const trigger = screen.getByRole("button", { name: /switch account/i })
      await fireEvent.click(trigger)
      await fireEvent.click(
        screen.getByRole("menuitem", { name: /switch to work account/i })
      )
      await fireEvent.click(trigger)
      expect(trigger).toHaveAttribute("aria-expanded", "false")
      const next = screen.getByRole("button", { name: "Account settings" })
      next.focus()
      pending.reject(new Error("offline"))
      await Promise.resolve()
      flush()
      expect(screen.queryByRole("alert")).toHaveTextContent(
        "Couldn’t switch accounts. Please try again."
      )
      expect(screen.queryByRole("menu")).toBeNull()
      expect(next).toHaveFocus()
      await fireEvent.click(trigger)
      expect(screen.queryByRole("alert")).toBeNull()
      expect(screen.getByRole("menu")).toBeVisible()
    } finally {
      consoleError.mockRestore()
    }
  })

  it("keeps all account actions disabled while a switch is pending", async () => {
    mocks.settingsTab = "general"
    let finishSwitch: (() => void) | undefined
    mocks.switchAccount.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishSwitch = resolve
        })
    )

    render(() => (
      <ShellNavigationContext
        value={{
          openSidebar: mocks.openSidebar,
          sidebarOpen: () => false,
          openQuickSearch: vi.fn(),
        }}
      >
        <AccountSurface settingsSurface={<div>Account settings</div>} />
      </ShellNavigationContext>
    ))

    const trigger = screen.getByRole("button", { name: /switch account/i })
    await fireEvent.click(trigger)
    const workAccount = screen.getByRole("menuitem", {
      name: /switch to work account/i,
    })
    const addAccount = screen.getByRole("menuitem", {
      name: "Add another account",
    })
    await fireEvent.click(workAccount)

    expect(workAccount).toBeDisabled()
    expect(workAccount).toHaveAttribute("aria-busy", "true")
    expect(workAccount).toHaveTextContent("Switching…")
    expect(addAccount).toBeDisabled()

    finishSwitch?.()
    await waitFor(() =>
      expect(trigger).toHaveAttribute("aria-expanded", "false")
    )
  })

  it("adds another account and preserves the complete return path", async () => {
    mocks.settingsTab = "general"
    const navigateToAccountLogin = vi.fn()
    window.history.replaceState({}, "", "/settings/general?graph=team#profile")

    render(() => (
      <ShellNavigationContext
        value={{
          openSidebar: mocks.openSidebar,
          sidebarOpen: () => false,
          openQuickSearch: vi.fn(),
        }}
      >
        <AccountSurface
          settingsSurface={<div>Account settings</div>}
          navigateToAccountLogin={navigateToAccountLogin}
        />
      </ShellNavigationContext>
    ))

    await fireEvent.click(
      screen.getByRole("button", { name: /switch account/i })
    )
    await fireEvent.click(
      screen.getByRole("menuitem", { name: "Add another account" })
    )

    await waitFor(() => expect(mocks.addAccount).toHaveBeenCalledOnce())
    expect(navigateToAccountLogin).toHaveBeenCalledWith(
      "/login?redirect=%2Fsettings%2Fgeneral%3Fgraph%3Dteam%23profile"
    )
  })

  it("hands demo visitors off instead of leaving for sign-in", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    mocks.settingsTab = "general"
    const navigateToAccountLogin = vi.fn()
    const handoff = vi.fn()
    window.addEventListener("ditto:demo:handoff", handoff)

    try {
      render(() => (
        <ShellNavigationContext
          value={{
            openSidebar: mocks.openSidebar,
            sidebarOpen: () => false,
            openQuickSearch: vi.fn(),
          }}
        >
          <AccountSurface
            settingsSurface={<div>Account settings</div>}
            navigateToAccountLogin={navigateToAccountLogin}
          />
        </ShellNavigationContext>
      ))
      const trigger = screen.getByRole("button", { name: /switch account/i })
      await fireEvent.click(trigger)
      await fireEvent.click(
        screen.getByRole("menuitem", { name: "Add another account" })
      )
      await waitFor(() => expect(handoff).toHaveBeenCalledOnce())
      expect(mocks.addAccount).not.toHaveBeenCalled()
      expect(navigateToAccountLogin).not.toHaveBeenCalled()
      expect(trigger).toHaveAttribute("aria-expanded", "false")
    } finally {
      window.removeEventListener("ditto:demo:handoff", handoff)
      vi.unstubAllEnvs()
    }
  })

  it("keeps the chooser open and reports add-account failures", async () => {
    mocks.settingsTab = "general"
    mocks.addAccount.mockRejectedValueOnce(new Error("offline"))
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {})

    render(() => (
      <ShellNavigationContext
        value={{
          openSidebar: mocks.openSidebar,
          sidebarOpen: () => false,
          openQuickSearch: vi.fn(),
        }}
      >
        <AccountSurface settingsSurface={<div>Account settings</div>} />
      </ShellNavigationContext>
    ))

    const trigger = screen.getByRole("button", { name: /switch account/i })
    await fireEvent.click(trigger)
    const addAccount = screen.getByRole("menuitem", {
      name: "Add another account",
    })
    await fireEvent.click(addAccount)

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn’t start sign-in. Please try again."
    )
    expect(trigger).toHaveAttribute("aria-expanded", "true")
    expect(addAccount).not.toBeDisabled()
    consoleError.mockRestore()
  })

  it("keeps connection and shared-object actions on their real routes", async () => {
    mocks.settingsTab = "general"

    render(() => (
      <ShellNavigationContext
        value={{
          openSidebar: mocks.openSidebar,
          sidebarOpen: () => false,
          openQuickSearch: vi.fn(),
        }}
      >
        <AccountSurface settingsSurface={<div>Account settings</div>} />
      </ShellNavigationContext>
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

  it("leaves settings destinations to the shared sidebar without duplicate Account shortcuts", async () => {
    mocks.settingsTab = "general"

    render(() => (
      <ShellNavigationContext
        value={{
          openSidebar: mocks.openSidebar,
          sidebarOpen: () => false,
          openQuickSearch: vi.fn(),
        }}
      >
        <AccountSurface settingsSurface={<div>Account settings</div>} />
      </ShellNavigationContext>
    ))

    expect(
      screen.queryByRole("button", { name: "Interface" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Proactive Suggestions" })
    ).not.toBeInTheDocument()

    expect(
      screen.queryByRole("button", { name: "Appearance" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Workflows" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Connectors" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Account settings" })
    ).toBeInTheDocument()
    expect(screen.getByRole("textbox", { name: "First name" })).toBeVisible()
    expect(screen.queryByRole("tab", { name: "Appearance" })).toBeNull()
    await fireEvent.click(
      screen.getByRole("button", { name: "Open settings navigation" })
    )
    expect(mocks.openSidebar).toHaveBeenCalledOnce()
  })

  it("offers every app language on Account, labeled by its own endonym", () => {
    renderAccountLanding()

    const select = screen.getByLabelText("Language") as HTMLSelectElement
    expect(
      Array.from(select.options).map((option) => option.textContent)
    ).toEqual(["English", "Español", "日本語"])
    expect(select.value).toBe("en")
  })

  it("switches the app language from Account and persists the choice", async () => {
    renderAccountLanding()

    const select = screen.getByLabelText("Language") as HTMLSelectElement
    fireEvent.change(select, { target: { value: "ja" } })

    await waitFor(() => expect(localStorage.getItem("ditto:locale")).toBe("ja"))
    expect(select.value).toBe("ja")
  })
  it.each([false, true])(
    "keeps the account chooser and principal until leaving is allowed (%s)",
    async (allowed) => {
      const { registerSurfaceLeaveGuard } =
        await import("@/lib/surfaceLeaveGuard")
      mocks.settingsTab = "general"
      mocks.switchAccount.mockClear()
      render(() => (
        <ShellNavigationContext
          value={{
            openSidebar: mocks.openSidebar,
            sidebarOpen: () => false,
            openQuickSearch: vi.fn(),
          }}
        >
          <AccountSurface settingsSurface={<div>Account settings</div>} />
        </ShellNavigationContext>
      ))
      const trigger = screen.getByRole("button", { name: /switch account/i })
      fireEvent.click(trigger)
      flush()
      let resolve!: (value: boolean) => void
      const pending = new Promise<boolean>((done) => {
        resolve = done
      })
      const unregister = registerSurfaceLeaveGuard({
        shouldBlock: () => true,
        beforeLeave: () => pending,
      })
      try {
        fireEvent.click(
          screen.getByRole("menuitem", { name: /switch to work account/i })
        )
        expect(mocks.switchAccount).not.toHaveBeenCalled()
        expect(trigger).toHaveAttribute("aria-expanded", "true")
        resolve(allowed)
        await pending
        await Promise.resolve()
        expect(mocks.switchAccount).toHaveBeenCalledTimes(allowed ? 1 : 0)
        await waitFor(() =>
          expect(trigger).toHaveAttribute("aria-expanded", String(!allowed))
        )
      } finally {
        unregister()
      }
    }
  )
})

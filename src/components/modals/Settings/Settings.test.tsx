import { flush } from "solid-js"
/// <reference lib="dom" />
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { createMemo, createSignal, Loading } from "solid-js"
import type { User } from "firebase/auth"
import {
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest"
import { setConfirmIdentityHandler } from "@/lib/confirmIdentity"
import * as firebase from "@/lib/firebase"
import { DittoHTTPError } from "@/types/errors"
import type { SettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { visibleSettingsTabItems } from "./settingsNav"
import StudioSettingsNav from "@/components/shell/StudioSettingsNav"
import { SettingsSurfaceContent } from "./Settings"
import { preloadSettingsPage, settingsPageTabs } from "./settingsPages"
import type { JSX } from "@solidjs/web"

// The Workflows item's suggestion count has its own tests; it reads the
// account's suggestions, which this suite does not set up.
vi.mock("@/components/workflows/WorkflowsNavCount", () => ({
  SettingsNavCount: () => null,
}))

async function press(element: HTMLElement) {
  await fireEvent.pointerDown(element, { pointerType: "mouse", button: 0 })
  await fireEvent.pointerUp(element, { pointerType: "mouse", button: 0 })
  await fireEvent.click(element)
}

const mocks = vi.hoisted(() => ({
  closeSettingsModal: vi.fn(),
  showConfirmationDialog: vi.fn(),
  featureOn: true,
  signOut: vi.fn(),
  deleteUserAccount: vi.fn(),
  refreshWaitingDeletion: vi.fn(),
  waitingDeletion: undefined as { id: string; until: Date } | undefined,
  gate: vi.fn(),
  track: vi.fn(),
  installScrollResetGuard: vi.fn((_element: unknown) => ({
    dispose: vi.fn(),
    remember: vi.fn(),
    reset: vi.fn(),
  })),
  settingsTab: "general",
  setSettingsSurfaceTab: vi.fn((tab: string) => {
    mocks.settingsTab = tab
  }),
  navigate: vi.fn(),
  isNative: false,
  isDesktop: false,
  appsPending: undefined as Promise<string> | undefined,
  // Retired rollout flags (apps, companies, chat_connectors, notifications,
  // dedicated_graphs) are not read any more: an empty map is the real answer.
  featureFlags: {} as Record<string, boolean>,
  accountConstructed: vi.fn(),
  mcpKeysConstructed: vi.fn(),
  mcpServersConstructed: vi.fn(),
}))

vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => () => mocks.isDesktop,
}))

vi.mock("@/lib/platform", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/platform")>()),
  isNativePlatform: () => mocks.isNative,
}))

// Only `useQueryClient` is stubbed: the V2 Settings import graph reaches
// src/lib/queryClient.ts, which constructs a real QueryClient at module scope.
vi.mock("@tanstack/solid-query", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/solid-query")>()),
  // Settings reads the feature flags off the query CACHE, not features.data,
  // so a features reset cannot suspend the app-root boundary (#2628).
  useQueryClient: () => ({
    getQueryData: (key: unknown) =>
      Array.isArray(key) && key[0] === "features"
        ? { features: mocks.featureFlags }
        : undefined,
  }),
}))

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    ChevronDown: Icon,
    CircleIcon: Icon,
    Rocket: Icon,
    Archive: Icon,
    Bot: Icon,
    Building2: Icon,
    CalendarClock: Icon,
    ChefHat: Icon,
    Code2: Icon,
    FlaskConical: Icon,
    Handshake: Icon,
    HardDrive: Icon,
    Import: Icon,
    Info: Icon,
    Keyboard: Icon,
    KeyRound: Icon,
    LayoutGrid: Icon,
    Luggage: Icon,
    Megaphone: Icon,
    MemoryStick: Icon,
    Network: Icon,
    Palette: Icon,
    Plug: Icon,
    Server: Icon,
    Settings: Icon,
    ShieldCheck: Icon,
    Skull: Icon,
    SlidersHorizontal: Icon,
    Terminal: Icon,
    UserCheck: Icon,
    UserCircle: Icon,
    Users: Icon,
    Volume2: Icon,
  }
})

// Stub the heavy Workflows surface (transitively pulls in RecipeForm →
// RecipeCanvas and a wide icon set) — this test exercises Settings tab wiring,
// not the surface. Mirrors how the other heavy tab contents are mocked below.
vi.mock("@/components/workflows/WorkflowsSurface", () => ({
  default: () => <div data-testid="workflows-surface" />,
}))

// The merge groups have their own tests; here they only need to be placed.
vi.mock("@/components/merge/MergeSettingsGroups", () => ({
  default: () => <div data-testid="merge-settings-groups" />,
}))

vi.mock("@/components/billing/StoreSubscriptionNotice", () => ({
  MyStoreSubscriptionNotice: () => <div data-testid="my-store-notice" />,
  PreloadStoreSubscription: () => null,
}))

vi.mock("@/api/userContent", () => ({
  deleteUserAccount: mocks.deleteUserAccount,
}))

vi.mock("@/hooks/useWaitingDeletion", () => ({
  useWaitingDeletion: () => () => mocks.waitingDeletion,
  refreshWaitingDeletion: mocks.refreshWaitingDeletion,
}))

vi.mock("@solidjs/router", () => ({
  useNavigate: () => mocks.navigate,
}))

vi.mock("@/components/shell/AgentsSurface", () => ({
  default: () => <div>Agents settings content</div>,
}))

// Instructions & style has its own editor tests.
vi.mock("@/components/modals/Settings/InstructionExtensionsSection", () => ({
  default: () => <div>Instructions settings content</div>,
}))
vi.mock("@/components/modals/Settings/AboutTabContent", () => ({
  default: () => <div>About settings content</div>,
}))

vi.mock("@/components/modals/Settings/ArchivedTabContent", () => ({
  default: () => <div>Archived settings content</div>,
}))
vi.mock("@/components/modals/Settings/FeedbackTabContent", () => ({
  default: () => <div>Feedback settings content</div>,
}))

vi.mock("@/components/sovereign/VaultSecrets", () => ({
  VaultSecrets: (props: { children: JSX.Element; onSecurity: () => void }) => (
    <>
      {props.children}
      <button onClick={props.onSecurity}>Set up your vault</button>
    </>
  ),
}))

vi.mock("@/components/modals/Settings/SecretsTabContent", () => ({
  default: () => <div>Secrets settings content</div>,
}))

vi.mock("@/components/modals/Settings/SkillsTabContent", () => ({
  default: () => <div>Skills settings content</div>,
}))

vi.mock("@/components/modals/Settings/AppsTabContent", () => ({
  default: () => {
    const loaded = mocks.appsPending
      ? createMemo(() => Promise.resolve().then(() => mocks.appsPending!))
      : () => "ready"
    return (
      <div data-loaded={loaded()}>
        Apps settings content
        <div data-scroll-reset-guard data-scroll-reset-key="apps-list">
          Nested apps list
        </div>
      </div>
    )
  },
}))

vi.mock("@/components/modals/Settings/DevTabContent", () => ({
  default: () => <div>Dev settings content</div>,
}))

vi.mock("@/components/modals/Settings/ImportTabContent", () => ({
  default: () => <div>Import settings content</div>,
}))

vi.mock("@/components/modals/Settings/MCPKeysTabContent", () => ({
  default: () => {
    mocks.mcpKeysConstructed()
    return <div>MCP keys settings content</div>
  },
}))

vi.mock("@/components/modals/Settings/MCPServersTabContent", () => ({
  default: () => {
    mocks.mcpServersConstructed()
    return <div>MCP servers settings content</div>
  },
}))

vi.mock("@/components/modals/Settings/PassportTabContent", () => ({
  default: () => <div>Passport settings content</div>,
}))

vi.mock("@/components/modals/Settings/PreferencesTabContent", () => ({
  default: (props: { onTabChange?: (tab: "voice" | "models") => void }) => (
    <div>
      Preferences settings content
      <button type="button" onClick={() => props.onTabChange?.("voice")}>
        Open read-aloud voice
      </button>
      <button type="button" onClick={() => props.onTabChange?.("models")}>
        Open AI models
      </button>
    </div>
  ),
}))

vi.mock("@/components/modals/Settings/KeyboardShortcutsTabContent", () => ({
  default: () => <div>Keyboard shortcuts settings content</div>,
}))

vi.mock("@/components/modals/Settings/UsageTabContent", () => ({
  default: () => <div>Usage settings content</div>,
}))

vi.mock("@/components/modals/Settings/ReceiptsTabContent", () => ({
  default: () => <div>Receipts settings content</div>,
}))

vi.mock("@/components/modals/Settings/StorageTabContent", () => ({
  default: () => <div>Storage settings content</div>,
}))

vi.mock("@/components/modals/Settings/StandingApprovalsTabContent", () => ({
  default: () => <div>Approvals settings content</div>,
}))

vi.mock("@/components/modals/Settings/TeleportTabContent", () => ({
  default: () => <div>Teleport settings content</div>,
}))

vi.mock("@/components/modals/Settings/AccountTabContent", () => ({
  default: () => {
    mocks.accountConstructed()
    return <div>Account settings content</div>
  },
}))
vi.mock("@/components/modals/Settings/VoiceSettingsContent", () => ({
  default: () => <div>Voice settings content</div>,
}))

vi.mock("@/components/model-preferences/ModelPreferencesModal", () => ({
  default: () => <div>Models settings content</div>,
}))

vi.mock("@/components/ui/buttons/ModalButton", () => ({
  ModalButton: (props: { children: JSX.Element; onClick?: () => void }) => (
    <button type="button" onClick={() => props.onClick?.()}>
      {props.children}
    </button>
  ),
}))

vi.mock("@/hooks/useAuth", () => ({
  // `user` is a signal accessor in the real hook — useDittoQuery (pulled in via
  // query hooks like useUser) calls authUser(), so the mock must be callable.
  useAuth: () => ({
    signOut: mocks.signOut,
    user: () => ({ uid: "test-user" }),
  }),
}))

// Feature-flag tab gating reads useFeatures(); mock it (all flags on) so the
// rollout-gated tabs (graphs/apps) stay visible in tests.
vi.mock("@/hooks/useFeatures", () => ({
  useFeatures: () => ({
    isLoading: false,
    isPending: false,
    get data() {
      return { features: mocks.featureFlags }
    },
  }),
  useFeature: () => () => mocks.featureOn,
}))

vi.mock("@/components/modals/Settings/ConsolesTabContent", () => ({
  default: () => <div>Consoles settings content</div>,
}))

vi.mock("@/components/modals/Settings/KnowledgeGraphsTabContent", () => ({
  default: (props: { view?: string; sovereignPersonal?: boolean }) => (
    <div data-main-sovereign={String(props.sovereignPersonal === true)}>
      {props.view === "encryption"
        ? "Encryption settings content"
        : "Groups settings content"}
    </div>
  ),
}))

const sovereignStatus = vi.hoisted(() => ({ known: true, enrolled: false }))
vi.mock("@/hooks/useSovereignMemory", () => ({
  useSovereignStatus: () => ({
    get isSuccess() {
      return sovereignStatus.known
    },
    get data() {
      return { enrolled: sovereignStatus.enrolled }
    },
  }),
}))

// The sovereign spaces section has its own tests (SovereignMemoryPanel.test).
vi.mock("@/components/modals/Settings/SovereignMemoryPanel", () => ({
  SovereignMemorySection: () => null,
}))

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({
    showConfirmationDialog: mocks.showConfirmationDialog,
  }),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  settingsSurfaceTab: () => mocks.settingsTab,
  setSettingsSurfaceTab: mocks.setSettingsSurfaceTab,
  requestSettings: mocks.setSettingsSurfaceTab,
}))

vi.mock("@/lib/analytics", () => ({
  track: mocks.track,
}))

vi.mock("@/lib/scroll-reset-guard", () => ({
  installScrollResetGuard: mocks.installScrollResetGuard,
}))

vi.mock("@/simulator/useSimulatorGate", () => ({
  useSimulatorGate: () => ({
    gate: mocks.gate,
    isSimulator: false,
  }),
}))

// The app loads pages while idle, so by the time one is opened it is ready.
beforeAll(async () => {
  await Promise.all(settingsPageTabs.map(preloadSettingsPage))
})

describe("SettingsSurfaceContent", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    sessionStorage.clear()
    mocks.settingsTab = "general"
    mocks.isNative = false
    mocks.isDesktop = false
    mocks.appsPending = undefined
    mocks.featureFlags = {}
  })

  it("keeps personal sections reachable from the mobile Settings page", async () => {
    const [activeTab, setActiveTab] =
      createSignal<SettingsSurfaceTab>("general")
    render(() => (
      <SettingsSurfaceContent
        showDesktopSidebar={false}
        activeTab={activeTab}
        onTabChange={setActiveTab}
      />
    ))
    const selector = screen.getByRole("button", { name: "Settings section" })
    expect(selector).toHaveTextContent("Account")
    // Each page opens its first tab; the page's tab strip reaches the rest.
    for (const [page, value, content, tab, tabValue, tabContent] of [
      [
        "Data controls",
        "passport",
        "Passport settings content",
        "Import",
        "import",
        "Import settings content",
      ],
      [
        "Privacy & security",
        "security",
        "Memory privacy",
        "Secrets",
        "secrets",
        "Secrets settings content",
      ],
      [
        "General",
        "preferences",
        "Preferences settings content",
        "Keyboard",
        "keyboard",
        "Keyboard shortcuts settings content",
      ],
      [
        "Billing",
        "usage",
        "Usage settings content",
        "Receipts",
        "receipts",
        "Receipts settings content",
      ],
    ]) {
      await press(selector)
      await press(await screen.findByRole("menuitemradio", { name: page }))
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
      expect(activeTab()).toBe(value)
      expect(await screen.findByText(content, { exact: false })).toBeVisible()
      if (value === "security") {
        const disclosure = screen.getByText("Existing cloud memories by Space")
        expect(
          screen.getByText("Encryption settings content")
        ).not.toBeVisible()
        await fireEvent.click(disclosure)
        expect(screen.getByText("Encryption settings content")).toBeVisible()
      }
      expect(selector).toHaveAccessibleDescription(page)
      const strip = screen.getByRole("tablist", { name: page })
      await press(within(strip).getByRole("tab", { name: tab }))
      expect(activeTab()).toBe(tabValue)
      expect(
        await screen.findByText(tabContent, { exact: false })
      ).toBeVisible()
      expect(within(strip).getByRole("tab", { name: tab })).toHaveAttribute(
        "aria-selected",
        "true"
      )
      // The picker still names the page, not the tab.
      expect(selector).toHaveAccessibleDescription(page)
      expect(screen.getByRole("button", { name: "Settings section" })).toBe(
        selector
      )
    }
    expect(mocks.setSettingsSurfaceTab).not.toHaveBeenCalled()
  })

  it("lists the former Customize pages in the mobile picker with no flags", async () => {
    mocks.featureFlags = {}
    const [activeTab, setActiveTab] =
      createSignal<SettingsSurfaceTab>("general")
    render(() => (
      <SettingsSurfaceContent
        showDesktopSidebar={false}
        activeTab={activeTab}
        onTabChange={setActiveTab}
      />
    ))
    await press(screen.getByRole("button", { name: "Settings section" }))
    const selector = within(await screen.findByRole("menu"))
    // Ungated former Customize pages are listed beside Account.
    expect(
      selector.getByRole("menuitemradio", { name: "Models" })
    ).toBeInTheDocument()
    expect(
      selector.getByRole("menuitemradio", { name: "Account" })
    ).toBeInTheDocument()
    // Connectors opens on Apps: the apps flags are retired (always on).
    await press(selector.getByRole("menuitemradio", { name: "Connectors" }))
    expect(activeTab()).toBe("apps")
    const strip = screen.getByRole("tablist", { name: "Connectors" })
    expect(
      within(strip)
        .getAllByRole("tab")
        .map((tab) => tab.textContent)
    ).toEqual(["Connectors", "Use Ditto in other apps", "Custom tools (MCP)"])
  })

  it("opens each mobile section on its first tab with no flags", async () => {
    mocks.featureFlags = {}
    const [activeTab, setActiveTab] =
      createSignal<SettingsSurfaceTab>("general")
    render(() => (
      <SettingsSurfaceContent
        showDesktopSidebar={false}
        activeTab={activeTab}
        onTabChange={setActiveTab}
      />
    ))
    const trigger = screen.getByRole("button", { name: "Settings section" })
    const open = async () => {
      await press(trigger)
      return within(await screen.findByRole("menu"))
    }
    await press(
      (await open()).getByRole("menuitemradio", { name: "Spaces & sharing" })
    )
    expect(activeTab()).toBe("groups")
    expect(screen.getByText("Groups settings content")).toBeInTheDocument()
    // Connectors is a Settings page (DITTO-2472) and opens on Apps.
    await press(
      (await open()).getByRole("menuitemradio", { name: "Connectors" })
    )
    expect(activeTab()).toBe("apps")
    // The consoles link-out is no longer gated: Developer opens on it.
    await press(
      (await open()).getByRole("menuitemradio", { name: "Developer" })
    )
    expect(activeTab()).toBe("consoles")
    // Privacy & security is never gated: encryption is always one tap away.
    await press(
      (await open()).getByRole("menuitemradio", { name: "Privacy & security" })
    )
    expect(activeTab()).toBe("security")
    // Notifications sits inside General with no flag.
    await press((await open()).getByRole("menuitemradio", { name: "General" }))
    expect(activeTab()).toBe("preferences")
    const general = within(screen.getByRole("tablist", { name: "General" }))
    expect(general.getByRole("tab", { name: "Keyboard" })).toBeInTheDocument()
    expect(
      general.getByRole("tab", { name: "Notifications" })
    ).toBeInTheDocument()
  })

  it("keeps the mobile selector focused and mounted while a cold section loads", async () => {
    let resolve!: (value: string) => void
    mocks.appsPending = new Promise((done) => {
      resolve = done
    })
    // Start on another page: choosing the page you are on does not navigate.
    const [activeTab, setActiveTab] = createSignal<SettingsSurfaceTab>("models")
    const { container } = render(() => (
      <Loading fallback={<div>Outer loading</div>}>
        <main id="main-content">
          <SettingsSurfaceContent
            showDesktopSidebar={false}
            activeTab={activeTab}
            onTabChange={setActiveTab}
          />
        </main>
      </Loading>
    ))
    const main = container.querySelector("#main-content")!
    const selector = screen.getByRole("button", { name: "Settings section" })
    selector.focus()
    await press(selector)
    await press(
      await screen.findByRole("menuitemradio", { name: "Connectors" })
    )
    await waitFor(() => expect(selector).toHaveFocus())
    expect(activeTab()).toBe("apps")
    expect(
      screen.getByRole("status", { name: "Loading settings" })
    ).toBeVisible()
    expect(screen.queryByText("Outer loading")).toBeNull()
    expect(main.isConnected).toBe(true)
    expect(selector).toHaveFocus()
    resolve("ready")
    await waitFor(() =>
      expect(screen.getByText(/Apps settings content/)).toBeVisible()
    )
    expect(container.querySelector("#main-content")).toBe(main)
    expect(screen.getByRole("button", { name: "Settings section" })).toBe(
      selector
    )
    expect(selector).toHaveFocus()
  })

  it("does not add the mobile selector to desktop or legacy Settings", () => {
    const legacy = render(() => <SettingsSurfaceContent />)
    expect(
      screen.queryByRole("button", { name: "Settings section" })
    ).toBeNull()
    legacy.unmount()
    mocks.isDesktop = true
    render(() => <SettingsSurfaceContent showDesktopSidebar={false} />)
    expect(
      screen.queryByRole("button", { name: "Settings section" })
    ).toBeNull()
    expect(screen.getByText("Account settings content")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Profile" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Connectors" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Agents" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Archived" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Models" })).toBeNull()
  })

  it("shows Apps and Notifications with an empty feature map", () => {
    mocks.featureFlags = {}

    mocks.settingsTab = "apps"
    const apps = render(() => <SettingsSurfaceContent />)

    const navigation = screen.getByRole("tablist", {
      name: "Settings sections",
    })
    expect(
      within(navigation).getByRole("tab", { name: "Connectors" })
    ).toHaveAttribute("id", "settings-tab-apps")
    expect(
      within(screen.getByRole("tablist", { name: "Connectors" }))
        .getAllByRole("tab")
        .map((tab) => tab.textContent)
    ).toEqual(["Connectors", "Use Ditto in other apps", "Custom tools (MCP)"])
    expect(
      screen.queryByRole("tab", { name: "App development" })
    ).not.toBeInTheDocument()
    apps.unmount()

    mocks.settingsTab = "preferences"
    render(() => <SettingsSurfaceContent />)
    const general = within(screen.getByRole("tablist", { name: "General" }))
    expect(general.getByRole("tab", { name: "Appearance" })).toBeInTheDocument()
    expect(
      general.getByRole("tab", { name: "Notifications" })
    ).toBeInTheDocument()
  })

  it("can render an overlay-owned tab without changing the main settings state", () => {
    render(() => (
      <SettingsSurfaceContent
        activeTab={() => "storage"}
        showDesktopSidebar={false}
      />
    ))

    expect(screen.getByText("Storage settings content")).toBeInTheDocument()
    // Without the rail, the panel belongs to its page's strip.
    expect(screen.getByRole("tabpanel", { name: "Private storage" })).toBe(
      document.getElementById("settings-surface-panel")
    )
    expect(
      screen.getByRole("tab", { name: "Private storage" })
    ).toHaveAttribute("aria-controls", "settings-surface-panel")
    expect(document.getElementById("settings-surface-panel")).toHaveAttribute(
      "data-settings-tab",
      "storage"
    )
    expect(screen.queryByText("Account settings content")).toBeNull()
    expect(mocks.setSettingsSurfaceTab).not.toHaveBeenCalled()
    expect(mocks.settingsTab).toBe("general")
  })

  it("routes Preferences destinations through overlay-owned local tab state", async () => {
    const [activeTab, setActiveTab] =
      createSignal<SettingsSurfaceTab>("preferences")

    render(() => (
      <SettingsSurfaceContent
        activeTab={activeTab}
        onTabChange={setActiveTab}
        showDesktopSidebar={false}
      />
    ))

    await fireEvent.click(
      screen.getByRole("button", { name: "Open read-aloud voice" })
    )
    expect(screen.getByText("Voice settings content")).toBeInTheDocument()
    expect(mocks.setSettingsSurfaceTab).not.toHaveBeenCalled()

    setActiveTab("preferences")
    flush()
    await fireEvent.click(
      screen.getByRole("button", { name: "Open AI models" })
    )
    expect(screen.getByText("Models settings content")).toBeInTheDocument()
    expect(mocks.setSettingsSurfaceTab).not.toHaveBeenCalled()
  })

  it("constructs Account and MCP content only for their selected tabs", () => {
    mocks.settingsTab = "consoles"
    const first = render(() => (
      <SettingsSurfaceContent showDesktopSidebar={false} />
    ))
    expect(mocks.accountConstructed).not.toHaveBeenCalled()
    expect(mocks.mcpKeysConstructed).not.toHaveBeenCalled()
    expect(mocks.mcpServersConstructed).not.toHaveBeenCalled()
    first.unmount()

    mocks.settingsTab = "general"
    const account = render(() => (
      <SettingsSurfaceContent showDesktopSidebar={false} />
    ))
    expect(mocks.accountConstructed).toHaveBeenCalledOnce()
    expect(mocks.mcpKeysConstructed).not.toHaveBeenCalled()
    expect(mocks.mcpServersConstructed).not.toHaveBeenCalled()
    account.unmount()

    // MCP servers and Use Ditto in other apps are separate pages (DITTO-2524).
    mocks.settingsTab = "mcp"
    const servers = render(() => (
      <SettingsSurfaceContent showDesktopSidebar={false} />
    ))
    expect(mocks.mcpServersConstructed).toHaveBeenCalledOnce()
    expect(mocks.mcpKeysConstructed).not.toHaveBeenCalled()
    servers.unmount()

    mocks.settingsTab = "ditto-mcp"
    render(() => <SettingsSurfaceContent showDesktopSidebar={false} />)
    expect(mocks.mcpKeysConstructed).toHaveBeenCalledOnce()
    expect(mocks.mcpServersConstructed).toHaveBeenCalledOnce()
    expect(mocks.accountConstructed).toHaveBeenCalledOnce()
  })

  it("renders the Archived tab content when the archived tab is active", () => {
    mocks.settingsTab = "archived"
    render(() => <SettingsSurfaceContent showDesktopSidebar={false} />)

    expect(screen.getByText("Archived settings content")).toBeInTheDocument()
  })

  // Same failure mode as the groups tab above: a settings tab needs BOTH the
  // case in tabContent() and its own <Match> in the render Switch. Miss the
  // <Match> and the whole vault UI is unreachable while the tab still appears
  // in the nav, which looks like a broken feature rather than a wiring bug.
  it("renders the Secrets tab content when the secrets tab is active", () => {
    mocks.settingsTab = "secrets"
    render(() => <SettingsSurfaceContent showDesktopSidebar={false} />)

    expect(screen.getByText("Secrets settings content")).toBeInTheDocument()
    expect(screen.queryByText("Account settings content")).toBeNull()
  })

  it("moves focus to the Encryption tab when Secrets opens vault setup", async () => {
    const [activeTab, setActiveTab] =
      createSignal<SettingsSurfaceTab>("secrets")
    render(() => (
      <SettingsSurfaceContent
        activeTab={activeTab}
        onTabChange={setActiveTab}
        showDesktopSidebar={false}
      />
    ))

    const setup = screen.getByRole("button", { name: "Set up your vault" })
    setup.focus()
    await fireEvent.click(setup)

    expect(setup).not.toBeInTheDocument()
    const encryption = screen.getByRole("tab", { name: "Encryption" })
    expect(encryption).toHaveAttribute("aria-selected", "true")
    expect(encryption).toHaveFocus()
  })

  it("renders the Keyboard tab content when the keyboard tab is active", () => {
    mocks.settingsTab = "keyboard"
    render(() => <SettingsSurfaceContent showDesktopSidebar={false} />)

    expect(
      screen.getByText("Keyboard shortcuts settings content")
    ).toBeInTheDocument()
    expect(screen.queryByText("Account settings content")).toBeNull()
  })

  // Regression for audit E1: the groups tab must have its own <Match> in the
  // render Switch, otherwise it silently falls through to Account content and
  // the entire KG-sharing UI is unreachable.
  it("renders the Groups tab content when the groups tab is active", () => {
    mocks.settingsTab = "groups"
    render(() => <SettingsSurfaceContent showDesktopSidebar={false} />)

    expect(screen.getByText("Groups settings content")).toBeInTheDocument()
    expect(screen.queryByText("Account settings content")).toBeNull()
  })

  it.each([true, false])(
    "says that a Sovereign Vault goes too, where there can be one: %s",
    (on) => {
      mocks.featureOn = on
      mocks.settingsTab = "danger"
      mocks.showConfirmationDialog.mockClear()
      render(() => <SettingsSurfaceContent />)
      fireEvent.click(screen.getByRole("button", { name: "Delete account" }))
      mocks.featureOn = true
      const { content, notice } = mocks.showConfirmationDialog.mock.calls[0]![0]
      expect(content).toContain("This action cannot be undone.")
      expect(content.includes("Sovereign Vault")).toBe(on)
      // Store subscriptions are named before the person confirms.
      expect(render(notice).getByTestId("my-store-notice")).toBeInTheDocument()
    }
  )

  // Having the feature is not the same as a sovereign main memory: the first
  // must not take cloud protection away from an account without the second.
  it.each([
    { on: false, known: false, enrolled: false, held: false },
    { on: true, known: true, enrolled: false, held: false },
    { on: true, known: true, enrolled: true, held: true },
    { on: true, known: false, enrolled: false, held: true },
  ])(
    "holds back cloud protection only for a sovereign main memory: %o",
    ({ on, known, enrolled, held }) => {
      onTestFinished(() => {
        mocks.featureOn = true
        Object.assign(sovereignStatus, { known: true, enrolled: false })
      })
      mocks.featureOn = on
      Object.assign(sovereignStatus, { known, enrolled })
      mocks.settingsTab = "security"
      render(() => <SettingsSurfaceContent />)
      expect(screen.getByText("Encryption settings content")).toHaveAttribute(
        "data-main-sovereign",
        String(held)
      )
    }
  )

  // A deletion that waits has not started, and can be taken back.
  it("stays signed in when the deletion waits, and offers to keep the account", async () => {
    mocks.settingsTab = "danger"
    const activeAuth = vi.spyOn(firebase, "getActiveAuth")
    onTestFinished(() => activeAuth.mockRestore())
    activeAuth.mockImplementation(
      () => ({ currentUser: { uid: "owner" } }) as never
    )
    mocks.deleteUserAccount.mockResolvedValue({
      ok: { id: "request", waitsUntil: "2027-01-12T12:00:00Z" },
    })
    const view = render(() => <SettingsSurfaceContent />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Delete account" })
    )
    mocks.signOut.mockClear()
    await mocks.showConfirmationDialog.mock.lastCall![0].onConfirm()
    expect(mocks.refreshWaitingDeletion).toHaveBeenCalledOnce()
    expect(mocks.signOut).not.toHaveBeenCalled()

    view.unmount()
    mocks.waitingDeletion = {
      id: "request",
      until: new Date("2027-01-12T12:00:00Z"),
    }
    onTestFinished(() => {
      mocks.waitingDeletion = undefined
    })
    render(() => <SettingsSurfaceContent />)
    expect(screen.getByText(/January 12, 2027/)).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Keep my account" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Delete account" })).toBeNull()
  })

  // Delete account opens from the Account page (DITTO-2597): an export comes
  // first, and sharing and sign-in are left to their own pages.
  it("confirms before deleting, and signs out only that account", async () => {
    mocks.settingsTab = "danger"
    const owner = { uid: "owner" } as User
    let active: User | null = owner
    const activeAuth = vi.spyOn(firebase, "getActiveAuth")
    onTestFinished(() => activeAuth.mockRestore())
    activeAuth.mockImplementation(() => ({ currentUser: active }) as never)
    const ask = vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValue({ user: owner, passkeyProof: "proof" })
    onTestFinished(setConfirmIdentityHandler(ask))
    mocks.deleteUserAccount.mockImplementation(async (_user, proof) =>
      proof
        ? { ok: { id: "request" } }
        : {
            err: new DittoHTTPError(428, "HTTP 428", {
              payload: { code: "recent_sign_in_required" },
            }),
          }
    )
    render(() => <SettingsSurfaceContent />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Delete account" })
    )
    const { onConfirm } = mocks.showConfirmationDialog.mock.lastCall![0]
    mocks.signOut.mockClear()

    await onConfirm()
    expect(ask).toHaveBeenCalledWith(owner, "account:delete")
    expect(mocks.deleteUserAccount).toHaveBeenCalledOnce()
    expect(mocks.signOut).not.toHaveBeenCalled()

    await onConfirm()
    expect(mocks.deleteUserAccount).toHaveBeenLastCalledWith(owner, "proof")
    expect(mocks.signOut).toHaveBeenCalledOnce()

    // Somebody switches to another account while they confirm.
    ask.mockImplementationOnce(async () => {
      active = { uid: "other" } as User
      return { user: owner, passkeyProof: "proof" }
    })
    await onConfirm()
    expect(mocks.signOut).toHaveBeenCalledOnce()

    // Without an account there is nothing to delete.
    active = null
    mocks.deleteUserAccount.mockClear()
    await onConfirm()
    expect(mocks.deleteUserAccount).not.toHaveBeenCalled()
  })

  it("offers an export before deleting the account", async () => {
    mocks.settingsTab = "danger"
    render(() => <SettingsSurfaceContent />)

    expect(screen.getByText("Before you delete")).toBeInTheDocument()
    // Merging accounts and Spaces sits above the export and the deletion.
    const merge = screen.getByTestId("merge-settings-groups")
    expect(
      merge.compareDocumentPosition(screen.getByText("Before you delete")) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(
      screen.getByText("Export & backup", { selector: ".settings-row-title" })
    ).toBeInTheDocument()
    for (const removed of ["Spaces & sharing", "Account security"])
      expect(
        screen.queryByText(removed, { selector: ".settings-row-title" })
      ).toBeNull()
    // A quiet tab of Account: the Account entry is the current page, and the
    // page has no strip.
    const navigation = screen.getByRole("tablist", {
      name: "Settings sections",
    })
    expect(
      within(navigation).getByRole("tab", { name: "Account" })
    ).toHaveAttribute("aria-selected", "true")
    expect(screen.getAllByRole("tablist")).toEqual([navigation])
    expect(screen.getByRole("tabpanel")).toHaveAttribute(
      "aria-labelledby",
      "settings-tab-general"
    )
    await fireEvent.click(screen.getByRole("button", { name: "Open exports" }))

    expect(mocks.setSettingsSurfaceTab).toHaveBeenCalledWith("passport")
  })

  // The user-facing Apps tab must render Apps content (not silently fall through
  // to Account when its <Match> is missing).
  it("renders the Apps tab content when the apps tab is active", () => {
    mocks.settingsTab = "apps"
    render(() => <SettingsSurfaceContent showDesktopSidebar={false} />)

    expect(screen.getByText("Apps settings content")).toBeInTheDocument()
    expect(screen.queryByText("Account settings content")).toBeNull()
  })

  // Guards the easy-to-forget <Match when={... === "consoles"}> wiring.
  it("renders the console links when the consoles tab is active", () => {
    mocks.settingsTab = "consoles"
    render(() => <SettingsSurfaceContent showDesktopSidebar={false} />)

    expect(screen.getByText("Consoles settings content")).toBeInTheDocument()
    expect(screen.queryByText("Account settings content")).toBeNull()
  })

  it("renders the Storage tab content when the storage tab is active", () => {
    mocks.settingsTab = "storage"
    render(() => <SettingsSurfaceContent showDesktopSidebar={false} />)

    expect(screen.getByText("Storage settings content")).toBeInTheDocument()
    expect(screen.queryByText("Account settings content")).toBeNull()
  })

  it("does not render Dev settings content from a native deep link", () => {
    mocks.settingsTab = "dev"
    mocks.isNative = true
    render(() => <SettingsSurfaceContent showDesktopSidebar={false} />)

    expect(screen.queryByText("Dev settings content")).toBeNull()
    expect(mocks.setSettingsSurfaceTab).toHaveBeenCalledWith("general")
  })

  it("exposes desktop settings navigation as a keyboardable tablist", () => {
    render(() => <SettingsSurfaceContent />)

    const tablist = screen.getByRole("tablist", {
      name: "Settings sections",
    })
    const accountTab = within(tablist).getByRole("tab", { name: "Account" })
    const billingTab = within(tablist).getByRole("tab", { name: "Billing" })

    expect(accountTab).toHaveAttribute("aria-selected", "true")
    expect(accountTab).toHaveAttribute("id", "settings-tab-general")
    expect(accountTab).toHaveAttribute(
      "aria-controls",
      "settings-surface-panel"
    )
    expect(screen.getByRole("tabpanel")).toHaveAttribute(
      "aria-labelledby",
      "settings-tab-general"
    )
    // Account is a single-tab page, so it carries no tab strip.
    expect(screen.queryByRole("tablist", { name: "Account" })).toBeNull()
    expect(screen.getAllByRole("tablist")).toEqual([tablist])

    expect(
      fireEvent.keyDown(tablist, { key: "ArrowDown", ctrlKey: true })
    ).toBe(true)
    expect(mocks.setSettingsSurfaceTab).not.toHaveBeenCalled()
    fireEvent.keyDown(tablist, { key: "ArrowDown" })
    flush()

    // One entry per page: ArrowDown moves from Account to Billing.
    expect(mocks.setSettingsSurfaceTab).toHaveBeenCalledWith("usage")
    expect(billingTab).toHaveAttribute("tabindex", "-1")
  })

  it("selects a page's entry for any of its tabs and moves on from that page", () => {
    mocks.settingsTab = "keyboard"
    render(() => <SettingsSurfaceContent />)
    const tablist = screen.getByRole("tablist", {
      name: "Settings sections",
    })
    const general = within(tablist).getByRole("tab", { name: "General" })
    expect(general).toHaveAttribute("aria-selected", "true")
    expect(general).toHaveAttribute("tabindex", "0")
    expect(
      within(tablist)
        .getAllByRole("tab")
        .filter((tab) => tab.getAttribute("aria-selected") === "true")
    ).toEqual([general])
    expect(
      within(screen.getByRole("tablist", { name: "General" })).getByRole(
        "tab",
        { name: "Keyboard" }
      )
    ).toHaveAttribute("aria-selected", "true")

    fireEvent.keyDown(tablist, { key: "ArrowDown" })
    flush()
    expect(mocks.setSettingsSurfaceTab).toHaveBeenCalledWith("general")
  })

  // After a WKWebView memory-pressure reload the last tab is restored from
  // localStorage but the panel used to reopen at scrollTop 0 — the persisted
  // per-tab position must be handed back to the root scroll guard on mount.
  it("restores the persisted scroll position for the active tab on mount", () => {
    sessionStorage.setItem("settings:scrollTop:general", "240")
    render(() => <SettingsSurfaceContent showDesktopSidebar={false} />)

    const rootGuardIndex = mocks.installScrollResetGuard.mock.calls.findIndex(
      ([element]) =>
        (element as HTMLElement).classList.contains("settings-surface-scroll")
    )
    expect(rootGuardIndex).toBeGreaterThanOrEqual(0)
    const rootGuard =
      mocks.installScrollResetGuard.mock.results[rootGuardIndex].value
    expect(rootGuard.remember).toHaveBeenCalledWith(240)
  })

  it("starts an unvisited section at the top while restoring a revisited section", () => {
    sessionStorage.setItem("settings:scrollTop:preferences", "420")
    const [tab, setTab] = createSignal<SettingsSurfaceTab>("preferences")
    const { container } = render(() => (
      <SettingsSurfaceContent activeTab={tab} showDesktopSidebar={false} />
    ))
    const panel = container.querySelector<HTMLElement>(
      ".settings-surface-scroll"
    )!
    expect(panel.scrollTop).toBe(420)

    setTab("voice")
    flush()
    expect(panel.scrollTop).toBe(0)
    expect(panel.dataset.settingsTab).toBe("voice")

    panel.scrollTop = 180
    setTab("preferences")
    flush()
    expect(panel.scrollTop).toBe(420)
  })

  it("persists guard-reported scroll positions per tab in sessionStorage", () => {
    mocks.settingsTab = "apps"
    render(() => <SettingsSurfaceContent showDesktopSidebar={false} />)

    const rootGuardCall = mocks.installScrollResetGuard.mock.calls.find(
      ([element]) =>
        (element as HTMLElement).classList.contains("settings-surface-scroll")
    ) as unknown as [HTMLElement, { onMemoryChange?: (top: number) => void }]
    expect(rootGuardCall[1]?.onMemoryChange).toBeTypeOf("function")

    rootGuardCall[1].onMemoryChange!(512)
    // Writes are throttled; pagehide flushes them synchronously.
    window.dispatchEvent(new Event("pagehide"))

    expect(sessionStorage.getItem("settings:scrollTop:apps")).toBe("512")
  })

  it("guards nested scroll regions rendered by the active settings tab", () => {
    mocks.settingsTab = "apps"
    render(() => <SettingsSurfaceContent showDesktopSidebar={false} />)

    const guardedElements = mocks.installScrollResetGuard.mock.calls.map(
      ([element]) => element as HTMLElement
    )

    expect(
      guardedElements.some((element) =>
        element.classList.contains("settings-surface-scroll")
      )
    ).toBe(true)
    expect(
      guardedElements.some((element) =>
        element.hasAttribute("data-scroll-reset-guard")
      )
    ).toBe(true)
  })

  it("persists a keyed nested scroll region for the active tab", () => {
    mocks.settingsTab = "apps"
    render(() => <SettingsSurfaceContent showDesktopSidebar={false} />)

    const nestedGuardCall = mocks.installScrollResetGuard.mock.calls.find(
      ([element]) =>
        (element as HTMLElement).dataset.scrollResetKey === "apps-list"
    ) as unknown as [HTMLElement, { onMemoryChange?: (top: number) => void }]
    expect(nestedGuardCall[1]?.onMemoryChange).toBeTypeOf("function")

    nestedGuardCall[1].onMemoryChange!(512)
    window.dispatchEvent(new Event("pagehide"))

    expect(
      sessionStorage.getItem("settings:nestedScrollTop:apps:apps-list")
    ).toBe("512")
  })

  it("renders the Approvals standing-grants tab when activeTab is approvals", () => {
    render(() => (
      <SettingsSurfaceContent
        activeTab={() => "approvals"}
        showDesktopSidebar={false}
      />
    ))

    expect(screen.getByText("Approvals settings content")).toBeInTheDocument()
    expect(screen.queryByText("This page is not available.")).toBeNull()
  })
})

describe("Studio settings navigation", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    sessionStorage.clear()
    mocks.settingsTab = "general"
    mocks.isDesktop = true
    mocks.appsPending = undefined
    mocks.featureFlags = {}
  })

  it("keeps every former Customize page reachable from the Settings sidebar panel and its page tab strip", async () => {
    const [activeTab, setActiveTab] =
      createSignal<SettingsSurfaceTab>("ditto-mcp")
    const { container } = render(() => (
      <>
        {/* The desktop context panel's Settings navigation (StudioSidebar). */}
        <StudioSettingsNav
          activeTab={activeTab()}
          items={visibleSettingsTabItems(() => true)}
          onSelect={setActiveTab}
        />
        <main>
          <SettingsSurfaceContent
            studioNavigation
            showDesktopSidebar={false}
            activeTab={activeTab}
            onTabChange={setActiveTab}
          />
        </main>
      </>
    ))
    const main = container.querySelector("main")!
    // The page carries only its own tab strip, never the retired Customize one.
    const strip = within(main).getByRole("tablist", {
      name: "Connectors",
    })
    expect(within(main).getAllByRole("tablist")).toEqual([strip])
    expect(
      within(strip)
        .getAllByRole("tab")
        .map((tab) => tab.textContent)
    ).toEqual(["Connectors", "Use Ditto in other apps", "Custom tools (MCP)"])
    expect(
      within(strip).getByRole("tab", { name: "Use Ditto in other apps" })
    ).toHaveAttribute("aria-selected", "true")
    // The page names itself above its strip.
    expect(within(main).getByRole("heading", { level: 1 })).toHaveTextContent(
      "Connectors"
    )
    expect(
      screen.queryByRole("tablist", { name: "Agents & AI sections" })
    ).toBeNull()
    expect(screen.queryByText("Customize")).toBeNull()
    const navigation = screen.getByRole("tablist", {
      name: "Settings sections",
    })
    expect(screen.getAllByRole("tablist")).toEqual([navigation, strip])
    expect(navigation).toHaveAttribute("aria-orientation", "vertical")
    for (const label of [
      "Workflows",
      "Spaces & sharing",
      "Instructions & style",
      "Models",
      "Connectors",
    ]) {
      expect(
        within(navigation).getByRole("tab", { name: label })
      ).toBeInTheDocument()
    }
    expect(
      within(navigation).getByRole("tab", { name: "Connectors" })
    ).toHaveAttribute("aria-selected", "true")
    // One list: the account pages sit beside the former Customize ones.
    expect(
      within(navigation).getByRole("tab", { name: "Account" })
    ).toBeInTheDocument()
    // Agents is a quiet tab: it opens from Use Ditto in other apps, keeps
    // Connectors current in the rail and that tab current in the strip.
    await press(screen.getByRole("button", { name: "Manage agents" }))
    expect(activeTab()).toBe("agents")
    expect(
      within(navigation).getByRole("tab", { name: "Connectors" })
    ).toHaveAttribute("aria-selected", "true")
    expect(within(main).getByRole("heading", { level: 1 })).toHaveTextContent(
      "Connectors"
    )
    expect(
      within(strip).getByRole("tab", { name: "Use Ditto in other apps" })
    ).toHaveAttribute("aria-selected", "true")
    expect(screen.getByText("Agents settings content")).toBeInTheDocument()
    // A grouped tab is reached through the strip; the rail stays on its page.
    await press(within(strip).getByRole("tab", { name: "Custom tools (MCP)" }))
    expect(activeTab()).toBe("mcp")
    expect(
      within(navigation).getByRole("tab", { name: "Connectors" })
    ).toHaveAttribute("aria-selected", "true")
    // Every tab of a page shows the same page heading.
    expect(within(main).getByRole("heading", { level: 1 })).toHaveTextContent(
      "Connectors"
    )
    await press(within(navigation).getByRole("tab", { name: "Workflows" }))
    expect(activeTab()).toBe("workflows")
    expect(
      within(navigation).getByRole("tab", { name: "Workflows" })
    ).toHaveAttribute("aria-selected", "true")
    // A single-tab page has its heading but no strip.
    expect(within(main).queryByRole("tablist")).toBeNull()
    expect(within(main).getByRole("heading", { level: 1 })).toHaveTextContent(
      "Workflows"
    )
    // The page's content is labelled by the panel's tab.
    expect(within(main).getByRole("tabpanel")).toHaveAttribute(
      "aria-labelledby",
      "studio-settings-tab-workflows"
    )
    await fireEvent.keyDown(navigation, { key: "Home" })
    expect(activeTab()).toBe("preferences")
    await waitFor(() =>
      expect(
        within(navigation).getByRole("tab", { name: "General" })
      ).toHaveFocus()
    )
  })

  it("lists Ditto and connector configuration in the grouped Settings rail (DITTO-2472)", () => {
    render(() => (
      <>
        <StudioSettingsNav
          activeTab="general"
          items={visibleSettingsTabItems(() => true)}
          onSelect={vi.fn()}
        />
        <SettingsSurfaceContent studioNavigation showDesktopSidebar={false} />
      </>
    ))
    const navigation = screen.getByRole("tablist", {
      name: "Settings sections",
    })
    expect(navigation).toHaveAttribute("aria-orientation", "vertical")
    for (const name of [
      "Account",
      "Privacy & security",
      "Developer",
      "Data controls",
      "Billing",
      "Models",
      "On this computer",
      "Workflows",
      "Connectors",
    ])
      expect(within(navigation).getByRole("tab", { name })).toBeInTheDocument()
    // Pages, not tabs: these are reached through their page's tab strip.
    for (const name of [
      "Profile",
      "Admin consoles",
      "Agents",
      "Plans & usage",
      "Companies",
      "Model routing",
    ])
      expect(within(navigation).queryByRole("tab", { name })).toBeNull()
    expect(within(navigation).getAllByRole("tab")).toHaveLength(15)
  })

  // Where your data and credentials live is Privacy & security, under
  // Personal, not the Ditto section (DITTO-2126, DITTO-2597).
  it("lists Encryption, Secrets and Private storage on Settings › Personal › Privacy & security", () => {
    const { container } = render(() => (
      <StudioSettingsNav
        activeTab="general"
        items={visibleSettingsTabItems(() => true)}
        onSelect={vi.fn()}
      />
    ))
    const group = [
      ...container.querySelectorAll(".studio-settings-nav-group"),
    ].find(
      (node) =>
        node.querySelector(".studio-settings-nav-label")?.textContent === "More"
    ) as HTMLElement
    expect(group).toBeTruthy()
    expect(
      within(group)
        .getAllByRole("tab")
        .map((tab) => tab.textContent)
    ).toEqual(["Developer", "Help & feedback"])
    const items = visibleSettingsTabItems(() => true)
    expect(
      items.find((item) => item.label === "Privacy & security")
    ).toMatchObject({
      section: "Personal",
      tabs: ["security", "approvals", "security-keys", "secrets", "storage"],
    })
    expect(items.find((item) => item.label === "Developer")?.tabs).toEqual([
      "consoles",
      "dev",
    ])
    const configuration = items
      .filter((item) => item.section === "Ditto")
      .flatMap((item) => item.tabs ?? [])
    expect(configuration).not.toContain("secrets")
    expect(configuration).not.toContain("storage")
  })

  it("moves through the grouped Settings rail in visible order", async () => {
    const [activeTab, setActiveTab] =
      createSignal<SettingsSurfaceTab>("general")
    render(() => (
      <StudioSettingsNav
        activeTab={activeTab()}
        items={visibleSettingsTabItems(() => true)}
        onSelect={setActiveTab}
      />
    ))
    const navigation = screen.getByRole("tablist", {
      name: "Settings sections",
    })
    const tabsByName = new Map(
      within(navigation)
        .getAllByRole("tab")
        .map((item) => [item.textContent?.trim() ?? "", item])
    )
    const tab = (name: string) => {
      const match = tabsByName.get(name)
      expect(match, `expected tab "${name}"`).toBeDefined()
      return match!
    }
    const account = tab("Account")
    account.focus()
    await fireEvent.keyDown(account, { key: "ArrowDown" })
    expect(activeTab()).toBe("usage")
    await waitFor(() => expect(tab("Billing")).toHaveFocus())
    // From a later tab of Billing, ArrowDown still leaves Billing.
    setActiveTab("receipts")
    flush()
    await fireEvent.keyDown(navigation, { key: "ArrowDown" })
    expect(activeTab()).toBe("passport")
    await waitFor(() => expect(tab("Data controls")).toHaveFocus())
    await fireEvent.keyDown(navigation, { key: "ArrowDown" })
    expect(activeTab()).toBe("security")
    await waitFor(() => expect(tab("Privacy & security")).toHaveFocus())
    // Personal ends with Privacy & security; the Assistant pages follow.
    await fireEvent.keyDown(navigation, { key: "ArrowDown" })
    expect(activeTab()).toBe("instructions")
    await waitFor(() => expect(tab("Instructions & style")).toHaveFocus())
    await fireEvent.keyDown(navigation, { key: "ArrowDown" })
    expect(activeTab()).toBe("skills")
    await waitFor(() => expect(tab("Skills")).toHaveFocus())
    await fireEvent.keyDown(navigation, { key: "ArrowDown" })
    expect(activeTab()).toBe("models")
    await waitFor(() => expect(tab("Models")).toHaveFocus())
    // Models → Skills → Instructions → Privacy & security → Data controls →
    // Billing → Account.
    for (let i = 0; i < 6; i++)
      await fireEvent.keyDown(navigation, { key: "ArrowUp" })
    expect(activeTab()).toBe("general")
    await fireEvent.keyDown(navigation, { key: "ArrowUp" })
    expect(activeTab()).toBe("preferences")
    await waitFor(() => expect(tab("General")).toHaveFocus())
  })

  it("preserves the panel navigation and the main element while a cold section suspends", async () => {
    let resolve!: (value: string) => void
    mocks.appsPending = new Promise((done) => {
      resolve = done
    })
    const [activeTab, setActiveTab] = createSignal<SettingsSurfaceTab>("mcp")
    const { container } = render(() => (
      <Loading fallback={<div>Outer loading</div>}>
        {/* Desktop section navigation lives in the sidebar's context panel,
            outside #main-content. */}
        <StudioSettingsNav
          activeTab={activeTab()}
          items={visibleSettingsTabItems(() => true)}
          onSelect={setActiveTab}
        />
        <main id="main-content">
          <SettingsSurfaceContent
            studioNavigation
            showDesktopSidebar={false}
            activeTab={activeTab}
            onTabChange={setActiveTab}
          />
        </main>
      </Loading>
    ))
    const main = container.querySelector("#main-content")!
    // The only tablist in the page is the Connectors page's own tab strip.
    const strip = within(main as HTMLElement).getByRole("tablist", {
      name: "Connectors",
    })
    expect(within(main as HTMLElement).getAllByRole("tablist")).toEqual([strip])
    const navigation = screen.getByRole("tablist", {
      name: "Settings sections",
    })
    const trigger = within(navigation).getByRole("tab", {
      name: "Connectors",
    })
    // mcp sits on the Connectors page, so its entry is already selected.
    expect(trigger).toHaveAttribute("aria-selected", "true")
    trigger.focus()
    await press(trigger)
    expect(activeTab()).toBe("apps")
    expect(
      await screen.findByRole("status", { name: "Loading settings" })
    ).toBeVisible()
    expect(screen.queryByText("Outer loading")).toBeNull()
    expect(main.isConnected).toBe(true)
    expect(navigation.isConnected).toBe(true)
    expect(strip.isConnected).toBe(true)
    expect(trigger).toHaveFocus()
    resolve("ready")
    await waitFor(() =>
      expect(screen.getByText(/Apps settings content/)).toBeVisible()
    )
    expect(container.querySelector("#main-content")).toBe(main)
    expect(screen.getByRole("tablist", { name: "Settings sections" })).toBe(
      navigation
    )
    expect(trigger).toHaveFocus()
  })
})

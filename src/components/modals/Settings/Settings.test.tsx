/// <reference lib="dom" />
import { fireEvent, render, screen, within } from "@solidjs/testing-library"
import type { JSX } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { SettingsSurfaceContent } from "./Settings"

const mocks = vi.hoisted(() => ({
  closeSettingsModal: vi.fn(),
  showConfirmationDialog: vi.fn(),
  signOut: vi.fn(),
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
}))

vi.mock("@/lib/platform", () => ({
  isNativePlatform: () => mocks.isNative,
}))

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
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
    MemoryStick: Icon,
    Network: Icon,
    Palette: Icon,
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

vi.mock("@/api/userContent", () => ({
  deleteUserAccount: vi.fn(),
}))

vi.mock("@solidjs/router", () => ({
  useNavigate: () => mocks.navigate,
}))

vi.mock("@/components/modals/Settings/AgentIntegrationsTabContent", () => ({
  default: () => <div>Agents settings content</div>,
}))

vi.mock("@/components/modals/Settings/AboutTabContent", () => ({
  default: () => <div>About settings content</div>,
}))

vi.mock("@/components/modals/Settings/ArchivedTabContent", () => ({
  default: () => <div>Archived settings content</div>,
}))

vi.mock("@/components/modals/Settings/AppsTabContent", () => ({
  default: () => (
    <div>
      Apps settings content
      <div data-scroll-reset-guard>Nested apps list</div>
    </div>
  ),
}))

vi.mock("@/components/modals/Settings/DevTabContent", () => ({
  default: () => <div>Dev settings content</div>,
}))

vi.mock("@/components/modals/Settings/ImportTabContent", () => ({
  default: () => <div>Import settings content</div>,
}))

vi.mock("@/components/modals/Settings/MCPKeysTabContent", () => ({
  default: () => <div>MCP keys settings content</div>,
}))

vi.mock("@/components/modals/Settings/MCPServersTabContent", () => ({
  default: () => <div>MCP servers settings content</div>,
}))

vi.mock("@/components/modals/Settings/MemoryControlsModal", () => ({
  default: () => <div>Memory settings content</div>,
}))

vi.mock("@/components/modals/Settings/PassportTabContent", () => ({
  default: () => <div>Passport settings content</div>,
}))

vi.mock("@/components/modals/Settings/PreferencesTabContent", () => ({
  default: () => <div>Preferences settings content</div>,
}))

vi.mock("@/components/modals/Settings/KeyboardShortcutsTabContent", () => ({
  default: () => <div>Keyboard shortcuts settings content</div>,
}))

vi.mock("@/components/modals/Settings/UsageTabContent", () => ({
  default: () => <div>Usage settings content</div>,
}))

vi.mock("@/components/modals/Settings/StorageTabContent", () => ({
  default: () => <div>Storage settings content</div>,
}))

vi.mock("@/components/modals/Settings/AccountTabContent", () => ({
  default: () => <div>Account settings content</div>,
}))

vi.mock("@/components/modals/Settings/VoiceSettingsContent", () => ({
  default: () => <div>Voice settings content</div>,
}))

vi.mock("@/components/model-preferences/ModelPreferencesModal", () => ({
  default: () => <div>Models settings content</div>,
}))

vi.mock("@/components/ui/buttons/ModalButton", () => ({
  ModalButton: (props: { children: JSX.Element }) => (
    <button>{props.children}</button>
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
// rollout-gated tabs (graphs/apps/developer/companies) stay visible in tests.
vi.mock("@/hooks/useFeatures", () => ({
  useFeatures: () => ({
    isLoading: false,
    isPending: false,
    data: {
      features: {
        companies: true,
        dedicated_graphs: true,
        apps: true,
        graph_sharing: true,
        company_group_chat: true,
      },
    },
  }),
  useFeature: () => () => true,
}))

vi.mock("@/components/modals/Settings/AdminTabContent", () => ({
  default: () => <div>Admin settings content</div>,
}))

vi.mock("@/components/modals/Settings/KnowledgeGraphsTabContent", () => ({
  default: () => <div>Groups settings content</div>,
}))

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({
    showConfirmationDialog: mocks.showConfirmationDialog,
  }),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  settingsSurfaceTab: () => mocks.settingsTab,
  setSettingsSurfaceTab: mocks.setSettingsSurfaceTab,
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

describe("SettingsSurfaceContent", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    sessionStorage.clear()
    mocks.settingsTab = "general"
    mocks.isNative = false
    // jsdom does not implement scrollIntoView (the mobile strip calls it to
    // keep the active tab visible).
    HTMLElement.prototype.scrollIntoView = vi.fn()
  })

  it("renders the mobile tab strip with the settings tabs", () => {
    render(() => <SettingsSurfaceContent showDesktopSidebar={false} />)

    expect(screen.getByText("Account settings content")).toBeInTheDocument()

    const tablist = screen.getByRole("tablist", { name: "Settings sections" })
    const accountTab = within(tablist).getByRole("tab", { name: "Account" })
    expect(accountTab).toHaveAttribute("aria-selected", "true")
    expect(accountTab).toHaveAttribute(
      "aria-controls",
      "settings-surface-panel"
    )
    expect(
      within(tablist).getByRole("tab", { name: "Models" })
    ).toHaveAttribute("aria-selected", "false")
    // Danger Zone keeps its destructive treatment in the strip.
    expect(
      within(tablist).getByRole("tab", { name: "Danger Zone" })
    ).toHaveClass("text-destructive")
  })

  it("switches tabs when a mobile strip tab is tapped", () => {
    render(() => <SettingsSurfaceContent showDesktopSidebar={false} />)

    const tablist = screen.getByRole("tablist", { name: "Settings sections" })
    fireEvent.click(within(tablist).getByRole("tab", { name: "Models" }))

    expect(mocks.setSettingsSurfaceTab).toHaveBeenCalledWith("models")
    expect(mocks.track).toHaveBeenCalledWith("settings", {
      action: "navigate",
      context: "models",
    })
  })

  it("supports arrow-key navigation in the mobile tab strip", () => {
    render(() => <SettingsSurfaceContent showDesktopSidebar={false} />)

    const tablist = screen.getByRole("tablist", { name: "Settings sections" })
    fireEvent.keyDown(tablist, { key: "ArrowRight" })

    expect(mocks.setSettingsSurfaceTab).toHaveBeenCalledWith("preferences")
  })

  it("renders the Archived tab content when the archived tab is active", () => {
    mocks.settingsTab = "archived"
    render(() => <SettingsSurfaceContent showDesktopSidebar={false} />)

    expect(screen.getByText("Archived settings content")).toBeInTheDocument()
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

  // The user-facing Apps tab must render Apps content (not silently fall through
  // to Account when its <Match> is missing).
  it("renders the Apps tab content when the apps tab is active", () => {
    mocks.settingsTab = "apps"
    render(() => <SettingsSurfaceContent showDesktopSidebar={false} />)

    expect(screen.getByText("Apps settings content")).toBeInTheDocument()
    expect(screen.queryByText("Account settings content")).toBeNull()
  })

  // The Developer tab (renamed from Admin) must render its content — guards the
  // easy-to-forget <Match when={... === "developer"}> wiring.
  it("renders the Developer tab content when the developer tab is active", () => {
    mocks.settingsTab = "developer"
    render(() => <SettingsSurfaceContent showDesktopSidebar={false} />)

    expect(screen.getByText("Admin settings content")).toBeInTheDocument()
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
    expect(screen.getByText("Account settings content")).toBeInTheDocument()
  })

  it("exposes desktop settings navigation as a keyboardable tablist", () => {
    render(() => <SettingsSurfaceContent />)

    // Two tablists render (desktop sidebar + CSS-hidden mobile strip); the
    // desktop sidebar comes first in the DOM.
    const [tablist] = screen.getAllByRole("tablist", {
      name: "Settings sections",
    })
    const accountTab = within(tablist).getByRole("tab", { name: "Account" })
    const preferencesTab = within(tablist).getByRole("tab", {
      name: "Interface",
    })

    expect(accountTab).toHaveAttribute("aria-selected", "true")
    expect(accountTab).toHaveAttribute(
      "aria-controls",
      "settings-surface-panel"
    )
    expect(screen.getByRole("tabpanel")).toHaveAttribute(
      "aria-labelledby",
      "settings-tab-general"
    )

    fireEvent.keyDown(tablist, { key: "ArrowDown" })

    expect(mocks.setSettingsSurfaceTab).toHaveBeenCalledWith("preferences")
    expect(preferencesTab).toHaveAttribute("tabindex", "-1")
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
})

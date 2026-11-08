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
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { SettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { visibleSettingsTabItems } from "./settingsNav"
import StudioSettingsNav from "@/components/shell/StudioSettingsNav"
import { SettingsSurfaceContent } from "./Settings"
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
  isDesktop: false,
  appsPending: undefined as Promise<string> | undefined,
  featureFlags: {
    companies: true,
    dedicated_graphs: true,
    apps: true,
    chat_connectors: true,
    notifications: true,
  } as Record<string, boolean>,
  accountConstructed: vi.fn(),
  mcpKeysConstructed: vi.fn(),
  mcpServersConstructed: vi.fn(),
}))

vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => () => mocks.isDesktop,
}))

vi.mock("@/lib/platform", () => ({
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

vi.mock("@/api/userContent", () => ({
  deleteUserAccount: vi.fn(),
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

vi.mock("@/components/modals/Settings/SecretsTabContent", () => ({
  default: () => <div>Secrets settings content</div>,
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

vi.mock("@/components/modals/Settings/StorageTabContent", () => ({
  default: () => <div>Storage settings content</div>,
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
  useFeature: () => () => true,
}))

vi.mock("@/components/modals/Settings/ConsolesTabContent", () => ({
  default: () => <div>Consoles settings content</div>,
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

describe("SettingsSurfaceContent", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    sessionStorage.clear()
    mocks.settingsTab = "general"
    mocks.isNative = false
    mocks.isDesktop = false
    mocks.appsPending = undefined
    mocks.featureFlags = {
      companies: true,
      dedicated_graphs: true,
      apps: true,
      chat_connectors: true,
      notifications: true,
    }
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
    expect(selector).toHaveTextContent("Profile")
    for (const [value, label, content] of [
      ["consoles", "Admin & developer", "Consoles settings content"],
      ["preferences", "Appearance", "Preferences settings content"],
      ["usage", "Plans & usage", "Usage settings content"],
    ]) {
      await press(selector)
      await press(await screen.findByRole("menuitemradio", { name: label }))
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
      expect(activeTab()).toBe(value)
      expect(await screen.findByText(content, { exact: false })).toBeVisible()
      expect(screen.getByRole("button", { name: "Settings section" })).toBe(
        selector
      )
    }
    expect(mocks.setSettingsSurfaceTab).not.toHaveBeenCalled()
  })

  it("hides gated former Customize pages from the mobile picker when their flags are off", async () => {
    mocks.featureFlags = {}
    render(() => <SettingsSurfaceContent showDesktopSidebar={false} />)
    await press(screen.getByRole("button", { name: "Settings section" }))
    const selector = within(await screen.findByRole("menu"))
    expect(
      selector.queryByRole("menuitemradio", { name: "Connectors" })
    ).toBeNull()
    // Ungated former Customize pages are listed beside Profile.
    expect(
      selector.getByRole("menuitemradio", { name: "Models" })
    ).toBeInTheDocument()
    expect(
      selector.getByRole("menuitemradio", { name: "Profile" })
    ).toBeInTheDocument()
  })

  it("uses existing feature gates for mobile section options", async () => {
    mocks.featureFlags = { chat_connectors: true }
    render(() => <SettingsSurfaceContent showDesktopSidebar={false} />)
    await press(screen.getByRole("button", { name: "Settings section" }))
    const selector = within(await screen.findByRole("menu"))
    // Connectors is a Settings page now (DITTO-2472) and keeps its gate:
    // connector-only users see it.
    expect(
      selector.getByRole("menuitemradio", { name: "Connectors" })
    ).toBeInTheDocument()
    // The consoles page keeps the gates of the pages it replaced.
    expect(
      selector.queryByRole("menuitemradio", { name: "Admin & developer" })
    ).toBeNull()
    expect(
      selector.queryByRole("menuitemradio", { name: "Notifications" })
    ).toBeNull()
  })

  it("keeps the mobile selector focused and mounted while a cold section loads", async () => {
    let resolve!: (value: string) => void
    mocks.appsPending = new Promise((done) => {
      resolve = done
    })
    const [activeTab, setActiveTab] = createSignal<SettingsSurfaceTab>("mcp")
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

  it("shows Apps for connector-only users and keeps unrelated tabs gated", () => {
    mocks.featureFlags = { chat_connectors: true }

    mocks.settingsTab = "apps"
    render(() => <SettingsSurfaceContent />)

    expect(screen.getByRole("tab", { name: "Connectors" })).toBeInTheDocument()
    expect(
      screen.queryByRole("tab", { name: "Notifications" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("tab", { name: "App development" })
    ).not.toBeInTheDocument()
  })

  it("can render an overlay-owned tab without changing the main settings state", () => {
    render(() => (
      <SettingsSurfaceContent
        activeTab={() => "storage"}
        showDesktopSidebar={false}
      />
    ))

    expect(screen.getByText("Storage settings content")).toBeInTheDocument()
    expect(screen.queryByRole("tabpanel")).toBeNull()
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

  // DITTO-2129: Privacy names the tab it opens the same way the nav does.
  it("links Privacy to Spaces & sharing under the nav's name", async () => {
    mocks.settingsTab = "danger"
    render(() => <SettingsSurfaceContent showDesktopSidebar={false} />)

    expect(
      screen.getByText("Spaces & sharing", { selector: ".settings-row-title" })
    ).toBeInTheDocument()
    await fireEvent.click(
      screen.getByRole("button", { name: "Manage sharing" })
    )

    expect(mocks.setSettingsSurfaceTab).toHaveBeenCalledWith("groups")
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
    const accountTab = screen.getByRole("tab", { name: "Profile" })
    const preferencesTab = screen.getByRole("tab", {
      name: "Appearance",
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
    flush()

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
})

describe("Studio settings navigation", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    sessionStorage.clear()
    mocks.settingsTab = "general"
    mocks.isDesktop = true
    mocks.appsPending = undefined
    mocks.featureFlags = {
      companies: true,
      dedicated_graphs: true,
      apps: true,
      chat_connectors: true,
      notifications: true,
    }
  })

  it("keeps every former Customize page reachable from the Settings sidebar panel, not an in-page tab strip", async () => {
    const [activeTab, setActiveTab] = createSignal<SettingsSurfaceTab>("agents")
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
    // The page itself carries no section tab strip on desktop.
    expect(within(main).queryByRole("tablist")).toBeNull()
    expect(
      screen.queryByRole("tablist", { name: "Agents & AI sections" })
    ).toBeNull()
    expect(screen.queryByText("Customize")).toBeNull()
    const navigation = screen.getByRole("tablist", {
      name: "Settings sections",
    })
    expect(screen.getAllByRole("tablist")).toEqual([navigation])
    expect(navigation).toHaveAttribute("aria-orientation", "vertical")
    for (const label of [
      "Agent integrations",
      "Spaces & sharing",
      "Workflows",
      "Models",
      "Connectors",
    ]) {
      expect(
        within(navigation).getByRole("tab", { name: label })
      ).toBeInTheDocument()
    }
    // One list: the account pages sit beside the former Customize ones.
    expect(
      within(navigation).getByRole("tab", { name: "Profile" })
    ).toBeInTheDocument()
    await press(within(navigation).getByRole("tab", { name: "Models" }))
    expect(activeTab()).toBe("models")
    expect(
      within(navigation).getByRole("tab", { name: "Models" })
    ).toHaveAttribute("aria-selected", "true")
    // The page's content is labelled by the panel's tab.
    expect(within(main).getByRole("tabpanel")).toHaveAttribute(
      "aria-labelledby",
      "studio-settings-tab-models"
    )
    await fireEvent.keyDown(navigation, { key: "Home" })
    expect(activeTab()).toBe("general")
    await waitFor(() =>
      expect(
        within(navigation).getByRole("tab", { name: "Profile" })
      ).toHaveFocus()
    )
  })

  it("lists Ditto and Connections configuration in the grouped Settings rail (DITTO-2472)", () => {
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
    expect(
      within(navigation).getByRole("tab", { name: "Profile" })
    ).toBeInTheDocument()
    expect(
      within(navigation).getByRole("tab", { name: "Admin & developer" })
    ).toBeInTheDocument()
    expect(
      within(navigation).getByRole("tab", { name: "Plans & usage" })
    ).toBeInTheDocument()
    expect(
      within(navigation).queryByRole("tab", { name: "Companies" })
    ).toBeNull()
    expect(
      within(navigation).queryByRole("tab", { name: "Model routing" })
    ).toBeNull()
    expect(
      within(navigation).getByRole("tab", { name: "Models" })
    ).toBeInTheDocument()
    expect(
      within(navigation).getByRole("tab", { name: "Connectors" })
    ).toBeInTheDocument()
  })

  // DITTO-2126: where your data and credentials live is Settings → Data &
  // Privacy, not the Ditto or Connections sections.
  it("lists Secrets and Private storage under Settings › Data & Privacy", () => {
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
        node.querySelector(".studio-settings-nav-label")?.textContent ===
        "Data & Privacy"
    ) as HTMLElement
    expect(group).toBeTruthy()
    expect(
      within(group)
        .getAllByRole("tab")
        .map((tab) => tab.textContent)
    ).toEqual([
      "Import",
      "Export & backup",
      "Secrets",
      "Private storage",
      "Privacy & account",
    ])
    const configuration = visibleSettingsTabItems(() => true)
      .filter(
        (item) => item.section === "Ditto" || item.section === "Connections"
      )
      .map((item) => item.id)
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
    const profile = within(navigation).getByRole("tab", { name: "Profile" })
    profile.focus()
    await fireEvent.keyDown(profile, { key: "ArrowDown" })
    expect(activeTab()).toBe("usage")
    await waitFor(() =>
      expect(
        within(navigation).getByRole("tab", { name: "Plans & usage" })
      ).toHaveFocus()
    )
    await fireEvent.keyDown(navigation, { key: "ArrowDown" })
    expect(activeTab()).toBe("receipts")
    await waitFor(() =>
      expect(
        within(navigation).getByRole("tab", { name: "Receipts" })
      ).toHaveFocus()
    )
    await fireEvent.keyDown(navigation, { key: "ArrowDown" })
    expect(activeTab()).toBe("referrals")
    await waitFor(() =>
      expect(
        within(navigation).getByRole("tab", { name: "Referrals" })
      ).toHaveFocus()
    )
    await fireEvent.keyDown(navigation, { key: "ArrowDown" })
    expect(activeTab()).toBe("preferences")
    await waitFor(() =>
      expect(
        within(navigation).getByRole("tab", {
          name: "Appearance",
        })
      ).toHaveFocus()
    )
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
    expect(within(main as HTMLElement).queryByRole("tablist")).toBeNull()
    const navigation = screen.getByRole("tablist", {
      name: "Settings sections",
    })
    const trigger = within(navigation).getByRole("tab", {
      name: "Connectors",
    })
    trigger.focus()
    await press(trigger)
    expect(
      await screen.findByRole("status", { name: "Loading settings" })
    ).toBeVisible()
    expect(screen.queryByText("Outer loading")).toBeNull()
    expect(main.isConnected).toBe(true)
    expect(navigation.isConnected).toBe(true)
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

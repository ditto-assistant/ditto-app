/// <reference lib="dom" />
import { render, screen } from "@solidjs/testing-library"
import type { JSX } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { SettingsInlineTabContent, SettingsSurfaceContent } from "./Settings"

const mocks = vi.hoisted(() => ({
  closeSettingsModal: vi.fn(),
  showConfirmationDialog: vi.fn(),
  signOut: vi.fn(),
  gate: vi.fn(),
  track: vi.fn(),
  settingsTab: "general",
  setSettingsSurfaceTab: vi.fn((tab: string) => {
    mocks.settingsTab = tab
  }),
}))

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    Bot: Icon,
    Archive: Icon,
    Building2: Icon,
    CalendarClock: Icon,
    ChefHat: Icon,
    Code2: Icon,
    FlaskConical: Icon,
    Handshake: Icon,
    HardDrive: Icon,
    Import: Icon,
    Info: Icon,
    KeyRound: Icon,
    LayoutGrid: Icon,
    Lock: Icon,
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

vi.mock("@solidjs/router", () => ({
  useNavigate: () => vi.fn(),
}))

vi.mock("@/api/userContent", () => ({
  deleteUserAccount: vi.fn(),
}))

vi.mock("@/components/modals/Settings/AgentIntegrationsTabContent", () => ({
  default: () => <div>Agents settings content</div>,
}))

vi.mock("@/components/modals/Settings/AppsTabContent", () => ({
  default: () => <div>Apps settings content</div>,
  AppsInlineContent: (props: { target?: string }) => (
    <div>Apps inline {props.target}</div>
  ),
}))

vi.mock("@/components/automations/AutomationsSurface", () => ({
  default: () => <div>Automations settings content</div>,
}))

vi.mock("@/components/recipes/RecipesSurface", () => ({
  default: () => <div>Recipes settings content</div>,
}))

vi.mock("@/components/automations/CodeModeDocsSurface", () => ({
  CodeModeDocsSurface: () => <div>Code mode settings content</div>,
}))

vi.mock("@/components/modals/Settings/ArchivedTabContent", () => ({
  default: () => <div>Archived settings content</div>,
}))

vi.mock("@/components/modals/Settings/DevTabContent", () => ({
  default: () => <div>Dev settings content</div>,
}))

vi.mock("@/components/modals/Settings/DittoCodeTabContent", () => ({
  default: () => <div>Ditto Code settings content</div>,
}))

vi.mock("@/components/modals/Settings/FriendsTabContent", () => ({
  default: () => <div>Friends settings content</div>,
}))

vi.mock("@/components/modals/Settings/KnowledgeGraphsTabContent", () => ({
  default: () => <div>Graphs settings content</div>,
}))

vi.mock("@/components/modals/Settings/AdminReviewTabContent", () => ({
  default: () => <div>Admin review settings content</div>,
  isOmniauraEmail: () => false,
}))

vi.mock("@/components/modals/Settings/AdminTabContent", () => ({
  default: () => <div>Developer settings content</div>,
}))

vi.mock("@/components/modals/Settings/CompaniesTabContent", () => ({
  default: () => <div>Companies settings content</div>,
}))

vi.mock("@/components/modals/Settings/ImportTabContent", () => ({
  default: () => <div>Import settings content</div>,
}))

vi.mock("@/components/modals/Settings/PassportTabContent", () => ({
  default: () => <div>Passport settings content</div>,
}))

vi.mock("@/components/modals/Settings/StorageTabContent", () => ({
  default: () => <div>Storage settings content</div>,
}))

vi.mock("@/components/modals/Settings/MCPKeysTabContent", () => ({
  default: (props: { target?: string; autoOpenCreate?: boolean }) => (
    <div>
      MCP keys settings content {props.target}
      {props.autoOpenCreate ? " create" : ""}
    </div>
  ),
}))

vi.mock("@/components/modals/Settings/MCPServersTabContent", () => ({
  default: (props: { autoOpenCreate?: boolean }) => (
    <div>
      MCP servers settings content {props.autoOpenCreate ? "create" : ""}
    </div>
  ),
}))

vi.mock("@/components/modals/Settings/MemoryControlsModal", () => ({
  default: () => <div>Memory settings content</div>,
}))

vi.mock("@/components/modals/Settings/AboutTabContent", () => ({
  default: () => <div>About settings content</div>,
}))

vi.mock("@/components/modals/Settings/PreferencesTabContent", () => ({
  default: () => <div>Preferences settings content</div>,
  PreferencesInlineContent: (props: { target?: string }) => (
    <div>Preferences inline {props.target}</div>
  ),
}))

vi.mock("@/components/modals/Settings/UsageTabContent", () => ({
  default: () => <div>Usage settings content</div>,
  UsageInlineContent: (props: { target?: string }) => (
    <div>Usage inline {props.target}</div>
  ),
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
  useAuth: () => ({
    signOut: mocks.signOut,
    user: () => ({
      uid: "test-user",
      email: "test@example.com",
      emailVerified: true,
    }),
  }),
}))

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({
    showConfirmationDialog: mocks.showConfirmationDialog,
  }),
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeatures: () => ({
    isLoading: false,
    isPending: false,
    data: {
      features: {
        apps: true,
        companies: true,
        dedicated_graphs: true,
      },
    },
  }),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  settingsSurfaceTab: () => mocks.settingsTab,
  setSettingsSurfaceTab: mocks.setSettingsSurfaceTab,
}))

vi.mock("@/lib/analytics", () => ({
  track: mocks.track,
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
    mocks.settingsTab = "general"
  })

  it("uses the external sidebar menu when the desktop sidebar is hidden", () => {
    render(() => <SettingsSurfaceContent showDesktopSidebar={false} />)

    expect(screen.getByText("Account settings content")).toBeInTheDocument()
    expect(screen.queryByRole("tab", { name: "Account" })).toBeNull()
    expect(screen.queryByRole("tab", { name: "Apps" })).toBeNull()
    expect(screen.queryByRole("tab", { name: "Agents" })).toBeNull()
    expect(screen.queryByRole("tab", { name: "Models" })).toBeNull()
  })

  it("routes inline preferences to the focused preferences renderer", () => {
    render(() => (
      <SettingsInlineTabContent
        tab="preferences"
        target="preferences.density"
      />
    ))

    expect(
      screen.getByText("Preferences inline preferences.density")
    ).toBeInTheDocument()
  })

  it("routes inline app targets without rendering the generic apps tab", () => {
    render(() => <SettingsInlineTabContent tab="apps" target="github" />)

    expect(screen.getByText("Apps inline github")).toBeInTheDocument()
    expect(screen.queryByText("Apps settings content")).toBeNull()
  })

  it("routes inline usage targets to API key or billing subcontent", () => {
    render(() => (
      <SettingsInlineTabContent tab="usage" target="api-keys.search" />
    ))

    expect(screen.getByText("Usage inline api-keys.search")).toBeInTheDocument()
    expect(screen.queryByText("Usage settings content")).toBeNull()
  })

  it("routes MCP client targets to setup instructions", () => {
    render(() => <SettingsInlineTabContent tab="mcp" target="codex-app" />)

    expect(
      screen.getByText("MCP keys settings content codex-app", {
        exact: false,
      })
    ).toBeInTheDocument()
    expect(screen.queryByText("MCP servers settings content")).toBeNull()
  })

  it("routes MCP server targets to the server manager", () => {
    render(() => (
      <SettingsInlineTabContent tab="mcp" target="mcp.servers.create" />
    ))

    expect(
      screen.getByText("MCP servers settings content create", { exact: false })
    ).toBeInTheDocument()
    expect(screen.queryByText("MCP keys settings content")).toBeNull()
  })
})

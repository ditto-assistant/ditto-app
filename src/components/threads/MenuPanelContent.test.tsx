/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import type { JSX } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { MenuPanelContent } from "./MenuPanelContent"

const mocks = vi.hoisted(() => ({
  mainSurface: "settings",
  onClose: vi.fn(),
  requestFiles: vi.fn(),
  requestNewChat: vi.fn(),
  requestSettings: vi.fn(),
  returnFromSettings: vi.fn(),
  setActiveThreadId: vi.fn(),
  setRightSidebarOpen: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
  settingsSurfaceTab: "general",
  streamingAssistant: false,
  track: vi.fn(),
}))

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    ArrowLeft: Icon,
    Briefcase: Icon,
    Brain: Icon,
    Code2: Icon,
    MessageSquare: Icon,
    PanelLeftClose: Icon,
    PanelLeftOpen: Icon,
    Moon: Icon,
    Network: Icon,
    Plus: Icon,
    Search: Icon,
    Settings: Icon,
    SquarePen: Icon,
    Sun: Icon,
    Terminal: Icon,
    X: Icon,
  }
})

vi.mock("@/components/QuickSearch", () => ({
  default: () => null,
}))

vi.mock("@/components/modals/Settings/settingsNav", () => ({
  settingsNavItems: () => [
    { id: "general", label: "Account", icon: <span /> },
    { id: "agents", label: "Agents", icon: <span /> },
  ],
}))

vi.mock("@/components/ui/button", () => ({
  Button: (props: {
    children: JSX.Element
    onClick?: () => void
    class?: string
    disabled?: boolean
    "aria-label"?: string
    title?: string
  }) => (
    <button
      type="button"
      onClick={props.onClick}
      class={props.class}
      disabled={props.disabled}
      aria-label={props["aria-label"]}
      title={props.title}
    >
      {props.children}
    </button>
  ),
}))

vi.mock("@/components/ui/tooltip", () => ({
  Tooltip: (props: { children: JSX.Element }) => <>{props.children}</>,
  TooltipContent: () => null,
  TooltipTrigger: (props: { children: JSX.Element }) => <>{props.children}</>,
}))

vi.mock("@/components/threads/ThreadSidebarContent", () => ({
  ThreadSidebarContent: () => <div>Threads</div>,
}))

vi.mock("@/components/theme-provider", () => ({
  useTheme: () => ({
    effectiveTheme: () => "light",
  }),
}))

vi.mock("@/hooks/useAgentJobs", () => ({
  useRunningJobCount: () => ({
    count: () => 0,
    hasAnyJobs: () => false,
    isLoading: () => false,
  }),
}))

vi.mock("@/hooks/useAgentArtifacts", () => ({
  useAgentArtifactCount: () => ({
    data: 0,
    isLoading: false,
  }),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({
      displayName: "Test User",
      photoURL: "",
    }),
  }),
}))

vi.mock("@/hooks/useArtifactViewer", () => ({
  setRightSidebarOpen: mocks.setRightSidebarOpen,
}))

vi.mock("@/hooks/useConversationHistory", () => ({
  useConversationHistory: () => ({
    streamingAssistant: () => mocks.streamingAssistant,
  }),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  mainSurface: () => mocks.mainSurface,
  requestFiles: mocks.requestFiles,
  requestNewChat: mocks.requestNewChat,
  requestSettings: mocks.requestSettings,
  returnFromSettings: mocks.returnFromSettings,
  setSettingsSurfaceTab: mocks.setSettingsSurfaceTab,
  settingsSurfaceTab: () => mocks.settingsSurfaceTab,
}))

vi.mock("@/hooks/useMemoryCount", () => ({
  useMemoryCount: () => ({
    data: 0,
    isLoading: false,
  }),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    sessions: () => [],
    setActiveThreadId: mocks.setActiveThreadId,
  }),
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({
    data: {
      firstName: "Test",
      lastName: "User",
      avatarURL: "",
    },
  }),
}))

vi.mock("@/lib/analytics", () => ({
  track: mocks.track,
}))

vi.mock("@/lib/platform", () => ({
  getPlatformInfo: () => ({ modKey: "Cmd" }),
}))

describe("MenuPanelContent settings navigation", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.mainSurface = "settings"
    mocks.settingsSurfaceTab = "general"
    mocks.streamingAssistant = false
  })

  it("keeps the mobile drawer open after opening settings", () => {
    mocks.mainSurface = "chat"
    render(() => <MenuPanelContent onClose={mocks.onClose} />)

    fireEvent.click(screen.getByRole("button", { name: "Settings" }))

    expect(mocks.requestSettings).toHaveBeenCalledTimes(1)
    expect(mocks.track).toHaveBeenCalledWith("settings", {
      action: "view",
      entry: "drawer",
    })
    expect(mocks.onClose).not.toHaveBeenCalled()
  })

  it("closes the mobile drawer after selecting a settings page", () => {
    render(() => <MenuPanelContent onClose={mocks.onClose} />)

    fireEvent.click(screen.getByRole("button", { name: "Agents" }))

    expect(mocks.setSettingsSurfaceTab).toHaveBeenCalledWith("agents")
    expect(mocks.track).toHaveBeenCalledWith("settings", {
      action: "navigate",
      context: "agents",
    })
    expect(mocks.onClose).toHaveBeenCalledTimes(1)
  })

  it("keeps the persistent desktop sidebar open after selecting a settings page", () => {
    render(() => <MenuPanelContent onClose={mocks.onClose} persistent />)

    fireEvent.click(screen.getByRole("button", { name: "Agents" }))

    expect(mocks.setSettingsSurfaceTab).toHaveBeenCalledWith("agents")
    expect(mocks.onClose).not.toHaveBeenCalled()
  })

  it("opens files globally without clearing the active thread", () => {
    mocks.mainSurface = "chat"
    render(() => <MenuPanelContent onClose={mocks.onClose} />)

    fireEvent.click(screen.getByRole("button", { name: "Files" }))

    expect(mocks.setActiveThreadId).not.toHaveBeenCalled()
    expect(mocks.setRightSidebarOpen).toHaveBeenCalledWith(false)
    expect(mocks.requestFiles).toHaveBeenCalledWith({ workspaceId: null })
    expect(mocks.onClose).toHaveBeenCalledTimes(1)
  })
})
